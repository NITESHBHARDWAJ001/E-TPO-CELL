/**
 * Company drive add-on, phase 1: the switch, per-drive grants, updates to students, the company console
 * and each student's journey through a drive.
 *
 * Off unless a college turns it on. When off, everything here answers "not found", so the platform
 * behaves as it did before. Nothing in this module rewrites eligibility, result or publish logic.
 *
 * Who reaches whom:
 *  - the placement office writes to every applicant still in the drive;
 *  - the company writes only to applicants the office has released to it, and (unless the office allows
 *    direct posting for that drive) only after the office approves.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import type { RecruiterContext } from '../recruiters/recruiters.service.js';
import { assertStaff, loadDrive } from '../placements/drives.service.js';

export const UPDATE_KINDS = ['GENERAL', 'SCHEDULE', 'VENUE', 'DOCUMENTS', 'DELAY'] as const;
/** Updates reach many students at once, so each drive has a daily ceiling. */
const DAILY_LIMIT = 20;
/** Sending to a whole drive writes one row per student, which can take longer than Prisma's 5 second default. */
const BULK_TX = { timeout: 120_000, maxWait: 10_000 };
/** Applications that still hear about the drive. */
const STILL_IN = ['APPLIED', 'IN_PROCESS', 'SELECTED'];

export const settingBody = z.object({ enabled: z.boolean() });
export const delegationBody = z.object({ granted: z.boolean(), allowDirectUpdates: z.boolean().default(false) });
export const updateBody = z.object({
  kind: z.enum(UPDATE_KINDS).default('GENERAL'),
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(2000),
  stageId: z.string().min(10).max(40).nullable().optional(),
});
export const rejectBody = z.object({ reason: z.string().trim().min(3).max(500) });

export async function isEnabled(organizationId: string) {
  const s = await prisma.companyDriveSetting.findUnique({ where: { organizationId } });
  return Boolean(s?.enabled);
}

async function requireEnabled(organizationId: string) {
  if (!(await isEnabled(organizationId))) throw notFound('Company drive add-on');
}

// ───────────────────────── Shared ─────────────────────────

type UpdateRow = Prisma.DriveUpdateGetPayload<{ include: { _count: { select: { recipients: true } } } }>;

const updateDto = (u: UpdateRow) => ({
  id: u.id, kind: u.kind, title: u.title, body: u.body, stageId: u.stageId, status: u.status,
  authorKind: u.authorKind, authorName: u.authorName, decisionNote: u.decisionNote,
  createdAt: u.createdAt, publishedAt: u.publishedAt, recipientCount: u._count.recipients,
});

const listUpdates = async (where: Prisma.DriveUpdateWhereInput) =>
  (await prisma.driveUpdate.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { recipients: true } } } })).map(updateDto);

async function checkStage(driveId: string, stageId: string | null | undefined) {
  if (stageId && !(await prisma.recruitmentStage.findFirst({ where: { id: stageId, driveId } }))) throw badRequest('That round is not part of this drive');
}

async function checkDailyLimit(driveId: string) {
  const n = await prisma.driveUpdate.count({ where: { driveId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  if (n >= DAILY_LIMIT) throw conflict(`This drive already has ${DAILY_LIMIT} updates in the last 24 hours`);
}

/** Fix the audience, mark published and notify. */
async function deliver(tx: Tx, update: { id: string; organizationId: string; driveId: string; stageId: string | null; authorKind: string; title: string; body: string }, decidedById: string | null) {
  const apps = await tx.driveApplication.findMany({
    where: {
      driveId: update.driveId,
      status: { in: STILL_IN },
      ...(update.stageId && { currentStageId: update.stageId }),
      ...(update.authorKind === 'RECRUITER' && { releasedToRecruiterAt: { not: null } }),
    },
    select: { membershipId: true, membership: { select: { userId: true } } },
  });
  await tx.driveUpdateRecipient.createMany({ data: apps.map((a) => ({ updateId: update.id, membershipId: a.membershipId })), skipDuplicates: true });
  // Conditional on still being unpublished, so two approvals cannot send it twice.
  const moved = await tx.driveUpdate.updateMany({ where: { id: update.id, status: 'PENDING' }, data: { status: 'PUBLISHED', publishedAt: new Date(), decidedById } });
  if (!moved.count) throw conflict('This update was already handled');
  const d = await tx.placementDrive.findUniqueOrThrow({ where: { id: update.driveId }, select: { company: { select: { name: true } } } });
  await notify(
    { userIds: apps.map((a) => a.membership.userId), organizationId: update.organizationId, type: 'drive.update', title: `${d.company.name}: ${update.title}`, body: update.body.slice(0, 200), link: `/app/org/${update.organizationId}/opportunities/${update.driveId}` },
    tx,
  );
  return apps.length;
}

// ───────────────────────── Placement office ─────────────────────────

export async function getSetting(ctx: OrgContext) {
  assertStaff(ctx);
  return { enabled: await isEnabled(ctx.organizationId) };
}

export async function setSetting(ctx: OrgContext, enabled: boolean, req: Request) {
  assertStaff(ctx);
  await prisma.$transaction(async (tx) => {
    await tx.companyDriveSetting.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, enabled, updatedById: ctx.userId }, update: { enabled, updatedById: ctx.userId } });
    await audit({ action: enabled ? 'company_drive.enabled' : 'company_drive.disabled', entityType: 'Organization', entityId: ctx.organizationId, organizationId: ctx.organizationId, req }, tx);
  });
  return { enabled };
}

async function staffDrive(ctx: OrgContext, driveId: string) {
  assertStaff(ctx);
  await requireEnabled(ctx.organizationId);
  return loadDrive(ctx, driveId);
}

export async function staffView(ctx: OrgContext, driveId: string) {
  await staffDrive(ctx, driveId);
  const [delegation, updates, stages] = await Promise.all([
    prisma.driveDelegation.findUnique({ where: { driveId } }),
    listUpdates({ driveId }),
    prisma.recruitmentStage.findMany({ where: { driveId }, orderBy: { position: 'asc' }, select: { id: true, name: true } }),
  ]);
  return { delegation: delegation && { allowDirectUpdates: delegation.allowDirectUpdates, grantedAt: delegation.createdAt }, updates, stages, canManage: ctx.permissions.has('placement.drive.manage') };
}

export async function setDelegation(ctx: OrgContext, driveId: string, input: z.infer<typeof delegationBody>, req: Request) {
  await staffDrive(ctx, driveId);
  await prisma.$transaction(async (tx) => {
    if (input.granted) {
      await tx.driveDelegation.upsert({
        where: { driveId },
        create: { driveId, organizationId: ctx.organizationId, allowDirectUpdates: input.allowDirectUpdates, grantedById: ctx.userId },
        update: { allowDirectUpdates: input.allowDirectUpdates },
      });
    } else {
      await tx.driveDelegation.deleteMany({ where: { driveId } });
      // Nothing the company queued may go out after its access is withdrawn.
      await tx.driveUpdate.updateMany({ where: { driveId, status: 'PENDING', authorKind: 'RECRUITER' }, data: { status: 'REJECTED', decisionNote: 'Company access was withdrawn', decidedById: ctx.userId } });
    }
    await audit({ action: input.granted ? 'company_drive.granted' : 'company_drive.revoked', entityType: 'PlacementDrive', entityId: driveId, organizationId: ctx.organizationId, metadata: { allowDirectUpdates: input.granted && input.allowDirectUpdates }, req }, tx);
  });
  return { ok: true };
}

export async function staffPost(ctx: OrgContext, driveId: string, authorName: string, input: z.infer<typeof updateBody>, req: Request) {
  const d = await staffDrive(ctx, driveId);
  if (['DRAFT', 'PROPOSED'].includes(d.status)) throw conflict('Students can’t see this drive yet, so there is no one to update');
  await checkStage(driveId, input.stageId);
  await checkDailyLimit(driveId);
  return prisma.$transaction(async (tx) => {
    const u = await tx.driveUpdate.create({ data: { organizationId: ctx.organizationId, driveId, stageId: input.stageId ?? null, kind: input.kind, title: input.title, body: input.body, authorKind: 'STAFF', authorUserId: ctx.userId, authorName } });
    const recipients = await deliver(tx, u, ctx.userId);
    await audit({ action: 'company_drive.update_published', entityType: 'DriveUpdate', entityId: u.id, organizationId: ctx.organizationId, metadata: { driveId, recipients }, req }, tx);
    return { id: u.id, status: 'PUBLISHED', recipients };
 }, BULK_TX);
}

async function pendingUpdate(ctx: OrgContext, updateId: string) {
  assertStaff(ctx);
  await requireEnabled(ctx.organizationId);
  const u = await prisma.driveUpdate.findFirst({ where: { id: updateId, organizationId: ctx.organizationId, drive: { deletedAt: null } } });
  if (!u) throw notFound('Update');
  if (u.status !== 'PENDING') throw conflict('This update was already handled');
  return u;
}

/** Tell the company user what happened to their update. */
async function tellAuthor(tx: Tx, u: { organizationId: string; driveId: string; authorUserId: string; title: string }, title: string, body?: string) {
  const r = await tx.recruiter.findFirst({ where: { userId: u.authorUserId, organizationId: u.organizationId, status: 'ACTIVE' }, select: { id: true } });
  if (r) await notify({ userIds: [u.authorUserId], organizationId: u.organizationId, type: 'drive.update_decision', title: `${title}: ${u.title}`, body, link: `/app/recruiter/${r.id}/drives/${u.driveId}` }, tx);
}

export async function approve(ctx: OrgContext, updateId: string, req: Request) {
  const u = await pendingUpdate(ctx, updateId);
  const d = await loadDrive(ctx, u.driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('The drive is no longer running, so this update can’t be sent');
  return prisma.$transaction(async (tx) => {
    const recipients = await deliver(tx, u, ctx.userId);
    await tellAuthor(tx, u, 'Your update was sent');
    await audit({ action: 'company_drive.update_approved', entityType: 'DriveUpdate', entityId: u.id, organizationId: ctx.organizationId, metadata: { driveId: u.driveId, recipients }, req }, tx);
    return { recipients };
 }, BULK_TX);
}

export async function reject(ctx: OrgContext, updateId: string, reason: string, req: Request) {
  const u = await pendingUpdate(ctx, updateId);
  await prisma.$transaction(async (tx) => {
    const moved = await tx.driveUpdate.updateMany({ where: { id: u.id, status: 'PENDING' }, data: { status: 'REJECTED', decisionNote: reason, decidedById: ctx.userId } });
    if (!moved.count) throw conflict('This update was already handled');
    await tellAuthor(tx, u, 'Your update was not sent', reason);
    await audit({ action: 'company_drive.update_rejected', entityType: 'DriveUpdate', entityId: u.id, organizationId: ctx.organizationId, metadata: { driveId: u.driveId }, req }, tx);
  });
  return { ok: true };
}

// ───────────────────────── Company ─────────────────────────

/** The same drives the recruiter portal already shows this company. */
const companyDrives = (rc: RecruiterContext): Prisma.PlacementDriveWhereInput => ({
  organizationId: rc.organizationId,
  companyId: rc.companyId,
  deletedAt: null,
  OR: [{ status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } }, { status: { in: ['PROPOSED', 'DRAFT'] }, proposedByRecruiterId: rc.recruiterId }],
});

/** Staff who run drives, told when a company needs them. */
export async function officeUserIds(organizationId: string, tx: Tx = prisma) {
  const rows = await tx.organizationMembership.findMany({
    where: { organizationId, status: 'ACTIVE', userType: 'ORGANIZATION_STAFF', roles: { some: { role: { permissions: { some: { permission: { key: 'placement.drive.manage' } } } } } } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

/** Whether to show the console at all. Answers rather than failing, so the menu can ask. */
export async function companyStatus(rc: RecruiterContext) {
  return { enabled: await isEnabled(rc.organizationId) };
}

export async function companyConsole(rc: RecruiterContext) {
  await requireEnabled(rc.organizationId);
  const drives = await prisma.placementDrive.findMany({
    where: companyDrives(rc),
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, title: true, status: true, driveDate: true, applicationDeadline: true,
      delegation: { select: { allowDirectUpdates: true } },
      stages: { orderBy: { position: 'asc' }, select: { id: true, name: true, scheduledAt: true, resultsPublishedAt: true } },
      updates: { where: { authorKind: 'RECRUITER', status: 'PENDING' }, select: { id: true } },
    },
  });
  // The counts are made in the database: a drive can hold tens of thousands of candidates.
  // Only released candidates are ever counted for a company.
  const released = (driveId: string): Prisma.DriveApplicationWhereInput => ({ driveId, releasedToRecruiterAt: { not: null }, status: { not: 'WITHDRAWN' } });
  const ACTIVE = ['APPLIED', 'IN_PROCESS'] as const;
  const counted = await Promise.all(drives.map(async (d) => {
    const [byStatus, atStage, undecided] = await Promise.all([
      prisma.driveApplication.groupBy({ by: ['status'], where: released(d.id), _count: { _all: true } }),
      prisma.driveApplication.groupBy({ by: ['currentStageId'], where: { ...released(d.id), status: { in: [...ACTIVE] } }, _count: { _all: true } }),
      Promise.all(d.stages.map((s) => prisma.driveApplication.count({ where: { ...released(d.id), status: { in: [...ACTIVE] }, currentStageId: s.id, NOT: { results: { some: { stageId: s.id, outcome: { not: 'PENDING' } } } } } }))),
    ]);
    return { byStatus, atStage, undecided };
  }));
  return {
    organization: { id: rc.organizationId, name: rc.organizationName },
    drives: drives.map(({ delegation, stages, updates, ...d }, i) => {
      const { byStatus, atStage, undecided } = counted[i]!;
      const n = (st: string) => byStatus.find((g) => g.status === st)?._count._all ?? 0;
      return {
        ...d,
        granted: Boolean(delegation),
        candidates: byStatus.reduce((t, g) => t + g._count._all, 0),
        selected: n('SELECTED'),
        rejected: n('REJECTED'),
        pendingUpdates: updates.length,
        stages: stages.map((s, j) => ({ ...s, atStage: atStage.find((g) => g.currentStageId === s.id)?._count._all ?? 0, undecided: undecided[j]! })),
      };
    }),
  };
}

export async function companyDrive(rc: RecruiterContext, driveId: string) {
  await requireEnabled(rc.organizationId);
  const d = await prisma.placementDrive.findFirst({ where: { ...companyDrives(rc), id: driveId }, include: { delegation: true } });
  if (!d) throw notFound('Drive');
  return d;
}

export async function companyDriveView(rc: RecruiterContext, driveId: string) {
  const d = await companyDrive(rc, driveId);
  const [updates, stages] = await Promise.all([
    // The company sees its own updates in any state, and what the office has actually sent.
    listUpdates({ driveId, OR: [{ authorKind: 'RECRUITER' }, { status: 'PUBLISHED' }] }),
    prisma.recruitmentStage.findMany({ where: { driveId }, orderBy: { position: 'asc' }, select: { id: true, name: true } }),
  ]);
  return { delegation: d.delegation && { allowDirectUpdates: d.delegation.allowDirectUpdates }, updates, stages };
}

export async function companyPost(rc: RecruiterContext, driveId: string, input: z.infer<typeof updateBody>, req: Request) {
  const d = await companyDrive(rc, driveId);
  if (!d.delegation) throw forbidden('The placement office has not given your company access to run this drive');
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('Updates can only be sent while the drive is running');
  await checkStage(driveId, input.stageId);
  await checkDailyLimit(driveId);
  const direct = d.delegation.allowDirectUpdates;
  return prisma.$transaction(async (tx) => {
    const u = await tx.driveUpdate.create({ data: { organizationId: rc.organizationId, driveId, stageId: input.stageId ?? null, kind: input.kind, title: input.title, body: input.body, authorKind: 'RECRUITER', authorUserId: rc.userId, authorName: `${rc.userName} (${rc.companyName})` } });
    let recipients = 0;
    if (direct) recipients = await deliver(tx, u, null);
    else {
      await notify({ userIds: await officeUserIds(rc.organizationId, tx), organizationId: rc.organizationId, type: 'drive.update_review', title: `${rc.companyName} wants to send an update`, body: u.title, link: `/app/org/${rc.organizationId}/drives/${driveId}` }, tx);
    }
    await audit({ action: direct ? 'company_drive.update_published' : 'company_drive.update_submitted', entityType: 'DriveUpdate', entityId: u.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId, recipients }, req }, tx);
    return { id: u.id, status: direct ? 'PUBLISHED' : 'PENDING', recipients };
 }, BULK_TX);
}

export async function companyWithdraw(rc: RecruiterContext, driveId: string, updateId: string, req: Request) {
  await companyDrive(rc, driveId);
  const moved = await prisma.driveUpdate.updateMany({ where: { id: updateId, driveId, authorKind: 'RECRUITER', status: 'PENDING' }, data: { status: 'WITHDRAWN' } });
  if (!moved.count) throw notFound('Pending update');
  await audit({ action: 'company_drive.update_withdrawn', entityType: 'DriveUpdate', entityId: updateId, organizationId: rc.organizationId, actorUserId: rc.userId, req });
  return { ok: true };
}

// ───────────────────────── Student ─────────────────────────

type StepState = 'DONE' | 'CURRENT' | 'UPCOMING' | 'FAILED' | 'SKIPPED';

/**
 * A student's own journey. Built only from what students may already see: round outcomes appear
 * once published, never before, and never with scores or staff remarks.
 */
export async function journey(ctx: OrgContext, driveId: string) {
  if (ctx.userType !== 'STUDENT_ALUMNI' || !ctx.permissions.has('placement.application.apply')) throw forbidden();
  await requireEnabled(ctx.organizationId);
  const app = await prisma.driveApplication.findFirst({
    where: { driveId, membershipId: ctx.membershipId, organizationId: ctx.organizationId, drive: { deletedAt: null } },
    include: {
      drive: { select: { stages: { orderBy: { position: 'asc' }, select: { id: true, name: true, scheduledAt: true, resultsPublishedAt: true } } } },
      results: { select: { stageId: true, outcome: true } },
      offers: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } },
    },
  });
  if (!app) throw notFound('Application');

  const stopped = app.status === 'REJECTED' || app.status === 'WITHDRAWN';
  const steps: { key: string; label: string; state: StepState; at: Date | null }[] = [{ key: 'applied', label: 'Applied', state: 'DONE', at: app.createdAt }];
  for (const s of app.drive.stages) {
    const outcome = s.resultsPublishedAt ? app.results.find((r) => r.stageId === s.id)?.outcome : undefined;
    const state: StepState =
      outcome === 'PASSED' ? 'DONE'
      : outcome === 'FAILED' || outcome === 'ABSENT' ? 'FAILED'
      : stopped ? 'SKIPPED'
      : app.currentStageId === s.id && app.status !== 'SELECTED' ? 'CURRENT'
      : 'UPCOMING';
    steps.push({ key: s.id, label: s.name, state, at: state === 'DONE' || state === 'FAILED' ? s.resultsPublishedAt : s.scheduledAt });
  }
  const offer = app.offers[0];
  steps.push({ key: 'selected', label: 'Selected', state: app.status === 'SELECTED' || offer ? 'DONE' : stopped ? 'SKIPPED' : 'UPCOMING', at: null });
  const offerState: StepState = !offer ? (stopped ? 'SKIPPED' : app.status === 'SELECTED' ? 'CURRENT' : 'UPCOMING') : ['ACCEPTED', 'JOINED'].includes(offer.status) ? 'DONE' : offer.status === 'EXTENDED' ? 'CURRENT' : 'FAILED';
  steps.push({ key: 'offer', label: offer?.status === 'DECLINED' ? 'Offer declined' : offer?.status === 'REVOKED' ? 'Offer withdrawn' : 'Offer', state: offerState, at: offer?.createdAt ?? null });
  steps.push({ key: 'joined', label: 'Joined', state: offer?.status === 'JOINED' ? 'DONE' : stopped || offerState === 'FAILED' ? 'SKIPPED' : 'UPCOMING', at: null });

  const updates = await prisma.driveUpdate.findMany({
    where: { driveId, status: 'PUBLISHED', recipients: { some: { membershipId: ctx.membershipId } } },
    orderBy: { publishedAt: 'desc' },
    select: { id: true, kind: true, title: true, body: true, authorKind: true, publishedAt: true },
  });
  return { status: app.status, steps, updates };
}
