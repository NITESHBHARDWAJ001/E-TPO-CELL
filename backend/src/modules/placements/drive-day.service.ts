/**
 * The day of the drive: who has arrived, who is next, who is in which room. Arrival comes from the existing attendance
 * (QR or by hand); this adds the queue on top of it. Students see their own place in it.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { ACTIVE_APPLICATION, assertStaff, loadDrive } from './drives.service.js';

export const moveBody = z.object({ applicationId: z.string().min(10).max(40), action: z.enum(['ARRIVE', 'CALL', 'START', 'DONE', 'BACK', 'LEFT']), room: z.string().trim().min(1).max(60).nullable().optional() });

async function loadStage(ctx: OrgContext, driveId: string, stageId: string) {
  const d = await loadDrive(ctx, driveId);
  const stage = await prisma.recruitmentStage.findFirst({ where: { id: stageId, driveId } });
  if (!stage) throw notFound('Round');
  return { d, stage };
}

function scoped(ctx: OrgContext): Prisma.DriveApplicationWhereInput {
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  return { membership: scope };
}

/** Anyone marked present gets a place in the queue, in the order they arrived. */
async function syncArrivals(stageId: string) {
  const missing = await prisma.attendanceRecord.findMany({ where: { stageId, application: { currentStageId: stageId, status: { in: ACTIVE_APPLICATION }, driveDay: { none: { stageId } } } }, select: { applicationId: true, createdAt: true } });
  if (missing.length) await prisma.driveDayEntry.createMany({ data: missing.map((m) => ({ stageId, applicationId: m.applicationId, arrivedAt: m.createdAt })), skipDuplicates: true });
}

export async function board(ctx: OrgContext, driveId: string, stageId: string) {
  assertStaff(ctx);
  const { d, stage } = await loadStage(ctx, driveId, stageId);
  await syncArrivals(stageId);
  const apps = await prisma.driveApplication.findMany({
    where: { AND: [{ driveId, currentStageId: stageId, status: { in: ACTIVE_APPLICATION } }, scoped(ctx)] },
    select: {
      id: true,
      membership: { select: { studentId: true, user: { select: { fullName: true, phone: true } }, department: { select: { code: true } }, studentProfile: { select: { phone: true } } } },
      driveDay: { where: { stageId } },
      interviews: { where: { stageId, status: 'SCHEDULED' }, select: { scheduledAt: true, location: true, panel: { select: { name: true } } }, take: 1 },
    },
    take: 3000,
  });
  const people = apps.map((a) => {
    const e = a.driveDay[0];
    const i = a.interviews[0];
    return {
      applicationId: a.id, fullName: a.membership.user.fullName, studentId: a.membership.studentId, department: a.membership.department?.code ?? null, phone: a.membership.studentProfile?.phone ?? a.membership.user.phone ?? null,
      state: e?.state ?? 'NOT_ARRIVED', room: e?.room ?? null, arrivedAt: e?.arrivedAt ?? null, calledAt: e?.calledAt ?? null, startedAt: e?.startedAt ?? null, doneAt: e?.doneAt ?? null,
      slot: i ? { at: i.scheduledAt, place: i.panel?.name ?? i.location } : null,
    };
  });
  // Booked slot first, then arrival order.
  const order = (p: (typeof people)[number]) => p.slot?.at.getTime() ?? p.arrivedAt?.getTime() ?? Infinity;
  people.sort((a, b) => order(a) - order(b) || a.fullName.localeCompare(b.fullName));
  const took = people.filter((p) => p.startedAt && p.doneAt).map((p) => p.doneAt!.getTime() - p.startedAt!.getTime());
  return {
    drive: { id: d.id, title: d.title, status: d.status }, stage: { id: stage.id, name: stage.name, venue: stage.venue },
    counts: Object.fromEntries(['NOT_ARRIVED', 'WAITING', 'CALLED', 'IN_ROOM', 'DONE', 'LEFT'].map((s) => [s, people.filter((p) => p.state === s).length])),
    averageMinutes: took.length ? Math.max(1, Math.round(took.reduce((a, b) => a + b, 0) / took.length / 60_000)) : null,
    people, at: new Date(),
  };
}

const FROM: Record<string, string[]> = { CALL: ['WAITING', 'CALLED'], START: ['WAITING', 'CALLED'], DONE: ['IN_ROOM', 'CALLED'], BACK: ['CALLED', 'IN_ROOM', 'DONE', 'LEFT'], LEFT: ['WAITING', 'CALLED'] };

export async function move(ctx: OrgContext, driveId: string, stageId: string, input: z.infer<typeof moveBody>) {
  assertStaff(ctx);
  const { d, stage } = await loadStage(ctx, driveId, stageId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('This drive is no longer running');
  const app = await prisma.driveApplication.findFirst({ where: { AND: [{ id: input.applicationId, driveId, currentStageId: stageId, status: { in: ACTIVE_APPLICATION } }, scoped(ctx)] }, select: { id: true, membership: { select: { userId: true } } } });
  if (!app) throw notFound('Candidate');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    if (input.action === 'ARRIVE') {
      await tx.attendanceRecord.createMany({ data: [{ stageId, applicationId: app.id, method: 'MANUAL', markedById: ctx.userId }], skipDuplicates: true });
      await tx.driveDayEntry.createMany({ data: [{ stageId, applicationId: app.id }], skipDuplicates: true });
      return;
    }
    const room = input.room !== undefined ? { room: input.room } : {};
    const to: Prisma.DriveDayEntryUpdateManyMutationInput = {
      CALL: { state: 'CALLED', calledAt: now, ...room },
      START: { state: 'IN_ROOM', startedAt: now, ...room },
      DONE: { state: 'DONE', doneAt: now },
      LEFT: { state: 'LEFT' },
      BACK: { state: 'WAITING', room: null, calledAt: null, startedAt: null, doneAt: null },
    }[input.action];
    // Two desks pressing the button together: the second one finds the state already changed.
    const moved = await tx.driveDayEntry.updateMany({ where: { stageId, applicationId: app.id, state: { in: FROM[input.action] } }, data: to });
    if (!moved.count) throw conflict('Someone else just moved this student. The board will refresh.');
    if (input.action === 'CALL') await notify({ userIds: [app.membership.userId], organizationId: ctx.organizationId, type: 'drive.day_called', title: `It’s your turn: ${stage.name}`, body: input.room ? `Please go to ${input.room} now.` : 'Please come to the desk now.', link: `/app/org/${ctx.organizationId}/opportunities/${driveId}`, severity: 'WARNING' }, tx);
  });
}

/** The student's own place in the queue, with how many are ahead. Nobody else's name is shown. */
export async function myPlace(ctx: OrgContext, driveId: string) {
  const app = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId, membershipId: ctx.membershipId } }, select: { currentStageId: true, status: true, drive: { select: { organizationId: true } }, driveDay: true } });
  if (!app || app.drive.organizationId !== ctx.organizationId) throw notFound('Application');
  const e = app.driveDay.find((x) => x.stageId === app.currentStageId);
  if (!e || !ACTIVE_APPLICATION.includes(app.status)) return { place: null };
  const ahead = e.state === 'WAITING' ? await prisma.driveDayEntry.count({ where: { stageId: e.stageId, state: 'WAITING', arrivedAt: { lt: e.arrivedAt }, application: { currentStageId: e.stageId, status: { in: ACTIVE_APPLICATION } } } }) : 0;
  return { place: { state: e.state, room: e.room, ahead } };
}
