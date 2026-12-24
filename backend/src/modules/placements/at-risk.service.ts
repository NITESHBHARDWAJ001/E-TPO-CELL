/**
 * Students who may need a hand, found with plain rules that are shown next to each name. It is a list for a conversation,
 * not a score: nothing here affects eligibility, and students are never ranked for companies by it.
 */
import { z } from 'zod';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { studentsInScope } from '../students/records.service.js';
import { PLACED_STATUSES, isBlocked } from './facts.js';
import { currentSeason } from './seasons.service.js';

export const SIGNALS = { NEVER_APPLIED: 'Has not applied to any drive', EARLY_EXITS: 'Out in round one three times or more', MISSED: 'Missed two rounds or more', PROFILE: 'Profile not ready (no résumé, or under half complete)', AWAY: 'Not seen here for 30 days', PAUSED: 'Applications paused by the office' } as const;
export type Signal = keyof typeof SIGNALS;
export const atRiskQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25), signal: z.enum(Object.keys(SIGNALS) as [Signal, ...Signal[]]).optional(), departmentId: z.string().max(40).optional(), batchId: z.string().max(40).optional() });
export const nudgeBody = z.object({ membershipIds: z.array(z.string().min(10).max(40)).min(1).max(500), message: z.string().trim().min(10).max(500) });

export async function findAtRisk(ctx: OrgContext, q: { signal?: Signal; departmentId?: string; batchId?: string }) {
  const scope = membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) throw forbidden();
  const season = await currentSeason(ctx.organizationId);
  const where: Prisma.OrganizationMembershipWhereInput = {
    AND: [scope, { userType: 'STUDENT_ALUMNI', status: 'ACTIVE', roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } }, ...(season ? [{ batch: { graduationYear: { in: season.graduationYears } } }] : []), ...(q.departmentId ? [{ departmentId: q.departmentId }] : []), ...(q.batchId ? [{ batchId: q.batchId }] : []),
      { offers: { none: { kind: 'JOB', status: { in: PLACED_STATUSES } } } }, { OR: [{ studentProfile: null }, { studentProfile: { careerPath: 'SEEKING' } }] }],
  };
  const monthStart = new Date(Date.now() - 30 * 86_400_000);
  const [members, applied, early, absent, drivesRun, active] = await Promise.all([
    prisma.organizationMembership.findMany({ where, select: { id: true, userId: true, studentId: true, department: { select: { code: true } }, batch: { select: { name: true } }, user: { select: { fullName: true, lastLoginAt: true } }, studentProfile: { select: { completeness: true, cgpa: true, cgpaScale: true, placementBlockedAt: true, placementBlockedUntil: true, _count: { select: { resumes: true } } } }, mentors: { where: { endedAt: null }, select: { mentor: { select: { user: { select: { fullName: true } } } } }, take: 1 } } }),
    prisma.driveApplication.groupBy({ by: ['membershipId'], where: { organizationId: ctx.organizationId, membership: where }, _count: { _all: true } }),
    prisma.driveApplication.groupBy({ by: ['membershipId'], where: { organizationId: ctx.organizationId, status: 'REJECTED', currentStage: { position: 0 }, membership: where }, _count: { _all: true } }),
    prisma.stageResult.findMany({ where: { outcome: 'ABSENT', application: { organizationId: ctx.organizationId, membership: where } }, select: { application: { select: { membershipId: true } } } }),
    prisma.placementDrive.count({ where: { organizationId: ctx.organizationId, deletedAt: null, publishedAt: { gte: new Date(Date.now() - 120 * 86_400_000) } } }),
    // Staying signed in renews the session, so this catches people who never have to type a password.
    prisma.session.findMany({ where: { createdAt: { gte: monthStart }, user: { memberships: { some: where } } }, distinct: ['userId'], select: { userId: true } }),
  ]);
  const appN = new Map(applied.map((a) => [a.membershipId, a._count._all]));
  const earlyN = new Map(early.map((a) => [a.membershipId, a._count._all]));
  const absentN = new Map<string, number>();
  for (const a of absent) absentN.set(a.application.membershipId, (absentN.get(a.application.membershipId) ?? 0) + 1);
  const here = new Set(active.map((s) => s.userId));
  const rows = members.map((m) => {
    const p = m.studentProfile;
    const signals: Signal[] = [];
    if (drivesRun > 0 && !appN.get(m.id)) signals.push('NEVER_APPLIED');
    if ((earlyN.get(m.id) ?? 0) >= 3) signals.push('EARLY_EXITS');
    if ((absentN.get(m.id) ?? 0) >= 2) signals.push('MISSED');
    if (!p || p._count.resumes === 0 || p.completeness < 50) signals.push('PROFILE');
    if (!here.has(m.userId)) signals.push('AWAY');
    if (p && isBlocked(p)) signals.push('PAUSED');
    return { membershipId: m.id, fullName: m.user.fullName, studentId: m.studentId, department: m.department?.code ?? null, batch: m.batch?.name ?? null, cgpa: p?.cgpa ?? null, cgpaScale: p?.cgpaScale ?? null, applications: appN.get(m.id) ?? 0, roundOneExits: earlyN.get(m.id) ?? 0, missedRounds: absentN.get(m.id) ?? 0, lastSeen: m.user.lastLoginAt, mentor: m.mentors[0]?.mentor.user.fullName ?? null, signals };
  }).filter((r) => r.signals.length);
  const counts = Object.fromEntries((Object.keys(SIGNALS) as Signal[]).map((s) => [s, rows.filter((r) => r.signals.includes(s)).length]));
  const list = (q.signal ? rows.filter((r) => r.signals.includes(q.signal!)) : rows).sort((a, b) => b.signals.length - a.signals.length || a.fullName.localeCompare(b.fullName));
  return { season: season?.name ?? null, notPlaced: members.length, counts, list };
}

export async function atRisk(ctx: OrgContext, q: z.infer<typeof atRiskQuery>) {
  const { list, ...rest } = await findAtRisk(ctx, q);
  return { ...rest, ...paged(list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), list.length, q), labels: SIGNALS };
}

export async function nudge(ctx: OrgContext, input: z.infer<typeof nudgeBody>, req: Request) {
  const people = await studentsInScope(ctx, 'announcement.create', input.membershipIds);
  await notify({ userIds: people.map((p) => p.userId), organizationId: ctx.organizationId, type: 'placement.nudge', title: 'A note from the placement office', body: input.message, link: `/app/org/${ctx.organizationId}/plan` });
  await audit({ action: 'student.nudged', entityType: 'OrganizationMembership', organizationId: ctx.organizationId, metadata: { count: people.length }, req });
  return { sent: people.length };
}
