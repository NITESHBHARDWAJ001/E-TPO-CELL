/**
 * Student profiles. Every entry point resolves *who* is being accessed (`resolveStudent`) against the
 * caller's effective permissions and the target's department / batch / mentor assignments before any read
 * or write. Self-service uses the `.own` permissions; staff use scoped permissions.
 */
import type { Request } from 'express';
import type { Prisma, ProfileVerificationStatus } from '@prisma/client';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { can, membershipAttrs, membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { audit, roleAudit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { storeFile, deleteStoredFile } from '../../services/storage/index.js';
import { profileCompleteness } from './completeness.js';
import {
  ACADEMIC_FIELDS,
  ACADEMIC_SECTIONS,
  careerPreferencesSchema,
  sectionSchemas,
  type SectionKey,
  type SHAREABLE_SECTIONS,
} from './students.schemas.js';
import type { z } from 'zod';

export type AccessMode = 'read' | 'write' | 'verify';
export interface StudentAccess {
  organizationId: string;
  membershipId: string;
  userId: string;
  self: boolean;
}

const MODE_PERMISSION: Record<AccessMode, string> = {
  read: 'student.profile.read',
  write: 'student.update',
  verify: 'student.profile.verify',
};

/** Resolve and authorise access to a student's profile. `target` is "me" or a membership id. */
export async function resolveStudent(ctx: OrgContext, target: string, mode: AccessMode): Promise<StudentAccess> {
  const self = target === 'me' || target === ctx.membershipId;
  if (self) {
    if (ctx.userType !== 'STUDENT_ALUMNI') throw forbidden('Only students and alumni have a student profile');
    const p = ctx.permissions;
    if (mode === 'verify') throw forbidden('You cannot verify your own profile');
    if (mode === 'read' && !p.has('student.profile.read.own') && !p.has('student.profile.update.own')) throw forbidden();
    if (mode === 'write' && !p.has('student.profile.update.own')) throw forbidden('Your profile is read-only (for example after graduating)');
    return { organizationId: ctx.organizationId, membershipId: ctx.membershipId, userId: ctx.userId, self: true };
  }
  const attrs = await membershipAttrs(ctx.organizationId, target);
  if (attrs.userType !== 'STUDENT_ALUMNI') throw notFound('Student');
  // Out-of-scope reads look like "not found" so membership in other departments isn't disclosed.
  if (!can(ctx, 'student.profile.read', attrs)) throw notFound('Student');
  if (mode !== 'read' && !can(ctx, MODE_PERMISSION[mode], attrs)) throw forbidden();
  return { organizationId: ctx.organizationId, membershipId: target, userId: attrs.ownerUserId!, self: false };
}

async function ensureProfile(tx: Tx, a: StudentAccess) {
  return tx.studentProfile.upsert({
    where: { membershipId: a.membershipId },
    create: { organizationId: a.organizationId, membershipId: a.membershipId, userId: a.userId },
    update: {},
  });
}

async function log(
  tx: Tx,
  profileId: string,
  a: StudentAccess,
  actorUserId: string,
  entry: { section: string; action: string; changes?: Prisma.InputJsonValue; note?: string | null },
) {
  await tx.profileChangeLog.create({
    data: { profileId, actorUserId, actorKind: a.self ? 'SELF' : 'STAFF', section: entry.section, action: entry.action, changes: entry.changes, note: entry.note ?? null },
  });
}

/** Student edits to verification-sensitive data return a submitted/verified profile to DRAFT. */
async function resetVerificationIfNeeded(tx: Tx, profile: { id: string; verificationStatus: ProfileVerificationStatus }, a: StudentAccess, actorUserId: string) {
  if (!a.self) return;
  if (profile.verificationStatus !== 'VERIFIED' && profile.verificationStatus !== 'SUBMITTED') return;
  await tx.studentProfile.update({ where: { id: profile.id }, data: { verificationStatus: 'DRAFT', submittedAt: null, verifiedAt: null, verifiedById: null } });
  await log(tx, profile.id, a, actorUserId, { section: 'verification', action: 'RESET_VERIFICATION', note: 'Academic data changed after submission' });
}

export async function refreshCompleteness(tx: Tx, profileId: string) {
  const p = await tx.studentProfile.findUniqueOrThrow({
    where: { id: profileId },
    include: {
      _count: { select: { semesters: true, skills: true, projects: true, experiences: true, certifications: true, achievements: true, resumes: true } },
    },
  });
  const { score } = profileCompleteness({ ...p, careerPreferences: p.careerPreferences as { roles?: string[] }, counts: p._count });
  if (score !== p.completeness) await tx.studentProfile.update({ where: { id: profileId }, data: { completeness: score } });
  return score;
}

function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    const b = before[k];
    const norm = (x: unknown) => (x instanceof Date ? x.toISOString() : JSON.stringify(x ?? null));
    if (norm(b) !== norm(v)) out[k] = { from: b instanceof Date ? b.toISOString() : (b ?? null), to: v instanceof Date ? v.toISOString() : (v ?? null) };
  }
  return out;
}

// ───────────────────────── Read ─────────────────────────

export async function getProfile(ctx: OrgContext, a: StudentAccess) {
  const membership = await prisma.organizationMembership.findUniqueOrThrow({
    where: { id: a.membershipId },
    select: {
      id: true,
      studentId: true,
      status: true,
      user: { select: { id: true, fullName: true, email: true } },
      department: { select: { id: true, code: true, name: true } },
      batch: { select: { id: true, name: true, graduationYear: true } },
      roles: { where: { revokedAt: null }, select: { role: { select: { key: true, name: true } } } },
      mentors: { where: { endedAt: null }, select: { id: true, mentor: { select: { id: true, user: { select: { fullName: true } } } } } },
      alumniProfile: { select: { id: true } },
    },
  });
  const profile = await prisma.studentProfile.findUnique({
    where: { membershipId: a.membershipId },
    include: {
      semesters: { orderBy: { semester: 'asc' } },
      backlogs: { orderBy: [{ cleared: 'asc' }, { semester: 'asc' }] },
      skills: { orderBy: { name: 'asc' } },
      projects: { orderBy: [{ endDate: 'desc' }, { createdAt: 'desc' }] },
      experiences: { orderBy: { startDate: 'desc' } },
      certifications: { orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }] },
      achievements: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] },
      resumes: { orderBy: { version: 'desc' }, include: { file: { select: { id: true, originalName: true, sizeBytes: true, createdAt: true } } } },
    },
  });
  const counts = {
    semesters: profile?.semesters.length ?? 0,
    skills: profile?.skills.length ?? 0,
    projects: profile?.projects.length ?? 0,
    experiences: profile?.experiences.length ?? 0,
    certifications: profile?.certifications.length ?? 0,
    achievements: profile?.achievements.length ?? 0,
    resumes: profile?.resumes.length ?? 0,
  };
  const completeness = profileCompleteness({ ...(profile ?? {}), careerPreferences: (profile?.careerPreferences ?? {}) as { roles?: string[] }, counts });
  const { shareTokenHash: _omit, ...safeProfile } = profile ?? ({} as NonNullable<typeof profile>);
  const attrs = { departmentId: membership.department?.id, batchId: membership.batch?.id, ownerUserId: membership.user.id, assigneeIds: membership.mentors.map((m) => m.mentor.id) };
  return {
    membership: {
      id: membership.id,
      studentId: membership.studentId,
      status: membership.status,
      user: membership.user,
      department: membership.department,
      batch: membership.batch,
      roles: membership.roles.map((r) => r.role),
      mentors: membership.mentors.map((m) => ({ assignmentId: m.id, membershipId: m.mentor.id, fullName: m.mentor.user.fullName })),
      isAlumni: Boolean(membership.alumniProfile),
    },
    profile: profile
      ? {
          ...safeProfile,
          // The college's count wins over the student's own list, as it does for eligibility.
          activeBacklogs: profile.officialActiveBacklogs ?? profile.backlogs.filter((b) => !b.cleared).length,
          totalBacklogs: profile.officialTotalBacklogs ?? profile.backlogs.length,
          share: { enabled: Boolean(profile.shareTokenHash && profile.shareEnabledAt), sections: profile.sharedSections, expiresAt: profile.shareExpiresAt },
        }
      : null,
    completeness,
    access: {
      self: a.self,
      canEdit: a.self ? ctx.permissions.has('student.profile.update.own') : can(ctx, 'student.update', attrs),
      canVerify: !a.self && can(ctx, 'student.profile.verify', attrs),
    },
  };
}

// ───────────────────────── Write: core fields ─────────────────────────

const MARKS_LOCKED = 'These come from the college’s own record. Ask the placement office if something is wrong.';
/** With an official backlog count on file, the student's own list is no longer what counts. */
const assertBacklogsOpen = (section: SectionKey, a: StudentAccess, p: { officialActiveBacklogs: number | null }) => {
  if (section === 'backlogs' && a.self && p.officialActiveBacklogs != null) throw conflict(MARKS_LOCKED);
};

export async function updateCore(
  ctx: OrgContext,
  a: StudentAccess,
  section: 'basics' | 'academics',
  body: Record<string, unknown>,
  req: Request,
) {
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    const data: Prisma.StudentProfileUpdateInput = { ...body } as Prisma.StudentProfileUpdateInput;
    if (section === 'basics' && body.careerPreferences) {
      data.careerPreferences = careerPreferencesSchema.parse(body.careerPreferences) as Prisma.InputJsonValue;
    }
    if (section === 'academics') {
      const scale = (body.cgpaScale as number | undefined) ?? profile.cgpaScale;
      const cgpa = body.cgpa === undefined ? profile.cgpa : (body.cgpa as number | null);
      if (cgpa != null && cgpa > scale) throw badRequest('CGPA cannot exceed the scale');
    }
    const changes = diff(profile as unknown as Record<string, unknown>, body);
    // Marks loaded by the college win. A student can still fill in what the college left blank.
    if (section === 'academics' && a.self && profile.marksLockedAt && Object.keys(changes).some((k) => (profile as unknown as Record<string, unknown>)[k] != null)) throw conflict(MARKS_LOCKED);
    if (!Object.keys(changes).length) return refreshCompleteness(tx, profile.id);
    await tx.studentProfile.update({ where: { id: profile.id }, data });
    await log(tx, profile.id, a, ctx.userId, { section, action: 'UPDATE', changes: changes as Prisma.InputJsonValue });
    if (section === 'academics' && Object.keys(changes).some((k) => (ACADEMIC_FIELDS as readonly string[]).includes(k))) {
      await resetVerificationIfNeeded(tx, profile, a, ctx.userId);
    }
    if (!a.self) await audit({ action: 'student.profile.updated', entityType: 'StudentProfile', entityId: profile.id, organizationId: ctx.organizationId, metadata: { section, fields: Object.keys(changes) }, req }, tx);
    return refreshCompleteness(tx, profile.id);
  });
}

// ───────────────────────── Write: repeatable sections ─────────────────────────

const SECTION_MODEL: Record<SectionKey, string> = {
  semesters: 'academicRecord',
  backlogs: 'backlog',
  skills: 'studentSkill',
  projects: 'project',
  experiences: 'experience',
  certifications: 'certification',
  achievements: 'achievement',
};
const SECTION_LIMIT: Record<SectionKey, number> = { semesters: 12, backlogs: 60, skills: 60, projects: 30, experiences: 20, certifications: 40, achievements: 40 };

// Prisma delegates share this shape; narrowing to it avoids a 7-way union of generics.
interface SectionDelegate {
  count(args: { where: { profileId: string } }): Promise<number>;
  create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
  findFirst(args: { where: { id: string; profileId: string } }): Promise<Record<string, unknown> | null>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<{ id: string }>;
  delete(args: { where: { id: string } }): Promise<unknown>;
}
const delegate = (tx: Tx, s: SectionKey) => (tx as unknown as Record<string, SectionDelegate>)[SECTION_MODEL[s]]!;

function checkSectionRules(section: SectionKey, v: Record<string, unknown>) {
  const start = v.startDate as Date | null | undefined;
  const end = v.endDate as Date | null | undefined;
  if (start && end && end < start) throw badRequest('End date cannot be before the start date');
  if (section === 'experiences' && v.isCurrent) v.endDate = null;
  if (section === 'certifications' && v.issueDate && v.expiryDate && (v.expiryDate as Date) < (v.issueDate as Date)) {
    throw badRequest('Expiry date cannot be before the issue date');
  }
  if (section === 'backlogs' && !v.cleared) v.clearedOn = null;
}

export async function createSectionItem(ctx: OrgContext, a: StudentAccess, section: SectionKey, raw: unknown) {
  const value = sectionSchemas[section].parse(raw) as Record<string, unknown>;
  checkSectionRules(section, value);
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a); assertBacklogsOpen(section, a, profile);
    const d = delegate(tx, section);
    if ((await d.count({ where: { profileId: profile.id } })) >= SECTION_LIMIT[section]) {
      throw badRequest(`You can add at most ${SECTION_LIMIT[section]} entries here`);
    }
    const item = await d.create({ data: { ...value, profileId: profile.id } });
    await log(tx, profile.id, a, ctx.userId, { section, action: 'CREATE', changes: JSON.parse(JSON.stringify(value)) });
    if (ACADEMIC_SECTIONS.includes(section)) await resetVerificationIfNeeded(tx, profile, a, ctx.userId);
    const completeness = await refreshCompleteness(tx, profile.id);
    return { id: item.id, completeness };
  });
}

export async function updateSectionItem(ctx: OrgContext, a: StudentAccess, section: SectionKey, itemId: string, raw: unknown) {
  const schema = sectionSchemas[section] as unknown as z.AnyZodObject;
  const value = schema.partial().parse(raw) as Record<string, unknown>;
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a); assertBacklogsOpen(section, a, profile);
    const d = delegate(tx, section);
    const existing = await d.findFirst({ where: { id: itemId, profileId: profile.id } });
    if (!existing) throw notFound('Entry');
    const merged = { ...existing, ...value };
    checkSectionRules(section, merged);
    if (section === 'experiences' && merged.isCurrent) value.endDate = null;
    if (section === 'backlogs' && !merged.cleared) value.clearedOn = null;
    const changes = diff(existing, value);
    if (Object.keys(changes).length) {
      await d.update({ where: { id: itemId }, data: value });
      await log(tx, profile.id, a, ctx.userId, { section, action: 'UPDATE', changes: { id: itemId, ...changes } as Prisma.InputJsonValue });
      if (ACADEMIC_SECTIONS.includes(section)) await resetVerificationIfNeeded(tx, profile, a, ctx.userId);
    }
    return { id: itemId, completeness: await refreshCompleteness(tx, profile.id) };
  });
}

export async function deleteSectionItem(ctx: OrgContext, a: StudentAccess, section: SectionKey, itemId: string) {
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a); assertBacklogsOpen(section, a, profile);
    const d = delegate(tx, section);
    const existing = await d.findFirst({ where: { id: itemId, profileId: profile.id } });
    if (!existing) throw notFound('Entry');
    await d.delete({ where: { id: itemId } });
    await log(tx, profile.id, a, ctx.userId, { section, action: 'DELETE', changes: JSON.parse(JSON.stringify(existing)) });
    if (ACADEMIC_SECTIONS.includes(section)) await resetVerificationIfNeeded(tx, profile, a, ctx.userId);
    return { completeness: await refreshCompleteness(tx, profile.id) };
  });
}

// ───────────────────────── Verification workflow ─────────────────────────

export async function submitForVerification(ctx: OrgContext, a: StudentAccess) {
  if (!a.self) throw forbidden('Students submit their own profile for verification');
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    if (profile.verificationStatus === 'SUBMITTED') throw conflict('Your profile is already awaiting verification');
    if (profile.verificationStatus === 'VERIFIED') throw conflict('Your profile is already verified');
    if (profile.cgpa == null) throw badRequest('Add your CGPA before submitting for verification');
    await tx.studentProfile.update({ where: { id: profile.id }, data: { verificationStatus: 'SUBMITTED', submittedAt: new Date(), verificationNote: null } });
    await log(tx, profile.id, a, ctx.userId, { section: 'verification', action: 'SUBMIT' });
    return { verificationStatus: 'SUBMITTED' as const };
  });
}

export async function decideVerification(ctx: OrgContext, a: StudentAccess, decision: 'VERIFY' | 'REQUEST_CHANGES', note: string | null, req: Request) {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.studentProfile.findUnique({ where: { membershipId: a.membershipId } });
    if (!profile) throw notFound('Profile');
    if (profile.verificationStatus !== 'SUBMITTED') throw conflict('Only submitted profiles can be reviewed');
    const status = decision === 'VERIFY' ? 'VERIFIED' : 'CHANGES_REQUESTED';
    await tx.studentProfile.update({
      where: { id: profile.id },
      data: { verificationStatus: status, verificationNote: note, verifiedAt: decision === 'VERIFY' ? new Date() : null, verifiedById: decision === 'VERIFY' ? ctx.userId : null },
    });
    await log(tx, profile.id, a, ctx.userId, { section: 'verification', action: decision, note });
    await audit({ action: `student.profile.${decision === 'VERIFY' ? 'verified' : 'changes_requested'}`, entityType: 'StudentProfile', entityId: profile.id, organizationId: ctx.organizationId, req }, tx);
    await notify(
      {
        userIds: [a.userId],
        organizationId: ctx.organizationId,
        type: `student.profile.${status.toLowerCase()}`,
        title: decision === 'VERIFY' ? 'Your profile has been verified' : 'Changes requested on your profile',
        body: note ?? undefined,
        link: `/app/org/${ctx.organizationId}/profile`,
        severity: decision === 'VERIFY' ? 'SUCCESS' : 'WARNING',
      },
      tx,
    );
    return { verificationStatus: status };
  });
}

export async function changeHistory(a: StudentAccess, page: number, pageSize: number) {
  const profile = await prisma.studentProfile.findUnique({ where: { membershipId: a.membershipId }, select: { id: true } });
  if (!profile) return { items: [], page, pageSize, total: 0, totalPages: 1 };
  const where = { profileId: profile.id };
  const [items, total] = await Promise.all([
    prisma.profileChangeLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.profileChangeLog.count({ where }),
  ]);
  const actorIds = [...new Set(items.map((i) => i.actorUserId).filter(Boolean))] as string[];
  const actors = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } });
  const nameOf = new Map(actors.map((u) => [u.id, u.fullName]));
  return {
    items: items.map((i) => ({ ...i, actorName: i.actorUserId ? (nameOf.get(i.actorUserId) ?? null) : null })),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

// ───────────────────────── Résumés ─────────────────────────

const MAX_RESUME_VERSIONS = 10;

export async function uploadResume(ctx: OrgContext, a: StudentAccess, data: Buffer, originalName: string | undefined, label: string | undefined) {
  return prisma.$transaction(
    async (tx) => {
      const profile = await ensureProfile(tx, a);
      const count = await tx.resume.count({ where: { profileId: profile.id } });
      if (count >= MAX_RESUME_VERSIONS) throw badRequest(`Keep at most ${MAX_RESUME_VERSIONS} résumé versions. Delete an old one first.`);
      const last = await tx.resume.findFirst({ where: { profileId: profile.id }, orderBy: { version: 'desc' }, select: { version: true } });
      const file = await storeFile(tx, { organizationId: a.organizationId, ownerUserId: a.userId, purpose: 'RESUME', originalName, data });
      const version = (last?.version ?? 0) + 1;
      const resume = await tx.resume.create({ data: { profileId: profile.id, fileId: file.id, version, label: label?.trim().slice(0, 80) || null, isPrimary: count === 0 } });
      await log(tx, profile.id, a, ctx.userId, { section: 'resumes', action: 'CREATE', changes: { version, fileName: file.originalName, sizeBytes: file.sizeBytes } });
      await refreshCompleteness(tx, profile.id);
      return { id: resume.id, version, isPrimary: resume.isPrimary };
    },
    { timeout: 20_000 },
  );
}

export async function setPrimaryResume(ctx: OrgContext, a: StudentAccess, resumeId: string) {
  return prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    const r = await tx.resume.findFirst({ where: { id: resumeId, profileId: profile.id } });
    if (!r) throw notFound('Résumé');
    await tx.resume.updateMany({ where: { profileId: profile.id }, data: { isPrimary: false } });
    await tx.resume.update({ where: { id: r.id }, data: { isPrimary: true } });
    await log(tx, profile.id, a, ctx.userId, { section: 'resumes', action: 'UPDATE', changes: { primaryVersion: r.version } });
  });
}

export async function deleteResume(ctx: OrgContext, a: StudentAccess, resumeId: string) {
  const fileId = await prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    const r = await tx.resume.findFirst({ where: { id: resumeId, profileId: profile.id } });
    if (!r) throw notFound('Résumé');
    const inUse = await tx.driveApplication.count({ where: { resumeId: r.id, status: { in: ['APPLIED', 'IN_PROCESS', 'SELECTED'] } } });
    if (inUse) throw conflict(`This résumé is attached to ${inUse} active application${inUse === 1 ? '' : 's'}, so it can’t be deleted. Upload a new version instead.`);
    await tx.resume.delete({ where: { id: r.id } });
    if (r.isPrimary) {
      const next = await tx.resume.findFirst({ where: { profileId: profile.id }, orderBy: { version: 'desc' } });
      if (next) await tx.resume.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    await log(tx, profile.id, a, ctx.userId, { section: 'resumes', action: 'DELETE', changes: { version: r.version } });
    await refreshCompleteness(tx, profile.id);
    return r.fileId;
  });
  await deleteStoredFile(fileId);
}

/**
 * Authorise a download of a stored file. Résumés are readable by their owner, by staff whose
 * `student.profile.read` scope covers the student, and by an alumnus the student sent it to with a
 * referral request.
 */
export async function authoriseFileDownload(ctx: OrgContext, fileId: string, req: Request) {
  const file = await prisma.fileAsset.findFirst({
    where: { id: fileId, organizationId: ctx.organizationId, deletedAt: null },
    include: { resume: { include: { profile: { select: { membershipId: true, userId: true } } } } },
  });
  if (!file) throw notFound('File');
  if (file.purpose === 'OFFER_LETTER') {
    const { canDownloadOfferLetter } = await import('../placements/offers.service.js');
    if (!(await canDownloadOfferLetter(ctx, file.id))) throw notFound('File');
    if (file.ownerUserId !== ctx.userId) {
      await audit({ action: 'file.downloaded', entityType: 'FileAsset', entityId: file.id, organizationId: ctx.organizationId, metadata: { purpose: file.purpose }, req });
    }
    return file;
  }
  if (file.purpose === 'LEARNING_RESOURCE') {
    const { canDownloadLearningFile } = await import('../learning/paths.service.js');
    if (!(await canDownloadLearningFile(ctx, file.id))) throw notFound('File');
    return file;
  }
  if (file.purpose === 'SUBMISSION') {
    const { canDownloadSubmissionFile } = await import('../learning/tasks.service.js');
    if (!(await canDownloadSubmissionFile(ctx, file.id))) throw notFound('File');
    if (file.ownerUserId !== ctx.userId) {
      await audit({ action: 'file.downloaded', entityType: 'FileAsset', entityId: file.id, organizationId: ctx.organizationId, metadata: { purpose: file.purpose }, req });
    }
    return file;
  }
  if (file.purpose !== 'RESUME' || !file.resume) throw notFound('File');
  const owner = file.resume.profile;
  if (owner.userId === ctx.userId) return file;

  const attrs = await membershipAttrs(ctx.organizationId, owner.membershipId);
  let allowed = can(ctx, 'student.profile.read', attrs);
  if (!allowed && can(ctx, 'placement.application.read', attrs)) {
    // Staff handling a drive may open the résumé the student submitted with an application.
    const viaApplication = await prisma.driveApplication.findFirst({ where: { resumeId: file.resume.id, membershipId: owner.membershipId, organizationId: ctx.organizationId }, select: { id: true } });
    allowed = Boolean(viaApplication);
  }
  if (!allowed) {
    const viaReferral = await prisma.referralRequest.findFirst({
      where: { resumeId: file.resume.id, requesterMembershipId: owner.membershipId, opportunity: { postedByMembershipId: ctx.membershipId, organizationId: ctx.organizationId } },
      select: { id: true },
    });
    allowed = Boolean(viaReferral);
  }
  if (!allowed) throw notFound('File');
  await audit({ action: 'file.downloaded', entityType: 'FileAsset', entityId: file.id, organizationId: ctx.organizationId, metadata: { purpose: file.purpose, studentMembershipId: owner.membershipId }, req });
  return file;
}

// ───────────────────────── Share link ─────────────────────────

export async function enableShare(ctx: OrgContext, a: StudentAccess, sections: (typeof SHAREABLE_SECTIONS)[number][], expiresInDays: number | null | undefined) {
  if (!a.self) throw forbidden('Only the student can share their profile');
  const token = randomToken(24);
  await prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    await tx.studentProfile.update({
      where: { id: profile.id },
      data: {
        shareTokenHash: sha256(token),
        shareEnabledAt: new Date(),
        shareExpiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
        sharedSections: [...new Set(sections)],
      },
    });
    await log(tx, profile.id, a, ctx.userId, { section: 'privacy', action: 'SHARE', changes: { sections, expiresInDays: expiresInDays ?? null } });
  });
  // The raw token is shown once; only its hash is stored.
  return { token };
}

export async function disableShare(ctx: OrgContext, a: StudentAccess) {
  if (!a.self) throw forbidden('Only the student can change sharing');
  await prisma.$transaction(async (tx) => {
    const profile = await ensureProfile(tx, a);
    await tx.studentProfile.update({ where: { id: profile.id }, data: { shareTokenHash: null, shareEnabledAt: null, shareExpiresAt: null, sharedSections: [] } });
    await log(tx, profile.id, a, ctx.userId, { section: 'privacy', action: 'UPDATE', changes: { share: { from: 'enabled', to: 'disabled' } } });
  });
}

/** Public, token-gated view. Never includes contact details, date of birth, documents or backlogs detail. */
export async function publicProfile(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw notFound('Profile');
  const p = await prisma.studentProfile.findUnique({
    where: { shareTokenHash: sha256(token) },
    include: {
      organization: { select: { name: true, status: true, deletedAt: true } },
      membership: { select: { status: true, deletedAt: true, user: { select: { fullName: true } }, department: { select: { name: true } }, batch: { select: { name: true, graduationYear: true } } } },
      skills: { orderBy: { name: 'asc' } },
      projects: { orderBy: [{ endDate: 'desc' }, { createdAt: 'desc' }] },
      experiences: { orderBy: { startDate: 'desc' } },
      certifications: { orderBy: [{ issueDate: 'desc' }] },
      achievements: { orderBy: [{ date: 'desc' }] },
      backlogs: { where: { cleared: false }, select: { id: true } },
    },
  });
  const live =
    p &&
    p.shareEnabledAt &&
    !p.deletedAt &&
    (!p.shareExpiresAt || p.shareExpiresAt > new Date()) &&
    p.organization.status === 'ACTIVE' &&
    !p.organization.deletedAt &&
    p.membership.status === 'ACTIVE' &&
    !p.membership.deletedAt;
  if (!live) throw notFound('Profile');
  const s = new Set(p.sharedSections);
  const strip = <T extends { id: string; profileId: string; createdAt: Date; updatedAt: Date }>(rows: T[]) =>
    rows.map(({ profileId: _p, createdAt: _c, updatedAt: _u, ...rest }) => rest);
  return {
    fullName: p.membership.user.fullName,
    organization: p.organization.name,
    department: p.membership.department?.name ?? null,
    batch: p.membership.batch?.name ?? null,
    graduationYear: p.membership.batch?.graduationYear ?? null,
    verified: p.verificationStatus === 'VERIFIED',
    headline: s.has('summary') ? p.headline : null,
    about: s.has('summary') ? p.about : null,
    links: s.has('summary') ? { linkedinUrl: p.linkedinUrl, githubUrl: p.githubUrl, portfolioUrl: p.portfolioUrl } : null,
    academics: s.has('academics') ? { cgpa: p.cgpa, cgpaScale: p.cgpaScale, activeBacklogs: p.backlogs.length } : null,
    skills: s.has('skills') ? strip(p.skills) : null,
    projects: s.has('projects') ? strip(p.projects) : null,
    experiences: s.has('experiences') ? strip(p.experiences) : null,
    certifications: s.has('certifications') ? strip(p.certifications) : null,
    achievements: s.has('achievements') ? strip(p.achievements) : null,
  };
}

// ───────────────────────── Staff: list ─────────────────────────

export async function listStudents(
  ctx: OrgContext,
  q: { page: number; pageSize: number; q?: string; departmentId?: string; batchId?: string; verification?: string; hasBacklogs?: string; minCgpa?: number; mentor?: 'me' },
) {
  const scope = membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) throw forbidden();
  const and: Prisma.OrganizationMembershipWhereInput[] = [scope, { userType: 'STUDENT_ALUMNI', status: 'ACTIVE' }];
  if (q.q) {
    and.push({
      OR: [
        { user: { fullName: { contains: q.q, mode: 'insensitive' } } },
        { user: { email: { contains: q.q, mode: 'insensitive' } } },
        { studentId: { contains: q.q, mode: 'insensitive' } },
      ],
    });
  }
  if (q.departmentId) and.push({ departmentId: q.departmentId });
  if (q.batchId) and.push({ batchId: q.batchId });
  if (q.verification === 'NONE') and.push({ studentProfile: { is: null } });
  else if (q.verification) and.push({ studentProfile: { is: { verificationStatus: q.verification as ProfileVerificationStatus } } });
  if (q.hasBacklogs === 'true') and.push({ studentProfile: { is: { backlogs: { some: { cleared: false } } } } });
  if (q.hasBacklogs === 'false') and.push({ OR: [{ studentProfile: { is: null } }, { studentProfile: { is: { backlogs: { none: { cleared: false } } } } }] });
  if (q.minCgpa != null) and.push({ studentProfile: { is: { cgpa: { gte: q.minCgpa } } } });
  if (q.mentor === 'me') and.push({ mentors: { some: { mentorMembershipId: ctx.membershipId, endedAt: null } } });
  const where: Prisma.OrganizationMembershipWhereInput = { AND: and };

  const [rows, total] = await Promise.all([
    prisma.organizationMembership.findMany({
      where,
      orderBy: [{ user: { fullName: 'asc' } }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true,
        studentId: true,
        user: { select: { fullName: true, email: true } },
        department: { select: { code: true, name: true } },
        batch: { select: { name: true } },
        roles: { where: { revokedAt: null }, select: { role: { select: { key: true } } } },
        studentProfile: {
          select: { completeness: true, verificationStatus: true, cgpa: true, cgpaScale: true, _count: { select: { backlogs: { where: { cleared: false } }, resumes: true } } },
        },
      },
    }),
    prisma.organizationMembership.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      membershipId: r.id,
      studentId: r.studentId,
      fullName: r.user.fullName,
      email: r.user.email,
      department: r.department,
      batch: r.batch,
      stage: r.roles.some((x) => x.role.key === 'ALUMNI') ? 'ALUMNI' : r.roles.some((x) => x.role.key === 'STUDENT') ? 'STUDENT' : 'OTHER',
      completeness: r.studentProfile?.completeness ?? 0,
      verificationStatus: r.studentProfile?.verificationStatus ?? null,
      cgpa: r.studentProfile?.cgpa ?? null,
      cgpaScale: r.studentProfile?.cgpaScale ?? null,
      activeBacklogs: r.studentProfile?._count.backlogs ?? 0,
      resumes: r.studentProfile?._count.resumes ?? 0,
    })),
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
  };
}

// ───────────────────────── Student → alumni ─────────────────────────

export interface TransitionRow {
  membershipId: string;
  fullName: string | null;
  status: 'READY' | 'TRANSITIONED' | 'SKIPPED';
  reason?: string;
}

/**
 * Swap STUDENT → ALUMNI on the same membership. Account, membership id and all history survive;
 * the student profile is kept and an alumni profile is created. Each student commits in its own
 * transaction so one bad row never blocks the rest.
 */
export async function transitionToAlumni(ctx: OrgContext, membershipIds: string[], dryRun: boolean, req: Request) {
  const [studentRole, alumniRole] = await Promise.all([
    prisma.role.findFirstOrThrow({ where: { organizationId: null, key: 'STUDENT' } }),
    prisma.role.findFirstOrThrow({ where: { organizationId: null, key: 'ALUMNI' } }),
  ]);
  const ids = [...new Set(membershipIds)];
  const members = await prisma.organizationMembership.findMany({
    where: { id: { in: ids }, organizationId: ctx.organizationId, deletedAt: null },
    select: {
      id: true,
      userId: true,
      userType: true,
      status: true,
      departmentId: true,
      batchId: true,
      user: { select: { fullName: true } },
      batch: { select: { graduationYear: true } },
      studentProfile: { select: { linkedinUrl: true, currentCity: true } },
      mentors: { where: { endedAt: null }, select: { mentorMembershipId: true } },
      roles: { where: { revokedAt: null }, select: { id: true, roleId: true, scopeType: true, departmentIds: true, batchIds: true } },
    },
  });
  const byId = new Map(members.map((m) => [m.id, m]));
  const rows: TransitionRow[] = [];

  for (const id of ids) {
    const m = byId.get(id);
    const skip = (reason: string) => rows.push({ membershipId: id, fullName: m?.user.fullName ?? null, status: 'SKIPPED', reason });
    if (!m) { skip('Not a member of this organization'); continue; }
    const attrs = { departmentId: m.departmentId, batchId: m.batchId, ownerUserId: m.userId, assigneeIds: m.mentors.map((x) => x.mentorMembershipId) };
    if (!can(ctx, 'student.transition.alumni', attrs)) { skip('Outside your scope'); continue; }
    if (m.userType !== 'STUDENT_ALUMNI' || m.status !== 'ACTIVE') { skip('Not an active student membership'); continue; }
    if (m.roles.some((r) => r.roleId === alumniRole.id)) { skip('Already an alumnus'); continue; }
    const studentAssignments = m.roles.filter((r) => r.roleId === studentRole.id);
    if (!studentAssignments.length) { skip('Does not hold the Student role'); continue; }
    if (dryRun) { rows.push({ membershipId: id, fullName: m.user.fullName, status: 'READY' }); continue; }

    await prisma.$transaction(async (tx) => {
      for (const sa of studentAssignments) {
        await tx.membershipRole.update({ where: { id: sa.id }, data: { revokedAt: new Date(), revokedById: ctx.userId, revokeReason: 'Graduated: transitioned to alumni' } });
        await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'ROLE_REVOKED', targetMembershipId: m.id, roleId: studentRole.id, roleKey: 'STUDENT', before: { scopeType: sa.scopeType }, after: { reason: 'alumni transition' } });
      }
      await tx.membershipRole.create({ data: { membershipId: m.id, roleId: alumniRole.id, scopeType: 'OWN', assignedById: ctx.userId } });
      await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'ROLE_ASSIGNED', targetMembershipId: m.id, roleId: alumniRole.id, roleKey: 'ALUMNI', after: { scopeType: 'OWN', via: 'alumni transition' } });
      await tx.alumniProfile.upsert({
        where: { membershipId: m.id },
        create: {
          organizationId: ctx.organizationId,
          membershipId: m.id,
          userId: m.userId,
          graduationYear: m.batch?.graduationYear ?? null,
          linkedinUrl: m.studentProfile?.linkedinUrl ?? null,
          location: m.studentProfile?.currentCity ?? null,
        },
        update: {},
      });
      // Staff mentor assignments end at graduation.
      await tx.mentorAssignment.updateMany({ where: { menteeMembershipId: m.id, endedAt: null }, data: { endedAt: new Date() } });
      await audit({ action: 'student.transitioned_to_alumni', entityType: 'OrganizationMembership', entityId: m.id, organizationId: ctx.organizationId, req }, tx);
      await notify(
        { userIds: [m.userId], organizationId: ctx.organizationId, type: 'alumni.transitioned', title: 'Welcome to the alumni network', body: 'Complete your alumni profile so students can find you.', link: `/app/org/${ctx.organizationId}/alumni/me`, severity: 'SUCCESS' },
        tx,
      );
    });
    rows.push({ membershipId: id, fullName: m.user.fullName, status: 'TRANSITIONED' });
  }
  return {
    dryRun,
    ready: rows.filter((r) => r.status === 'READY').length,
    transitioned: rows.filter((r) => r.status === 'TRANSITIONED').length,
    skipped: rows.filter((r) => r.status === 'SKIPPED').length,
    rows,
  };
}

// ───────────────────────── Staff mentor assignments ─────────────────────────

export async function assignMentor(ctx: OrgContext, mentorMembershipId: string, menteeIds: string[], req: Request) {
  const mentor = await prisma.organizationMembership.findFirst({
    where: { id: mentorMembershipId, organizationId: ctx.organizationId, deletedAt: null, status: 'ACTIVE', userType: 'ORGANIZATION_STAFF' },
    select: { id: true, userId: true, user: { select: { fullName: true } } },
  });
  if (!mentor) throw badRequest('The mentor must be an active staff member of this organization');
  const results: { membershipId: string; status: 'ASSIGNED' | 'ALREADY_ASSIGNED' | 'SKIPPED'; reason?: string }[] = [];
  for (const id of [...new Set(menteeIds)]) {
    let attrs;
    try {
      attrs = await membershipAttrs(ctx.organizationId, id);
    } catch {
      results.push({ membershipId: id, status: 'SKIPPED', reason: 'Not a member' });
      continue;
    }
    if (attrs.userType !== 'STUDENT_ALUMNI') { results.push({ membershipId: id, status: 'SKIPPED', reason: 'Not a student' }); continue; }
    if (!can(ctx, 'mentor.assign', attrs)) { results.push({ membershipId: id, status: 'SKIPPED', reason: 'Outside your scope' }); continue; }
    if (attrs.assigneeIds?.includes(mentor.id)) { results.push({ membershipId: id, status: 'ALREADY_ASSIGNED' }); continue; }
    await prisma.$transaction(async (tx) => {
      await tx.mentorAssignment.create({ data: { organizationId: ctx.organizationId, mentorMembershipId: mentor.id, menteeMembershipId: id, assignedById: ctx.userId } });
      await audit({ action: 'mentor.assigned', entityType: 'OrganizationMembership', entityId: id, organizationId: ctx.organizationId, metadata: { mentorMembershipId: mentor.id }, req }, tx);
    });
    results.push({ membershipId: id, status: 'ASSIGNED' });
  }
  const assigned = results.filter((r) => r.status === 'ASSIGNED').length;
  if (assigned) {
    await notify({ userIds: [mentor.userId], organizationId: ctx.organizationId, type: 'mentor.assigned', title: `${assigned} student${assigned > 1 ? 's were' : ' was'} assigned to you as mentor`, link: `/app/org/${ctx.organizationId}/students?mentor=me` });
  }
  return { results };
}

export async function listMentorAssignments(ctx: OrgContext, mentorMembershipId?: string) {
  const scope = membershipScopeWhere(ctx, 'mentor.assign') ?? membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) throw forbidden();
  const rows = await prisma.mentorAssignment.findMany({
    where: { organizationId: ctx.organizationId, endedAt: null, ...(mentorMembershipId ? { mentorMembershipId } : {}), mentee: scope },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: {
      id: true,
      createdAt: true,
      mentor: { select: { id: true, user: { select: { fullName: true } } } },
      mentee: { select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
    },
  });
  return rows;
}

export async function endMentorAssignment(ctx: OrgContext, assignmentId: string, req: Request) {
  const a = await prisma.mentorAssignment.findFirst({ where: { id: assignmentId, organizationId: ctx.organizationId, endedAt: null } });
  if (!a) throw notFound('Assignment');
  const attrs = await membershipAttrs(ctx.organizationId, a.menteeMembershipId);
  if (!can(ctx, 'mentor.assign', attrs)) throw forbidden();
  await prisma.$transaction(async (tx) => {
    await tx.mentorAssignment.update({ where: { id: a.id }, data: { endedAt: new Date() } });
    await audit({ action: 'mentor.unassigned', entityType: 'OrganizationMembership', entityId: a.menteeMembershipId, organizationId: ctx.organizationId, metadata: { mentorMembershipId: a.mentorMembershipId }, req }, tx);
  });
}
