/**
 * One definition of the placement figures, used by the placements overview, analytics, season close and reports.
 *
 *  - The students counted and the offers counted always come from the same group. With a season or batch chosen the group
 *    includes graduates; without one it is only current students.
 *  - Placed = accepted or joined a job. A sent offer or an internship is shown separately and never raises the rate.
 *  - Rate = placed / students looking for a job (those who chose higher studies, own business and so on are left out,
 *    unless they took a job anyway).
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { LIVE_OFFER_STATUSES, PLACED_STATUSES } from './facts.js';

export interface Cohort { batchId?: string; years?: number[] }

export function cohortWhere(c: Cohort): Prisma.OrganizationMembershipWhereInput {
  const base: Prisma.OrganizationMembershipWhereInput = { userType: 'STUDENT_ALUMNI', status: 'ACTIVE', deletedAt: null };
  if (!c.batchId && !c.years) return { ...base, roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } };
  // "Was ever a student here" keeps this year's graduates and leaves out older alumni who only joined the network.
  return { ...base, roles: { some: { role: { key: 'STUDENT' } } }, ...(c.batchId ? { batchId: c.batchId } : {}), ...(c.years ? { batch: { graduationYear: { in: c.years } } } : {}) };
}

export const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
export const pct = (a: number, b: number) => (b ? round((a / b) * 100) : null);
export const median = (sorted: number[]) => (sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2) : null);

export async function placementFigures(organizationId: string, members: Prisma.OrganizationMembershipWhereInput) {
  const where: Prisma.OrganizationMembershipWhereInput = { AND: [{ organizationId }, members] };
  const [groups, offers, optedOut, departments, batches] = await Promise.all([
    prisma.organizationMembership.groupBy({ by: ['departmentId', 'batchId'], where, _count: { _all: true } }),
    prisma.offer.findMany({
      where: { organizationId, status: { in: LIVE_OFFER_STATUSES }, membership: where },
      select: { membershipId: true, kind: true, ctcLpa: true, stipendMonthly: true, status: true, isOffCampus: true, company: { select: { id: true, name: true } }, membership: { select: { departmentId: true, batchId: true } } },
    }),
    prisma.studentProfile.findMany({ where: { careerPath: { not: 'SEEKING' }, membership: where }, select: { careerPath: true, membershipId: true, membership: { select: { departmentId: true, batchId: true } } } }),
    prisma.department.findMany({ where: { organizationId }, select: { id: true, code: true } }),
    prisma.batch.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);
  const deptCode = new Map(departments.map((d) => [d.id, d.code]));
  const batchName = new Map(batches.map((b) => [b.id, b.name]));
  type Keyed = { departmentId: string | null; batchId: string | null };
  const byDept = (k: Keyed) => (k.departmentId && deptCode.get(k.departmentId)) || 'No department';
  const byBatch = (k: Keyed) => (k.batchId && batchName.get(k.batchId)) || 'No batch';

  const jobs = offers.filter((o) => o.kind === 'JOB');
  const interns = offers.filter((o) => o.kind !== 'JOB');
  const taken = jobs.filter((o) => PLACED_STATUSES.includes(o.status));
  const ids = (list: { membershipId: string }[]) => new Set(list.map((o) => o.membershipId));
  const placed = ids(taken);
  const students = groups.reduce((n, g) => n + g._count._all, 0);
  const away = optedOut.filter((p) => !placed.has(p.membershipId));

  // Pay is what students actually took, one figure each.
  const best = new Map<string, number>();
  for (const o of taken) if (o.ctcLpa != null) best.set(o.membershipId, Math.max(best.get(o.membershipId) ?? 0, o.ctcLpa));
  const pay = [...best.values()].sort((a, b) => a - b);
  const perStudent = new Map<string, number>();
  for (const o of jobs) perStudent.set(o.membershipId, (perStudent.get(o.membershipId) ?? 0) + 1);

  const split = (keyOf: (k: Keyed) => string) => {
    const m = new Map<string, { students: number; away: number; offers: number; offered: Set<string>; placed: Set<string>; interns: Set<string> }>();
    const get = (k: string) => { let e = m.get(k); if (!e) { e = { students: 0, away: 0, offers: 0, offered: new Set(), placed: new Set(), interns: new Set() }; m.set(k, e); } return e; };
    for (const g of groups) get(keyOf(g)).students += g._count._all;
    for (const p of away) get(keyOf(p.membership)).away++;
    for (const o of jobs) { const e = get(keyOf(o.membership)); e.offers++; e.offered.add(o.membershipId); if (PLACED_STATUSES.includes(o.status)) e.placed.add(o.membershipId); }
    for (const o of interns) get(keyOf(o.membership)).interns.add(o.membershipId);
    return [...m.entries()].map(([name, e]) => ({ name, students: e.students, looking: e.students - e.away, offered: e.offered.size, placed: e.placed.size, offers: e.offers, internships: e.interns.size, rate: pct(e.placed.size, e.students - e.away) })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const companies = new Map<string, { name: string; offers: number; placed: Set<string> }>();
  for (const o of jobs) { const e = companies.get(o.company.id) ?? { name: o.company.name, offers: 0, placed: new Set<string>() }; e.offers++; if (PLACED_STATUSES.includes(o.status)) e.placed.add(o.membershipId); companies.set(o.company.id, e); }
  const paths: Record<string, number> = {};
  for (const p of away) paths[p.careerPath] = (paths[p.careerPath] ?? 0) + 1;
  const bands = [['Below 4 LPA', 0, 4], ['4 to 8 LPA', 4, 8], ['8 to 12 LPA', 8, 12], ['12 to 20 LPA', 12, 20], ['20 LPA and above', 20, Infinity]] as const;

  return {
    students,
    looking: students - away.length,
    otherPlans: paths,
    totalOffers: jobs.length,
    offeredStudents: ids(jobs).size,
    waitingForAnswer: jobs.filter((o) => o.status === 'EXTENDED').length,
    uniquePlaced: placed.size,
    joined: ids(jobs.filter((o) => o.status === 'JOINED')).size,
    accepted: taken.length,
    placementRate: pct(placed.size, students - away.length),
    multipleOfferStudents: [...perStudent.values()].filter((n) => n > 1).length,
    offCampus: jobs.filter((o) => o.isOffCampus).length,
    internshipOffers: interns.length,
    internshipStudents: ids(interns).size,
    highestCtcLpa: pay.length ? pay[pay.length - 1]! : null,
    averageCtcLpa: pay.length ? round(pay.reduce((a, b) => a + b, 0) / pay.length, 2) : null,
    medianCtcLpa: median(pay),
    ctcBands: bands.map(([label, lo, hi]) => ({ label, offers: pay.filter((c) => c >= lo && c < hi).length })),
    byDepartment: split(byDept),
    byBatch: split(byBatch),
    topRecruiters: [...companies.values()].map((r) => ({ name: r.name, offers: r.offers, students: r.placed.size })).sort((a, b) => b.offers - a.offers || a.name.localeCompare(b.name)),
  };
}
export type PlacementFigures = Awaited<ReturnType<typeof placementFigures>>;
