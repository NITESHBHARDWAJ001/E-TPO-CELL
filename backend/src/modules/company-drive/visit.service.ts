/**
 * Company drive add-on, phase 8: campus visits.
 *
 * A company asks for up to three times; the placement office confirms one, suggests another or
 * declines. Both see a calendar. A company never learns who else is visiting, only that a time is taken.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import type { RecruiterContext } from '../recruiters/recruiters.service.js';
import { assertStaff } from '../placements/drives.service.js';
import { companyDrive, isEnabled, officeUserIds } from './company-drive.service.js';

export const VISIT_PURPOSES = ['PRESENTATION', 'TEST', 'INTERVIEWS', 'OTHER'] as const;
/** Requests still waiting for an answer, per company and college. */
const MAX_OPEN = 5;
const YEAR_MS = 366 * 86_400_000;
const OPEN = ['REQUESTED', 'PROPOSED'];

const future = z.coerce.date().refine((d) => d.getTime() > Date.now() && d.getTime() < Date.now() + YEAR_MS, 'Choose a time within the next year');

export const visitBody = z.object({
  purpose: z.enum(VISIT_PURPOSES),
  driveId: z.string().min(10).max(40).nullable().optional(),
  preferred: z.array(future).min(1).max(3),
  durationMinutes: z.number().int().min(30).max(720),
  visitors: z.number().int().min(1).max(100),
  needs: z.string().trim().max(1000).nullable().optional(),
});
export const cancelBody = z.object({ note: z.string().trim().max(500).optional() });
export const visitDecisionBody = z.object({
  action: z.enum(['confirm', 'suggest', 'decline', 'cancel']),
  startsAt: future.optional(),
  venue: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});

type Visit = Prisma.CompanyVisitGetPayload<{ include: { drive: { select: { title: true } } } }>;
const dto = (v: Visit) => ({
  id: v.id, purpose: v.purpose, driveTitle: v.drive?.title ?? null, preferred: v.preferred as unknown as string[], durationMinutes: v.durationMinutes,
  visitors: v.visitors, needs: v.needs, status: v.status, startsAt: v.startsAt, venue: v.venue, note: v.note, createdAt: v.createdAt,
});
const include = { drive: { select: { title: true } } } as const;

interface CalendarItem { at: Date; kind: 'VISIT' | 'DRIVE' | 'ROUND' | 'BUSY'; label: string }
const span = () => ({ gte: new Date(Date.now() - 62 * 86_400_000), lte: new Date(Date.now() + YEAR_MS) });
const byTime = (a: CalendarItem, b: CalendarItem) => a.at.getTime() - b.at.getTime();

/** Drive days and dated rounds of the drives matched by `where`. */
async function driveItems(where: Prisma.PlacementDriveWhereInput): Promise<CalendarItem[]> {
  const drives = await prisma.placementDrive.findMany({
    where: { ...where, deletedAt: null, status: { not: 'CANCELLED' } },
    select: { title: true, driveDate: true, company: { select: { name: true } }, stages: { where: { scheduledAt: span() }, select: { name: true, scheduledAt: true } } },
  });
  const range = span();
  return drives.flatMap((d) => [
    ...(d.driveDate && d.driveDate >= range.gte && d.driveDate <= range.lte ? [{ at: d.driveDate, kind: 'DRIVE' as const, label: `${d.company.name}: ${d.title}` }] : []),
    ...d.stages.map((s) => ({ at: s.scheduledAt!, kind: 'ROUND' as const, label: `${d.company.name}: ${s.name}` })),
  ]);
}

/** Two confirmed visits can't share a venue at the same time. */
async function confirmAt(visit: { id: string; organizationId: string; durationMinutes: number }, from: string[], data: { startsAt: Date; venue: string; note?: string | null; decidedById?: string }) {
  const end = data.startsAt.getTime() + visit.durationMinutes * 60_000;
  try {
    await prisma.$transaction(async (tx) => {
      const near = await tx.companyVisit.findMany({
        where: { organizationId: visit.organizationId, status: 'CONFIRMED', id: { not: visit.id }, venue: { equals: data.venue, mode: 'insensitive' }, startsAt: { gt: new Date(data.startsAt.getTime() - 86_400_000), lt: new Date(end) } },
        select: { startsAt: true, durationMinutes: true },
      });
      if (near.some((v) => v.startsAt!.getTime() + v.durationMinutes * 60_000 > data.startsAt.getTime())) throw conflict(`${data.venue} is already booked for that time`);
      const moved = await tx.companyVisit.updateMany({ where: { id: visit.id, status: { in: from } }, data: { ...data, status: 'CONFIRMED' } });
      if (!moved.count) throw conflict('This visit has already changed. Refresh and try again.');
    }, { isolationLevel: 'Serializable' });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2034') throw conflict('Another booking was being made at the same time. Try again.');
    throw e;
  }
}

// ───────────────────────── Company ─────────────────────────

async function requireEnabled(organizationId: string) {
  if (!(await isEnabled(organizationId))) throw notFound('Company drive add-on');
}

async function ownVisit(rc: RecruiterContext, id: string) {
  await requireEnabled(rc.organizationId);
  const v = await prisma.companyVisit.findFirst({ where: { id, organizationId: rc.organizationId, companyId: rc.companyId } });
  if (!v) throw notFound('Visit');
  return v;
}

export async function companyVisits(rc: RecruiterContext) {
  await requireEnabled(rc.organizationId);
  const mine = { organizationId: rc.organizationId, companyId: rc.companyId };
  // Drafts and other people's proposals stay as hidden here as in the rest of the portal.
  const visible: Prisma.PlacementDriveWhereInput = { ...mine, OR: [{ status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } }, { proposedByRecruiterId: rc.recruiterId }] };
  const [visits, drives, others, dated] = await Promise.all([
    prisma.companyVisit.findMany({ where: mine, include, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.placementDrive.findMany({ where: { ...visible, deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true, title: true }, orderBy: { createdAt: 'desc' } }),
    prisma.companyVisit.findMany({ where: { organizationId: rc.organizationId, companyId: { not: rc.companyId }, status: 'CONFIRMED', startsAt: span() }, select: { startsAt: true } }),
    driveItems(visible),
  ]);
  const calendar: CalendarItem[] = [
    ...visits.filter((v) => v.status === 'CONFIRMED').map((v) => ({ at: v.startsAt!, kind: 'VISIT' as const, label: `Your visit${v.venue ? ` · ${v.venue}` : ''}` })),
    ...others.map((o) => ({ at: o.startsAt!, kind: 'BUSY' as const, label: 'Another visit' })),
    ...dated,
  ];
  return { organization: rc.organizationName, drives, visits: visits.map(dto), calendar: calendar.sort(byTime) };
}

export async function requestVisit(rc: RecruiterContext, input: z.infer<typeof visitBody>) {
  await requireEnabled(rc.organizationId);
  if (input.driveId) await companyDrive(rc, input.driveId);
  const open = await prisma.companyVisit.count({ where: { organizationId: rc.organizationId, companyId: rc.companyId, status: { in: OPEN } } });
  if (open >= MAX_OPEN) throw conflict(`You already have ${MAX_OPEN} visit requests waiting`);
  const v = await prisma.companyVisit.create({
    data: {
      organizationId: rc.organizationId, companyId: rc.companyId, driveId: input.driveId ?? null, requestedById: rc.userId, purpose: input.purpose,
      preferred: input.preferred.map((d) => d.toISOString()), durationMinutes: input.durationMinutes, visitors: input.visitors, needs: input.needs || null,
    },
  });
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'visit.requested', title: `${rc.companyName} asked to visit campus`, link: `/app/org/${rc.organizationId}/campus-visits` });
  await audit({ action: 'company_drive.visit_requested', entityType: 'CompanyVisit', entityId: v.id, organizationId: rc.organizationId, actorUserId: rc.userId });
  return { id: v.id };
}

export async function acceptSuggestion(rc: RecruiterContext, id: string) {
  const v = await ownVisit(rc, id);
  if (v.status !== 'PROPOSED' || !v.startsAt || !v.venue) throw conflict('There is no suggested time to accept');
  if (v.startsAt.getTime() <= Date.now()) throw conflict('The suggested time has passed');
  await confirmAt(v, ['PROPOSED'], { startsAt: v.startsAt, venue: v.venue });
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'visit.accepted', title: `${rc.companyName} accepted the visit time`, link: `/app/org/${rc.organizationId}/campus-visits` });
  await audit({ action: 'company_drive.visit_accepted', entityType: 'CompanyVisit', entityId: v.id, organizationId: rc.organizationId, actorUserId: rc.userId });
  return { ok: true };
}

export async function cancelByCompany(rc: RecruiterContext, id: string, input: z.infer<typeof cancelBody>) {
  const v = await ownVisit(rc, id);
  if (v.status === 'CONFIRMED' && !input.note) throw badRequest('Say why the confirmed visit is cancelled');
  const moved = await prisma.companyVisit.updateMany({ where: { id: v.id, status: { in: [...OPEN, 'CONFIRMED'] } }, data: { status: 'CANCELLED', note: input.note ?? null } });
  if (!moved.count) throw conflict('This visit is already closed');
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'visit.cancelled', title: `${rc.companyName} cancelled a campus visit`, body: input.note, link: `/app/org/${rc.organizationId}/campus-visits` });
  await audit({ action: 'company_drive.visit_cancelled', entityType: 'CompanyVisit', entityId: v.id, organizationId: rc.organizationId, actorUserId: rc.userId });
  return { ok: true };
}

// ───────────────────────── Placement office ─────────────────────────

/** A visit concerns the whole college, so it needs drive management that isn't limited to a department. */
async function assertOffice(ctx: OrgContext) {
  assertStaff(ctx);
  await requireEnabled(ctx.organizationId);
  if (!ctx.permissions.get('placement.drive.manage')?.organization) throw forbidden('Campus visits are managed by the central placement office');
}

export async function officeVisits(ctx: OrgContext) {
  await assertOffice(ctx);
  const [visits, dated] = await Promise.all([
    prisma.companyVisit.findMany({ where: { organizationId: ctx.organizationId }, include: { ...include, company: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
    driveItems({ organizationId: ctx.organizationId }),
  ]);
  const calendar: CalendarItem[] = [
    ...visits.filter((v) => v.status === 'CONFIRMED').map((v) => ({ at: v.startsAt!, kind: 'VISIT' as const, label: `${v.company.name} visit${v.venue ? ` · ${v.venue}` : ''}` })),
    ...dated,
  ];
  return { visits: visits.map((v) => ({ ...dto(v), companyName: v.company.name })), calendar: calendar.sort(byTime) };
}

export async function decideVisit(ctx: OrgContext, id: string, input: z.infer<typeof visitDecisionBody>) {
  await assertOffice(ctx);
  const v = await prisma.companyVisit.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { company: { select: { id: true } } } });
  if (!v) throw notFound('Visit');
  const change = async (from: string[], data: Prisma.CompanyVisitUpdateManyMutationInput) => {
    const moved = await prisma.companyVisit.updateMany({ where: { id: v.id, status: { in: from } }, data: { ...data, decidedById: ctx.userId } });
    if (!moved.count) throw conflict('This visit can’t be changed that way now');
  };
  if (input.action === 'confirm' || input.action === 'suggest') {
    if (!input.startsAt || !input.venue) throw badRequest('Choose a time and a venue');
    const asked = (v.preferred as unknown as string[]).includes(input.startsAt.toISOString());
    if (input.action === 'confirm') {
      if (!asked) throw badRequest('Confirm one of the requested times, or suggest a different one');
      await confirmAt(v, ['REQUESTED'], { startsAt: input.startsAt, venue: input.venue, note: input.note ?? null, decidedById: ctx.userId });
    } else {
      await change(['REQUESTED'], { status: 'PROPOSED', startsAt: input.startsAt, venue: input.venue, note: input.note ?? null });
    }
  } else {
    if (!input.note) throw badRequest('Give the company a reason');
    await change(input.action === 'decline' ? OPEN : ['CONFIRMED'], { status: input.action === 'decline' ? 'DECLINED' : 'CANCELLED', note: input.note });
  }
  const title = { confirm: 'Your campus visit is confirmed', suggest: 'The placement office suggested another time for your visit', decline: 'Your visit request was declined', cancel: 'Your campus visit was cancelled' }[input.action];
  const recruiters = await prisma.recruiter.findMany({ where: { organizationId: ctx.organizationId, companyId: v.companyId, status: 'ACTIVE' }, select: { id: true, userId: true } });
  for (const r of recruiters) await notify({ userIds: [r.userId], organizationId: ctx.organizationId, type: `visit.${input.action}`, title, body: input.note, link: `/app/recruiter/${r.id}/visits` });
  await audit({ action: `company_drive.visit_${input.action}`, entityType: 'CompanyVisit', entityId: v.id, organizationId: ctx.organizationId });
  return { ok: true };
}
