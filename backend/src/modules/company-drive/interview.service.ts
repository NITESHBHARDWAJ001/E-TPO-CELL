/**
 * Company drive add-on, phase 5: the company's interview slots, meeting links and interviewers.
 *
 * Slots become ordinary `Interview` rows, so the office's and the student's existing screens show them.
 * The company proposes a batch; it is created when the office approves, or at once on drives where the
 * office allows the company to post directly.
 *
 * Interviewers have no account. Each gets a secret, expiring, revocable link that shows only the slots
 * assigned to them.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import { driveForRecruiter, type RecruiterContext } from '../recruiters/recruiters.service.js';
import { assertStaff, loadDrive } from '../placements/drives.service.js';
import { addFeedback } from '../placements/applications.service.js';
import type { feedbackBody } from '../placements/placements.schemas.js';
import { companyDrive, isEnabled, officeUserIds } from './company-drive.service.js';

const LINK_DAYS = 30;
const MAX_INTERVIEWERS = 30;
const ACTIVE = ['APPLIED', 'IN_PROCESS'];
const id = z.string().min(10).max(40);

export const interviewerBody = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(254).nullable().optional() });
export const planBody = z.object({
  stageId: id,
  applicationIds: z.array(id).min(1).max(200),
  interviewerIds: z.array(id).min(1).max(8),
  /** true: all chosen interviewers sit on every slot. false: candidates are shared between them, in parallel. */
  together: z.boolean().default(false),
  startsAt: z.coerce.date(),
  durationMinutes: z.number().int().min(5).max(240).default(30),
  gapMinutes: z.number().int().min(0).max(240).default(0),
  mode: z.enum(['IN_PERSON', 'ONLINE']).default('ONLINE'),
  location: z.string().trim().max(200).nullable().optional(),
  meetingUrl: z.string().trim().url().max(500).refine((v) => /^https:\/\//i.test(v), 'The meeting link must start with https://').nullable().optional(),
});
export const planDecisionBody = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() });
export const attendanceBody = z.object({ status: z.enum(['COMPLETED', 'NO_SHOW']) });

interface Slot { applicationId: string; startsAt: string; interviewerIds: string[] }
interface Payload { slots: Slot[]; durationMinutes: number; mode: 'IN_PERSON' | 'ONLINE'; location: string | null; meetingUrl: string | null }

async function granted(rc: RecruiterContext, driveId: string) {
  const d = await companyDrive(rc, driveId);
  if (!d.delegation) throw forbidden('The placement office has not given your company access to run this drive');
  return d;
}

const newToken = () => {
  const token = randomToken(32);
  return { token, tokenHash: sha256(token), expiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) };
};

const interviewerDto = (i: { id: string; name: string; email: string | null; expiresAt: Date; revokedAt: Date | null }) => ({ id: i.id, name: i.name, email: i.email, expiresAt: i.expiresAt, active: !i.revokedAt && i.expiresAt > new Date() });

async function names(applicationIds: string[]) {
  const apps = await prisma.driveApplication.findMany({ where: { id: { in: applicationIds } }, select: { id: true, membership: { select: { user: { select: { fullName: true } } } } } });
  return new Map(apps.map((a) => [a.id, a.membership.user.fullName]));
}

async function plansDto(where: Prisma.CompanyInterviewPlanWhereInput) {
  const plans = await prisma.companyInterviewPlan.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 });
  if (!plans.length) return [];
  const payloads = plans.map((p) => p.payload as unknown as Payload);
  const [candidate, people, stages] = await Promise.all([
    names(payloads.flatMap((p) => p.slots.map((s) => s.applicationId))),
    prisma.companyInterviewer.findMany({ where: { id: { in: payloads.flatMap((p) => p.slots.flatMap((s) => s.interviewerIds)) } }, select: { id: true, name: true } }),
    prisma.recruitmentStage.findMany({ where: { id: { in: plans.map((p) => p.stageId) } }, select: { id: true, name: true } }),
  ]);
  const who = new Map(people.map((p) => [p.id, p.name]));
  return plans.map((p, i) => {
    const data = payloads[i]!;
    return {
      id: p.id, status: p.status, decisionNote: p.decisionNote, createdAt: p.createdAt,
      stageName: stages.find((s) => s.id === p.stageId)?.name ?? '',
      durationMinutes: data.durationMinutes, mode: data.mode, location: data.location, meetingUrl: data.meetingUrl,
      slots: data.slots.map((s) => ({ startsAt: s.startsAt, candidate: candidate.get(s.applicationId) ?? 'Removed', interviewers: s.interviewerIds.map((x) => who.get(x) ?? 'Removed') })),
    };
  });
}

// ───────────────────────── Company ─────────────────────────

export async function companyView(rc: RecruiterContext, driveId: string) {
  const d = await granted(rc, driveId);
  const view = await driveForRecruiter(rc, driveId);
  const [interviewers, plans, assignments] = await Promise.all([
    prisma.companyInterviewer.findMany({ where: { driveId, companyId: rc.companyId }, orderBy: { createdAt: 'asc' } }),
    plansDto({ driveId, companyId: rc.companyId }),
    prisma.companyInterviewAssignment.findMany({ where: { interviewer: { driveId, companyId: rc.companyId } }, select: { interviewId: true, interviewer: { select: { name: true } } } }),
  ]);
  return {
    direct: d.delegation!.allowDirectUpdates,
    title: d.title,
    stages: view.stages.map((s) => ({ id: s.id, name: s.name })),
    candidates: view.candidates.filter((c) => ACTIVE.includes(c.status)).map((c) => ({ id: c.id, name: c.fullName, currentStageId: c.currentStageId })),
    interviewers: interviewers.map(interviewerDto),
    plans,
    slots: view.candidates.flatMap((c) => c.interviews.map((i) => ({
      id: i.id, candidate: c.fullName, scheduledAt: i.scheduledAt, durationMinutes: i.durationMinutes, status: i.status,
      interviewers: assignments.filter((a) => a.interviewId === i.id).map((a) => a.interviewer.name),
      feedback: i.feedback.map((f) => ({ authorName: f.authorName, rating: f.rating, recommendation: f.recommendation, comments: f.comments })),
    }))).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()),
  };
}

/** The link token is returned once; only its hash is stored. */
export async function addInterviewer(rc: RecruiterContext, driveId: string, input: z.infer<typeof interviewerBody>) {
  await granted(rc, driveId);
  if ((await prisma.companyInterviewer.count({ where: { driveId, revokedAt: null } })) >= MAX_INTERVIEWERS) throw conflict(`A drive can have at most ${MAX_INTERVIEWERS} interviewers`);
  const { token, tokenHash, expiresAt } = newToken();
  const i = await prisma.companyInterviewer.create({ data: { organizationId: rc.organizationId, companyId: rc.companyId, driveId, name: input.name, email: input.email ?? null, tokenHash, expiresAt } });
  await audit({ action: 'company_drive.interviewer_added', entityType: 'CompanyInterviewer', entityId: i.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId } });
  return { id: i.id, token };
}

export async function renewLink(rc: RecruiterContext, driveId: string, interviewerId: string) {
  await granted(rc, driveId);
  const { token, tokenHash, expiresAt } = newToken();
  const moved = await prisma.companyInterviewer.updateMany({ where: { id: interviewerId, driveId, companyId: rc.companyId }, data: { tokenHash, expiresAt, revokedAt: null } });
  if (!moved.count) throw notFound('Interviewer');
  await audit({ action: 'company_drive.interviewer_link_renewed', entityType: 'CompanyInterviewer', entityId: interviewerId, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId } });
  return { id: interviewerId, token };
}

export async function revokeByCompany(rc: RecruiterContext, driveId: string, interviewerId: string) {
  await companyDrive(rc, driveId);
  const moved = await prisma.companyInterviewer.updateMany({ where: { id: interviewerId, driveId, companyId: rc.companyId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!moved.count) throw notFound('Interviewer');
  await audit({ action: 'company_drive.interviewer_revoked', entityType: 'CompanyInterviewer', entityId: interviewerId, organizationId: rc.organizationId, actorUserId: rc.userId });
  return { ok: true };
}

/** Everything that must still be true when slots are proposed and again when they are approved. */
async function check(tx: Tx, driveId: string, stageId: string, companyId: string, data: Payload) {
  const drive = await tx.placementDrive.findFirstOrThrow({ where: { id: driveId } });
  if (!['PUBLISHED', 'CLOSED'].includes(drive.status)) throw conflict('Interviews can only be scheduled on a live drive');
  if (!(await tx.recruitmentStage.findFirst({ where: { id: stageId, driveId } }))) throw notFound('Round');
  const appIds = data.slots.map((s) => s.applicationId);
  const here = await tx.driveApplication.count({ where: { id: { in: appIds }, driveId, currentStageId: stageId, status: { in: ACTIVE }, releasedToRecruiterAt: { not: null } } });
  if (here !== appIds.length) throw conflict('Some candidates are no longer waiting at this round');
  const people = [...new Set(data.slots.flatMap((s) => s.interviewerIds))];
  if ((await tx.companyInterviewer.count({ where: { id: { in: people }, driveId, companyId, revokedAt: null } })) !== people.length) throw badRequest('Unknown or removed interviewer');

  // Slots already booked for these people, leaving out the ones this batch replaces.
  const memberOf = new Map((await tx.driveApplication.findMany({ where: { id: { in: appIds } }, select: { id: true, membershipId: true } })).map((a) => [a.id, a.membershipId]));
  const booked = await tx.interview.findMany({
    where: { status: 'SCHEDULED', NOT: { applicationId: { in: appIds }, stageId }, OR: [{ application: { membershipId: { in: [...memberOf.values()] } } }, { companyAssignments: { some: { interviewerId: { in: people } } } }] },
    select: { application: { select: { membershipId: true } }, scheduledAt: true, durationMinutes: true, companyAssignments: { select: { interviewerId: true } } },
  });
  for (const slot of data.slots) {
    const from = new Date(slot.startsAt).getTime();
    const to = from + data.durationMinutes * 60_000;
    const clash = booked.find((b) => b.scheduledAt.getTime() < to && b.scheduledAt.getTime() + b.durationMinutes * 60_000 > from
      && (b.application.membershipId === memberOf.get(slot.applicationId) || b.companyAssignments.some((a) => slot.interviewerIds.includes(a.interviewerId))));
    if (clash) throw conflict(clash.application.membershipId === memberOf.get(slot.applicationId) ? 'A candidate already has an interview at that time' : 'An interviewer is already booked at that time');
  }
  return drive;
}

/** Creates the interviews. Same effect as the office scheduling them: a new slot replaces the old one. */
async function apply(planId: string, decidedById: string) {
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.companyInterviewPlan.updateMany({ where: { id: planId, status: 'PENDING' }, data: { status: 'APPROVED', decidedById } });
    if (!claimed.count) throw conflict('These slots are not waiting for approval');
    const plan = await tx.companyInterviewPlan.findUniqueOrThrow({ where: { id: planId } });
    const data = plan.payload as unknown as Payload;
    const drive = await check(tx, plan.driveId, plan.stageId, plan.companyId, data);
    const stage = await tx.recruitmentStage.findUniqueOrThrow({ where: { id: plan.stageId } });
    const appIds = data.slots.map((s) => s.applicationId);
    await tx.interview.updateMany({ where: { applicationId: { in: appIds }, stageId: stage.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    const zone = await orgZone(plan.organizationId);
    const users = await tx.driveApplication.findMany({ where: { id: { in: appIds } }, select: { id: true, membership: { select: { userId: true } } } });
    for (const s of data.slots) {
      const at = new Date(s.startsAt);
      await tx.interview.create({
        data: {
          applicationId: s.applicationId, stageId: stage.id, scheduledAt: at, durationMinutes: data.durationMinutes, mode: data.mode, location: data.location, meetingUrl: data.meetingUrl, createdById: plan.createdById,
          companyAssignments: { create: s.interviewerIds.map((interviewerId) => ({ interviewerId })) },
        },
      });
      await notify(
        { userIds: [users.find((u) => u.id === s.applicationId)!.membership.userId], organizationId: plan.organizationId, type: 'drive.interview_scheduled', title: `${stage.name} scheduled for ${drive.title}`, body: `${formatInZone(at, zone)}${data.mode === 'ONLINE' ? ' (online)' : data.location ? ` at ${data.location}` : ''}`, link: `/app/org/${plan.organizationId}/opportunities/${plan.driveId}` },
        tx,
      );
    }
    await audit({ action: 'company_drive.interviews_scheduled', entityType: 'RecruitmentStage', entityId: stage.id, organizationId: plan.organizationId, actorUserId: decidedById, metadata: { driveId: plan.driveId, count: data.slots.length } }, tx);
  });
}

export async function propose(rc: RecruiterContext, driveId: string, input: z.infer<typeof planBody>) {
  const d = await granted(rc, driveId);
  if (input.mode === 'ONLINE' && !input.meetingUrl) throw badRequest('Add the meeting link for online interviews');
  if (input.startsAt.getTime() < Date.now()) throw badRequest('Choose a start time in the future');
  const apps = [...new Set(input.applicationIds)];
  const people = [...new Set(input.interviewerIds)];
  const step = (input.durationMinutes + input.gapMinutes) * 60_000;
  const lanes = input.together ? 1 : people.length;
  const slots: Slot[] = apps.map((applicationId, i) => ({
    applicationId,
    startsAt: new Date(input.startsAt.getTime() + Math.floor(i / lanes) * step).toISOString(),
    interviewerIds: input.together ? people : [people[i % lanes]!],
  }));
  const data: Payload = { slots, durationMinutes: input.durationMinutes, mode: input.mode, location: input.location ?? null, meetingUrl: input.meetingUrl ?? null };
  const plan = await prisma.$transaction(async (tx) => {
    await check(tx, driveId, input.stageId, rc.companyId, data);
    if ((await tx.companyInterviewPlan.count({ where: { driveId, status: 'PENDING' } })) >= 10) throw conflict('Wait for the placement office to answer your earlier requests');
    return tx.companyInterviewPlan.create({ data: { organizationId: rc.organizationId, driveId, stageId: input.stageId, companyId: rc.companyId, createdById: rc.userId, payload: data as unknown as Prisma.InputJsonValue } });
  });
  if (d.delegation!.allowDirectUpdates) {
    await apply(plan.id, rc.userId);
    return { status: 'APPROVED', slots: slots.length };
  }
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'drive.interview_review', title: `${rc.companyName} proposed ${slots.length} interview slot${slots.length === 1 ? '' : 's'}`, link: `/app/org/${rc.organizationId}/drives/${driveId}` });
  return { status: 'PENDING', slots: slots.length };
}

export async function withdrawPlan(rc: RecruiterContext, driveId: string, planId: string) {
  await companyDrive(rc, driveId);
  const moved = await prisma.companyInterviewPlan.updateMany({ where: { id: planId, driveId, companyId: rc.companyId, status: 'PENDING' }, data: { status: 'WITHDRAWN' } });
  if (!moved.count) throw conflict('These slots are not waiting for approval');
  return { ok: true };
}

// ───────────────────────── Placement office ─────────────────────────

async function office(ctx: OrgContext, driveId: string) {
  assertStaff(ctx);
  if (!(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  await loadDrive(ctx, driveId);
}

export async function officeView(ctx: OrgContext, driveId: string) {
  await office(ctx, driveId);
  const [plans, interviewers] = await Promise.all([plansDto({ driveId, status: { not: 'WITHDRAWN' } }), prisma.companyInterviewer.findMany({ where: { driveId }, orderBy: { createdAt: 'asc' } })]);
  return { plans, interviewers: interviewers.map(interviewerDto) };
}

export async function decidePlan(ctx: OrgContext, driveId: string, planId: string, input: z.infer<typeof planDecisionBody>, req: Request) {
  await office(ctx, driveId);
  const plan = await prisma.companyInterviewPlan.findFirst({ where: { id: planId, driveId, organizationId: ctx.organizationId } });
  if (!plan) throw notFound('Interview request');
  if (input.approve) await apply(plan.id, ctx.userId);
  else {
    if (!input.note) throw badRequest('Say why the slots are not approved');
    const moved = await prisma.companyInterviewPlan.updateMany({ where: { id: plan.id, status: 'PENDING' }, data: { status: 'REJECTED', decisionNote: input.note, decidedById: ctx.userId } });
    if (!moved.count) throw conflict('These slots are not waiting for approval');
    await audit({ action: 'company_drive.interviews_rejected', entityType: 'CompanyInterviewPlan', entityId: plan.id, organizationId: ctx.organizationId, req });
  }
  return { ok: true };
}

export async function revokeByOffice(ctx: OrgContext, driveId: string, interviewerId: string, req: Request) {
  await office(ctx, driveId);
  const moved = await prisma.companyInterviewer.updateMany({ where: { id: interviewerId, driveId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!moved.count) throw notFound('Interviewer');
  await audit({ action: 'company_drive.interviewer_revoked', entityType: 'CompanyInterviewer', entityId: interviewerId, organizationId: ctx.organizationId, req });
  return { ok: true };
}

// ───────────────────────── Interviewer (secret link) ─────────────────────────

/** Every failure answers the same way, so a link reveals nothing about why it stopped working. */
async function byToken(token: unknown) {
  const gone = () => notFound('Interview link');
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw gone();
  const who = await prisma.companyInterviewer.findUnique({
    where: { tokenHash: sha256(token) },
    include: { drive: { select: { id: true, title: true, companyId: true, organizationId: true, deletedAt: true, delegation: { select: { driveId: true } }, company: { select: { name: true, deletedAt: true } }, organization: { select: { name: true, status: true } } } } },
  });
  if (!who || who.revokedAt || who.expiresAt <= new Date()) throw gone();
  const d = who.drive;
  if (d.deletedAt || !d.delegation || d.companyId !== who.companyId || d.company.deletedAt || d.organization.status !== 'ACTIVE' || !(await isEnabled(d.organizationId))) throw gone();
  return who;
}

export async function interviewerView(token: unknown) {
  const who = await byToken(token);
  const rc: RecruiterContext = { recruiterId: '', userId: `interviewer:${who.id}`, userName: who.name, organizationId: who.organizationId, organizationName: who.drive.organization.name, companyId: who.companyId, companyName: who.drive.company.name };
  const [view, mine] = await Promise.all([driveForRecruiter(rc, who.driveId), prisma.companyInterviewAssignment.findMany({ where: { interviewerId: who.id }, select: { interviewId: true } })]);
  const assigned = new Set(mine.map((m) => m.interviewId));
  const slots = view.candidates.flatMap((c) => c.interviews.filter((i) => assigned.has(i.id)).map((i) => {
    const own = i.feedback.find((f) => f.mine);
    return {
      id: i.id,
      round: view.stages.find((s) => s.id === i.stageId)?.name ?? '',
      scheduledAt: i.scheduledAt, durationMinutes: i.durationMinutes, mode: i.mode, location: i.location, meetingUrl: i.meetingUrl, status: i.status,
      // Only what the college releases for this drive, and no contact details or other people's ratings.
      candidate: { name: c.fullName, academics: c.academics, skills: c.skills, projects: c.projects, experiences: c.experiences },
      myFeedback: own ? { rating: own.rating, recommendation: own.recommendation, comments: own.comments } : null,
    };
  })).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  return { name: who.name, company: rc.companyName, college: rc.organizationName, drive: who.drive.title, expiresAt: who.expiresAt, slots };
}

async function ownSlot(token: unknown, interviewId: string) {
  const who = await byToken(token);
  const slot = await prisma.interview.findFirst({
    where: { id: interviewId, status: { not: 'CANCELLED' }, companyAssignments: { some: { interviewerId: who.id } }, application: { releasedToRecruiterAt: { not: null }, status: { not: 'WITHDRAWN' } } },
  });
  if (!slot) throw notFound('Interview');
  return { who, slot };
}

export async function interviewerFeedback(token: unknown, interviewId: string, input: z.infer<typeof feedbackBody>) {
  const { who } = await ownSlot(token, interviewId);
  await addFeedback({ organizationId: who.organizationId } as OrgContext, who.driveId, interviewId, input, { kind: 'RECRUITER', userId: `interviewer:${who.id}`, name: who.name });
  return { saved: true };
}

export async function interviewerAttendance(token: unknown, interviewId: string, status: 'COMPLETED' | 'NO_SHOW', req: Request) {
  const { who, slot } = await ownSlot(token, interviewId);
  if (slot.scheduledAt.getTime() - 15 * 60_000 > Date.now()) throw conflict('This interview has not started yet');
  await prisma.interview.update({ where: { id: slot.id }, data: { status } });
  await audit({ action: 'company_drive.interview_marked', entityType: 'Interview', entityId: slot.id, organizationId: who.organizationId, metadata: { interviewerId: who.id, status }, req });
  return { status };
}
