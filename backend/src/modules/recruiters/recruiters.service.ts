/**
 * Recruiter portal.
 *
 * Recruiters are users invited by an organization on behalf of one company. They are NOT
 * organization members and hold no org RBAC permissions. What they can see is decided per drive:
 *  - only drives of their own company (never drafts other than ones they proposed);
 *  - only applications the placement office has explicitly released;
 *  - for those, only the student fields listed in the drive's `releasedFields`
 *    (name, department and graduation year are always shown).
 * Recruiters may record stage outcomes and interview feedback; publishing results to students
 * remains a placement-office action.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { bondFields, bondOrder, bondOrderMessage, pickBond } from '../placements/bond.js';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { appLink, sendEmailSafe } from '../../services/email/index.js';
import type { OrgContext } from '../../rbac/context.js';
import { eligibilityRule } from '../placements/eligibility.js';
import { addFeedback, recordResults } from '../placements/applications.service.js';
import { activeBacklogs, LIVE_OFFER_STATUSES } from '../placements/facts.js';
import { EMPLOYMENT_TYPES, feedbackBody, resultsBody, stageInput, type ReleasableField } from '../placements/placements.schemas.js';

// ───────────────────────── Staff: management ─────────────────────────

export const inviteBody = z.object({
  companyId: z.string().min(10).max(40),
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(2).max(120).nullable().optional(),
});
export const recruiterStatusBody = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']) });

export async function listRecruiters(ctx: OrgContext, companyId?: string) {
  const [recruiters, invitations] = await Promise.all([
    prisma.recruiter.findMany({
      where: { organizationId: ctx.organizationId, ...(companyId ? { companyId } : {}), status: { not: 'REVOKED' } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, title: true, createdAt: true, company: { select: { id: true, name: true } }, user: { select: { fullName: true, email: true, lastLoginAt: true } } },
    }),
    prisma.recruiterInvitation.findMany({
      where: { organizationId: ctx.organizationId, status: 'PENDING', expiresAt: { gt: new Date() }, ...(companyId ? { companyId } : {}) },
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, name: true, expiresAt: true, createdAt: true, company: { select: { id: true, name: true } } },
    }),
  ]);
  return { recruiters, invitations };
}

export async function inviteRecruiter(ctx: OrgContext, input: z.infer<typeof inviteBody>, req: Request) {
  const company = await prisma.company.findFirst({ where: { id: input.companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true } });
  if (!company) throw badRequest('Unknown company');
  const existingUser = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existingUser) {
    const member = await prisma.organizationMembership.findFirst({ where: { organizationId: ctx.organizationId, userId: existingUser.id, deletedAt: null }, select: { id: true } });
    if (member) throw conflict('This person is a member of your organization and can’t also be one of its recruiters');
    const active = await prisma.recruiter.findUnique({ where: { organizationId_userId: { organizationId: ctx.organizationId, userId: existingUser.id } } });
    if (active && active.status !== 'REVOKED') throw conflict('This person already has recruiter access');
  }
  const token = randomToken(32);
  const inv = await prisma.$transaction(async (tx) => {
    await tx.recruiterInvitation.updateMany({ where: { organizationId: ctx.organizationId, email: input.email, status: 'PENDING' }, data: { status: 'REVOKED' } });
    const i = await tx.recruiterInvitation.create({
      data: { organizationId: ctx.organizationId, companyId: company.id, email: input.email, name: input.name ?? null, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 14 * 86_400_000), invitedById: ctx.userId },
    });
    await tx.companyActivity.create({ data: { organizationId: ctx.organizationId, companyId: company.id, kind: 'CONTACT', summary: `Recruiter portal invitation sent to ${input.email}`, actorMembershipId: ctx.membershipId } });
    await audit({ action: 'recruiter.invited', entityType: 'RecruiterInvitation', entityId: i.id, organizationId: ctx.organizationId, metadata: { companyId: company.id, email: input.email }, req }, tx);
    return i;
  });
  await sendEmailSafe({
    to: input.email,
    subject: `${ctx.organizationName} invites ${company.name} to its recruiter portal`,
    text: `Hello${input.name ? ` ${input.name}` : ''},\n\n${ctx.organizationName} has invited you to its campus recruitment portal on E-TPO, on behalf of ${company.name}.\n\nThrough the portal you can propose drives, review candidates the placement office shares with you, and record interview feedback and round results.\n\nAccept the invitation (sign in or create an account with this email address):\n${appLink(`/recruiter-invite/${token}`)}\n\nThis invitation expires in 14 days. If you weren't expecting it, you can ignore this email.`,
  });
  return { id: inv.id };
}

export async function revokeInvitation(ctx: OrgContext, id: string, req: Request) {
  const i = await prisma.recruiterInvitation.findFirst({ where: { id, organizationId: ctx.organizationId, status: 'PENDING' } });
  if (!i) throw notFound('Invitation');
  await prisma.recruiterInvitation.update({ where: { id }, data: { status: 'REVOKED' } });
  await audit({ action: 'recruiter.invitation_revoked', entityType: 'RecruiterInvitation', entityId: id, organizationId: ctx.organizationId, req });
}

export async function setRecruiterStatus(ctx: OrgContext, id: string, status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED', req: Request) {
  const r = await prisma.recruiter.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!r) throw notFound('Recruiter');
  if (r.status === 'REVOKED') throw conflict('Revoked access can’t be restored. Send a new invitation instead.');
  await prisma.recruiter.update({ where: { id }, data: { status } });
  await audit({ action: `recruiter.${status.toLowerCase()}`, entityType: 'Recruiter', entityId: id, organizationId: ctx.organizationId, req });
}

// ───────────────────────── Invitation acceptance ─────────────────────────

async function validInvitation(token: string) {
  const inv = await prisma.recruiterInvitation.findUnique({
    where: { tokenHash: sha256(token) },
    include: { organization: { select: { id: true, name: true, status: true } }, company: { select: { id: true, name: true, deletedAt: true } } },
  });
  if (!inv) throw notFound('Invitation');
  if (inv.status !== 'PENDING') throw badRequest('This invitation is no longer valid');
  if (inv.expiresAt < new Date()) {
    await prisma.recruiterInvitation.update({ where: { id: inv.id }, data: { status: 'EXPIRED' } });
    throw badRequest('This invitation has expired');
  }
  if (inv.organization.status !== 'ACTIVE' || inv.company.deletedAt) throw badRequest('This invitation is no longer valid');
  return inv;
}

export async function previewRecruiterInvitation(token: string) {
  const inv = await validInvitation(token);
  const [local, domain] = inv.email.split('@');
  return { organization: inv.organization.name, company: inv.company.name, emailHint: `${local!.slice(0, 2)}***@${domain}`, expiresAt: inv.expiresAt };
}

export async function acceptRecruiterInvitation(token: string, userId: string, req: Request) {
  const inv = await validInvitation(token);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.email !== inv.email) throw forbidden('This invitation was sent to a different email address. Sign in with that address to accept it.');
  const member = await prisma.organizationMembership.findFirst({ where: { organizationId: inv.organizationId, userId, deletedAt: null }, select: { id: true } });
  if (member) throw conflict('Members of this organization can’t also be its recruiters');
  const recruiter = await prisma.$transaction(async (tx) => {
    const existing = await tx.recruiter.findUnique({ where: { organizationId_userId: { organizationId: inv.organizationId, userId } } });
    const r = existing
      ? await tx.recruiter.update({ where: { id: existing.id }, data: { status: 'ACTIVE', companyId: inv.companyId, invitedById: inv.invitedById } })
      : await tx.recruiter.create({ data: { organizationId: inv.organizationId, companyId: inv.companyId, userId, invitedById: inv.invitedById } });
    await tx.recruiterInvitation.update({ where: { id: inv.id }, data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedUserId: userId } });
    if (!user.emailVerifiedAt) await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await audit({ action: 'recruiter.invitation_accepted', entityType: 'Recruiter', entityId: r.id, organizationId: inv.organizationId, actorUserId: userId, req }, tx);
    if (inv.invitedById) {
      await notify({ userIds: [inv.invitedById], organizationId: inv.organizationId, type: 'recruiter.joined', title: `${user.fullName} (${inv.company.name}) joined the recruiter portal`, link: `/app/org/${inv.organizationId}/companies/${inv.companyId}` }, tx);
    }
    return r;
  });
  return { recruiterId: recruiter.id };
}

// ───────────────────────── Portal context ─────────────────────────

export interface RecruiterContext {
  recruiterId: string;
  userId: string;
  userName: string;
  organizationId: string;
  organizationName: string;
  companyId: string;
  companyName: string;
}

export async function listMyRecruiterAccounts(userId: string) {
  const rows = await prisma.recruiter.findMany({
    where: { userId, status: 'ACTIVE', organization: { status: 'ACTIVE', deletedAt: null }, company: { deletedAt: null } },
    select: { id: true, organization: { select: { id: true, name: true } }, company: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({ id: r.id, organization: r.organization, company: r.company }));
}

export async function loadRecruiterContext(userId: string, recruiterId: string): Promise<RecruiterContext> {
  const r = await prisma.recruiter.findFirst({
    where: { id: recruiterId, userId },
    include: { organization: { select: { name: true, status: true, deletedAt: true } }, company: { select: { name: true, deletedAt: true } }, user: { select: { fullName: true } } },
  });
  // Same answer for "not yours" and "doesn't exist".
  if (!r || r.organization.deletedAt || r.company.deletedAt) throw notFound('Recruiter account');
  if (r.status !== 'ACTIVE' || r.organization.status !== 'ACTIVE') throw forbidden('Your recruiter access is not active');
  return { recruiterId: r.id, userId, userName: r.user.fullName, organizationId: r.organizationId, organizationName: r.organization.name, companyId: r.companyId, companyName: r.company.name };
}

/** The bits of OrgContext the shared placement helpers use on the recruiter path. */
const asOrg = (rc: RecruiterContext) => ({ organizationId: rc.organizationId }) as OrgContext;

async function recruiterDrive(rc: RecruiterContext, driveId: string) {
  const d = await prisma.placementDrive.findFirst({
    where: {
      id: driveId,
      organizationId: rc.organizationId,
      companyId: rc.companyId,
      deletedAt: null,
      OR: [{ status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } }, { status: { in: ['PROPOSED', 'DRAFT'] }, proposedByRecruiterId: rc.recruiterId }],
    },
  });
  if (!d) throw notFound('Drive');
  return d;
}

// ───────────────────────── Portal: overview & company ─────────────────────────

export const recruiterCompanyBody = z.object({
  description: z.string().trim().max(4000).nullable().optional(),
  careersUrl: z.string().trim().url().max(500).refine((v) => /^https?:\/\//i.test(v)).nullable().optional(),
  headquarters: z.string().trim().max(120).nullable().optional(),
  industry: z.string().trim().max(80).nullable().optional(),
  sizeBand: z.enum(['1-50', '51-200', '201-1000', '1001-5000', '5000+']).nullable().optional(),
});

export async function overview(rc: RecruiterContext) {
  const [company, drives, offers] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: rc.companyId }, select: { id: true, name: true, website: true, careersUrl: true, industry: true, sizeBand: true, headquarters: true, description: true } }),
    prisma.placementDrive.findMany({
      where: { organizationId: rc.organizationId, companyId: rc.companyId, deletedAt: null, OR: [{ status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED'] } }, { status: { in: ['PROPOSED', 'DRAFT'] }, proposedByRecruiterId: rc.recruiterId }] },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, status: true, employmentType: true, ctcMinLpa: true, ctcMaxLpa: true, applicationDeadline: true, driveDate: true, createdAt: true, _count: { select: { applications: { where: { releasedToRecruiterAt: { not: null } } } } } },
    }),
    prisma.offer.findMany({ where: { organizationId: rc.organizationId, companyId: rc.companyId, status: { in: LIVE_OFFER_STATUSES }, isOffCampus: false }, select: { membershipId: true } }),
  ]);
  return {
    organization: { id: rc.organizationId, name: rc.organizationName },
    company,
    drives: drives.map(({ _count, ...d }) => ({ ...d, releasedCandidates: _count.applications })),
    history: { offers: offers.length, studentsHired: new Set(offers.map((o) => o.membershipId)).size },
  };
}

export async function updateCompanyProfile(rc: RecruiterContext, input: z.infer<typeof recruiterCompanyBody>, req: Request) {
  await prisma.$transaction(async (tx) => {
    await tx.company.update({ where: { id: rc.companyId }, data: input });
    await tx.companyActivity.create({ data: { organizationId: rc.organizationId, companyId: rc.companyId, kind: 'NOTE', summary: `Company profile updated by recruiter ${rc.userName}`, metadata: { fields: Object.keys(input) } } });
    await audit({ action: 'recruiter.company_updated', entityType: 'Company', entityId: rc.companyId, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { fields: Object.keys(input) }, req }, tx);
  });
}

// ───────────────────────── Portal: drive proposals ─────────────────────────

/** Recruiters may state academic requirements, but never reference the college's internal records. */
const recruiterRule = eligibilityRule.refine((r) => ['MIN_CGPA', 'MAX_ACTIVE_BACKLOGS', 'MAX_TOTAL_BACKLOGS', 'GRADUATION_YEARS', 'MIN_TENTH_PERCENT', 'MIN_TWELFTH_PERCENT', 'MAX_GAP_YEARS', 'REQUIRED_SKILLS'].includes(r.type), 'This requirement can only be set by the placement office');

export const proposeDriveBody = z
  .object({
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().min(20).max(20000),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('FULL_TIME'),
    locations: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    ctcMinLpa: z.number().min(0).max(1000).nullable().optional(),
    ctcMaxLpa: z.number().min(0).max(1000).nullable().optional(),
    stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
    compensationNote: z.string().trim().max(500).nullable().optional(),
    ...bondFields,
    requiredSkills: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    openings: z.number().int().min(1).max(100000).nullable().optional(),
    applicationDeadline: z.coerce.date().nullable().optional(),
    driveDate: z.coerce.date().nullable().optional(),
    eligibilityRules: z.array(recruiterRule).max(20).default([]),
    stages: z.array(stageInput).min(1).max(12),
  })
  .refine(bondOrder, bondOrderMessage)
  .refine((v) => v.ctcMinLpa == null || v.ctcMaxLpa == null || v.ctcMinLpa <= v.ctcMaxLpa, { message: 'Minimum CTC cannot exceed maximum CTC', path: ['ctcMaxLpa'] });

export async function proposeDrive(rc: RecruiterContext, input: z.infer<typeof proposeDriveBody>, req: Request) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: rc.companyId }, select: { ownerMembershipId: true, createdById: true, owner: { select: { userId: true } } } });
  const { stages, ...d } = input;
  const drive = await prisma.$transaction(async (tx) => {
    const created = await tx.placementDrive.create({
      data: {
        organizationId: rc.organizationId,
        companyId: rc.companyId,
        title: d.title,
        description: d.description,
        employmentType: d.employmentType,
        locations: d.locations,
        ctcMinLpa: d.ctcMinLpa ?? null,
        ctcMaxLpa: d.ctcMaxLpa ?? null,
        stipendMonthly: d.stipendMonthly ?? null,
        compensationNote: d.compensationNote ?? null,
        ...pickBond(d),
        requiredSkills: d.requiredSkills,
        openings: d.openings ?? null,
        applicationDeadline: d.applicationDeadline ?? null,
        driveDate: d.driveDate ?? null,
        eligibilityRules: d.eligibilityRules as unknown as Prisma.InputJsonValue,
        status: 'PROPOSED',
        proposedByRecruiterId: rc.recruiterId,
        stages: { create: stages.map((s, i) => ({ name: s.name, kind: s.kind, scheduledAt: s.scheduledAt ?? null, venue: s.venue ?? null, position: i })) },
      },
    });
    await tx.companyActivity.create({ data: { organizationId: rc.organizationId, companyId: rc.companyId, kind: 'DRIVE', summary: `Drive proposed by recruiter ${rc.userName}: ${d.title}`, metadata: { driveId: created.id } } });
    await audit({ action: 'drive.proposed', entityType: 'PlacementDrive', entityId: created.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { recruiterId: rc.recruiterId }, req }, tx);
    const recipients = [company.owner?.userId, company.createdById].filter((x): x is string => !!x);
    if (recipients.length) {
      await notify({ userIds: recipients, organizationId: rc.organizationId, type: 'drive.proposed', title: `${rc.companyName} proposed a drive: ${d.title}`, body: 'Review it, set eligibility and publish it to students.', link: `/app/org/${rc.organizationId}/drives/${created.id}` }, tx);
    }
    return created;
  });
  return { id: drive.id };
}

// ───────────────────────── Portal: candidates ─────────────────────────

function releasedView(fields: Set<ReleasableField>, a: Prisma.DriveApplicationGetPayload<{ include: typeof candidateInclude }>, resumeAvailable: boolean) {
  const m = a.membership;
  const p = m.studentProfile;
  return {
    id: a.id,
    fullName: m.user.fullName,
    department: m.department?.name ?? null,
    graduationYear: m.batch?.graduationYear ?? null,
    status: a.status,
    currentStageId: a.currentStageId,
    contact: fields.has('CONTACT') ? { email: m.user.email, phone: p?.phone ?? null } : null,
    academics: fields.has('ACADEMICS') && p ? { cgpa: p.cgpa, cgpaScale: p.cgpaScale, tenthPercent: p.tenthPercent, twelfthPercent: p.twelfthPercent, diplomaPercent: p.diplomaPercent, activeBacklogs: activeBacklogs(p), marksFromCollege: Boolean(p.marksLockedAt) } : null,
    skills: fields.has('SKILLS') && p ? p.skills.map((s) => ({ name: s.name, proficiency: s.proficiency })) : null,
    projects: fields.has('PROJECTS') && p ? p.projects.map((x) => ({ title: x.title, description: x.description, techStack: x.techStack, projectUrl: x.projectUrl, repoUrl: x.repoUrl })) : null,
    experiences: fields.has('EXPERIENCE') && p ? p.experiences.map((x) => ({ role: x.role, organization: x.organization, kind: x.kind, startDate: x.startDate, endDate: x.endDate, isCurrent: x.isCurrent, description: x.description })) : null,
    certifications: fields.has('CERTIFICATIONS') && p ? p.certifications.map((x) => ({ name: x.name, issuer: x.issuer, issueDate: x.issueDate, credentialUrl: x.credentialUrl })) : null,
    resumeAvailable,
    results: a.results.map((r) => ({ stageId: r.stageId, outcome: r.outcome, score: r.score, decidedByKind: r.decidedByKind })), // remarks are staff-only
    interviews: a.interviews.map((i) => ({ id: i.id, stageId: i.stageId, scheduledAt: i.scheduledAt, durationMinutes: i.durationMinutes, mode: i.mode, location: i.location, meetingUrl: i.meetingUrl, status: i.status, feedback: i.feedback.map((f) => ({ authorName: f.authorName, authorKind: f.authorKind, rating: f.rating, recommendation: f.recommendation, comments: f.comments, mine: false })) })),
  };
}

const candidateInclude = {
  membership: {
    select: {
      user: { select: { fullName: true, email: true } },
      department: { select: { name: true } },
      batch: { select: { graduationYear: true } },
      studentProfile: {
        select: {
          phone: true, cgpa: true, cgpaScale: true, tenthPercent: true, twelfthPercent: true, diplomaPercent: true, officialActiveBacklogs: true, marksLockedAt: true,
          backlogs: { select: { cleared: true } },
          skills: { select: { name: true, proficiency: true }, orderBy: { name: 'asc' } },
          projects: true,
          experiences: { orderBy: { startDate: 'desc' } },
          certifications: true,
        },
      },
    },
  },
  results: true,
  interviews: { where: { status: { not: 'CANCELLED' } }, orderBy: { scheduledAt: 'asc' }, include: { feedback: true } },
} satisfies Prisma.DriveApplicationInclude;

/** The candidate list is paged: a drive can have tens of thousands of shared applicants. */
export const candidatePageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(500),
  stageId: z.string().min(10).max(40).optional(),
  q: z.string().trim().max(80).optional(),
});

export async function driveForRecruiter(rc: RecruiterContext, driveId: string, paging: z.infer<typeof candidatePageQuery> = { page: 1, pageSize: 500 }) {
  const d = await recruiterDrive(rc, driveId);
  const where: Prisma.DriveApplicationWhereInput = {
    driveId,
    releasedToRecruiterAt: { not: null },
    status: { not: 'WITHDRAWN' },
    ...(paging.stageId && { currentStageId: paging.stageId, status: { in: ['APPLIED', 'IN_PROCESS'] } }),
    ...(paging.q && { membership: { user: { fullName: { contains: paging.q, mode: 'insensitive' } } } }),
  };
  const [stages, apps, total, all] = await Promise.all([
    prisma.recruitmentStage.findMany({ where: { driveId }, orderBy: { position: 'asc' }, select: { id: true, name: true, kind: true, scheduledAt: true, venue: true, position: true, resultsPublishedAt: true } }),
    prisma.driveApplication.findMany({ where, include: candidateInclude, orderBy: [{ membership: { user: { fullName: 'asc' } } }, { id: 'asc' }], skip: (paging.page - 1) * paging.pageSize, take: paging.pageSize }),
    prisma.driveApplication.count({ where }),
    prisma.driveApplication.count({ where: { driveId, releasedToRecruiterAt: { not: null }, status: { not: 'WITHDRAWN' } } }),
  ]);
  const fields = new Set(d.releasedFields as ReleasableField[]);
  const candidates = apps.map((a) => {
    const v = releasedView(fields, a, fields.has('RESUME') && Boolean(a.resumeId));
    for (const i of v.interviews) {
      const raw = a.interviews.find((x) => x.id === i.id)!;
      i.feedback = raw.feedback.map((f) => ({ authorName: f.authorName, authorKind: f.authorKind, rating: f.rating, recommendation: f.recommendation, comments: f.comments, mine: f.authorUserId === rc.userId }));
    }
    return v;
  });
  const { eligibilityRules, releasedFields, createdById: _c, proposedByRecruiterId, bypassPolicy: _b, ...pub } = d;
  return {
    ...pub,
    eligibilityRules: (eligibilityRules as { type: string }[]).filter((r) => !['DEPARTMENTS', 'BATCHES'].includes(r.type)),
    releasedFields,
    proposedByMe: proposedByRecruiterId === rc.recruiterId,
    stages,
    candidates,
    /** Matching the filters, and all shared, so screens can say "showing 500 of 30,000". */
    total,
    totalShared: all,
    page: paging.page,
    pageSize: paging.pageSize,
  };
}

export async function recruiterResults(rc: RecruiterContext, driveId: string, stageId: string, input: z.infer<typeof resultsBody>['results'], req: Request) {
  const d = await recruiterDrive(rc, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('Results can only be recorded while the drive is running');
  return recordResults(asOrg(rc), driveId, stageId, input, { kind: 'RECRUITER', userId: rc.userId }, req);
}

export async function recruiterFeedback(rc: RecruiterContext, driveId: string, interviewId: string, input: z.infer<typeof feedbackBody>) {
  await recruiterDrive(rc, driveId);
  const i = await prisma.interview.findFirst({ where: { id: interviewId, stage: { driveId }, application: { releasedToRecruiterAt: { not: null } } } });
  if (!i) throw notFound('Interview');
  return addFeedback(asOrg(rc), driveId, interviewId, input, { kind: 'RECRUITER', userId: rc.userId, name: rc.userName });
}

export async function recruiterResumeFile(rc: RecruiterContext, driveId: string, applicationId: string, req: Request) {
  const d = await recruiterDrive(rc, driveId);
  if (!(d.releasedFields as string[]).includes('RESUME')) throw forbidden('Résumés have not been shared for this drive');
  const a = await prisma.driveApplication.findFirst({ where: { id: applicationId, driveId, releasedToRecruiterAt: { not: null }, status: { not: 'WITHDRAWN' } }, select: { resumeId: true, membershipId: true } });
  if (!a?.resumeId) throw notFound('Résumé');
  const r = await prisma.resume.findUnique({ where: { id: a.resumeId }, include: { file: true } });
  if (!r || r.file.deletedAt) throw notFound('Résumé');
  await audit({ action: 'file.downloaded', entityType: 'FileAsset', entityId: r.fileId, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { purpose: 'RESUME', via: 'recruiter', recruiterId: rc.recruiterId, driveId, studentMembershipId: a.membershipId }, req });
  return r.file;
}

export async function recruiterOffers(rc: RecruiterContext) {
  const rows = await prisma.offer.findMany({
    where: { organizationId: rc.organizationId, companyId: rc.companyId, isOffCampus: false, application: { releasedToRecruiterAt: { not: null } } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, ctcLpa: true, stipendMonthly: true, location: true, joiningDate: true, status: true, createdAt: true, respondedAt: true, joinedAt: true, drive: { select: { id: true, title: true } }, membership: { select: { user: { select: { fullName: true } }, department: { select: { name: true } } } } },
  });
  return rows.map(({ membership, ...o }) => ({ ...o, candidate: membership.user.fullName, department: membership.department?.name ?? null }));
}
