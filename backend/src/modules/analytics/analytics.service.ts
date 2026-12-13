/**
 * Analytics: aggregates only, never student-level rows. Visibility follows the caller's scope:
 * organisation-wide analytics sees everyone; department analytics sees only students in the caller's departments/batches.
 * "Placed" counts distinct students with a live offer; total offers are reported separately.
 */
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { LIVE_OFFER_STATUSES } from '../placements/facts.js';

export const filterQuery = z.object({
  batchId: z.string().max(40).optional(),
  departmentId: z.string().max(40).optional(),
});
export type Filters = z.infer<typeof filterQuery>;

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const pct = (a: number, b: number) => (b ? round((a / b) * 100) : null);

function scope(ctx: OrgContext) {
  const org = membershipScopeWhere(ctx, 'analytics.view.organization');
  if (org) return { where: org, level: 'ORGANIZATION' as const };
  const dept = membershipScopeWhere(ctx, 'analytics.view.department');
  if (dept) return { where: dept, level: 'DEPARTMENT' as const };
  throw forbidden();
}

const ACTIVE_STUDENT: Prisma.OrganizationMembershipWhereInput = { userType: 'STUDENT_ALUMNI', status: 'ACTIVE', roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } };

export async function report(ctx: OrgContext, f: Filters) {
  const sc = scope(ctx);
  const extra: Prisma.OrganizationMembershipWhereInput[] = [];
  if (f.batchId) extra.push({ batchId: f.batchId });
  if (f.departmentId) extra.push({ departmentId: f.departmentId });
  const studentWhere: Prisma.OrganizationMembershipWhereInput = { AND: [sc.where, ACTIVE_STUDENT, ...extra] };
  const inScope: Prisma.OrganizationMembershipWhereInput = { AND: [sc.where, ...extra] };
  const orgId = ctx.organizationId;

  const [students, offers, apps, profiles, assignees, attempts, enrolments, interviews] = await Promise.all([
    prisma.organizationMembership.findMany({ where: studentWhere, select: { id: true, departmentId: true, batchId: true, department: { select: { code: true } }, batch: { select: { name: true } } } }),
    prisma.offer.findMany({ where: { organizationId: orgId, status: { in: LIVE_OFFER_STATUSES }, membership: inScope }, select: { membershipId: true, ctcLpa: true, status: true, isOffCampus: true, company: { select: { id: true, name: true } }, membership: { select: { departmentId: true, department: { select: { code: true } }, batch: { select: { name: true } } } } } }),
    prisma.driveApplication.findMany({ where: { drive: { organizationId: orgId }, membership: inScope }, select: { status: true, membershipId: true } }),
    prisma.studentProfile.findMany({ where: { organizationId: orgId, deletedAt: null, membership: studentWhere }, select: { completeness: true, verificationStatus: true, skills: { select: { name: true } } } }),
    prisma.taskAssignee.findMany({ where: { task: { organizationId: orgId }, membership: studentWhere }, select: { status: true } }),
    prisma.assessmentAttempt.findMany({ where: { organizationId: orgId, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] }, membership: studentWhere }, select: { percent: true, passed: true, membershipId: true } }),
    prisma.pathEnrollment.findMany({ where: { path: { organizationId: orgId }, membership: studentWhere }, select: { membershipId: true } }),
    prisma.interviewSession.findMany({ where: { organizationId: orgId, status: 'COMPLETED', membership: studentWhere }, select: { overallScore: true } }),
  ]);

  // ── Placement
  const placedIds = new Set(offers.map((o) => o.membershipId));
  const ctcs = offers.map((o) => o.ctcLpa).filter((v): v is number => v != null).sort((a, b) => a - b);
  const median = ctcs.length ? (ctcs.length % 2 ? ctcs[(ctcs.length - 1) / 2]! : (ctcs[ctcs.length / 2 - 1]! + ctcs[ctcs.length / 2]!) / 2) : null;
  const group = <K extends string>(keyOf: (s: (typeof students)[number]) => K, offerKey: (o: (typeof offers)[number]) => K) => {
    const m = new Map<K, { students: number; placed: Set<string>; offers: number }>();
    const get = (k: K) => { let e = m.get(k); if (!e) { e = { students: 0, placed: new Set(), offers: 0 }; m.set(k, e); } return e; };
    for (const s of students) get(keyOf(s)).students++;
    for (const o of offers) { const e = get(offerKey(o)); e.offers++; e.placed.add(o.membershipId); }
    return [...m.entries()].map(([name, e]) => ({ name, students: e.students, placed: e.placed.size, offers: e.offers, rate: pct(e.placed.size, e.students) })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const byDepartment = group((s) => s.department?.code ?? 'No department', (o) => o.membership.department?.code ?? 'No department');
  const byBatch = group((s) => s.batch?.name ?? 'No batch', (o) => o.membership.batch?.name ?? 'No batch');
  const recruiters = new Map<string, { name: string; offers: number; placed: Set<string> }>();
  for (const o of offers) { const e = recruiters.get(o.company.id) ?? { name: o.company.name, offers: 0, placed: new Set() }; e.offers++; e.placed.add(o.membershipId); recruiters.set(o.company.id, e); }
  const bands = [['Below 4 LPA', 0, 4], ['4 to 8 LPA', 4, 8], ['8 to 12 LPA', 8, 12], ['12 to 20 LPA', 12, 20], ['20 LPA and above', 20, Infinity]] as const;

  // ── Funnel
  const statusCount = (s: string) => apps.filter((a) => a.status === s).length;
  const funnel = ['APPLIED', 'IN_PROCESS', 'SELECTED', 'REJECTED', 'WITHDRAWN'].map((status) => ({ status, count: statusCount(status) }));

  // ── Readiness
  const skills = new Map<string, number>();
  for (const p of profiles) for (const n of new Set(p.skills.map((s) => s.name.trim().toLowerCase()))) skills.set(n, (skills.get(n) ?? 0) + 1);
  const buckets = [['Under 40%', 0, 40], ['40 to 69%', 40, 70], ['70% and above', 70, 101]] as const;
  const verification = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'CHANGES_REQUESTED'].map((status) => ({ status, count: profiles.filter((p) => p.verificationStatus === status).length }));

  // ── Engagement
  const done = assignees.filter((a) => a.status === 'COMPLETED').length;
  const scored = attempts.map((a) => a.percent).filter((v): v is number => v != null);
  const gradedAttempts = attempts.filter((a) => a.passed != null);
  const iv = interviews.map((i) => i.overallScore).filter((v): v is number => v != null);

  const out: Record<string, unknown> = {
    level: sc.level,
    generatedAt: new Date().toISOString(),
    filters: f,
    placement: {
      students: students.length, uniquePlaced: placedIds.size, totalOffers: offers.length, placementRate: pct(placedIds.size, students.length),
      multipleOfferStudents: [...placedIds].filter((m) => offers.filter((o) => o.membershipId === m).length > 1).length,
      offCampusOffers: offers.filter((o) => o.isOffCampus).length,
      highestCtcLpa: ctcs.length ? ctcs[ctcs.length - 1] : null, averageCtcLpa: ctcs.length ? round(ctcs.reduce((a, b) => a + b, 0) / ctcs.length, 2) : null, medianCtcLpa: median,
      byDepartment, byBatch,
      topRecruiters: [...recruiters.values()].map((r) => ({ name: r.name, offers: r.offers, students: r.placed.size })).sort((a, b) => b.offers - a.offers || a.name.localeCompare(b.name)).slice(0, 10),
      ctcBands: bands.map(([label, lo, hi]) => ({ label, offers: ctcs.filter((c) => c >= lo && c < hi).length })),
    },
    funnel: { applications: apps.length, studentsApplied: new Set(apps.map((a) => a.membershipId)).size, byStatus: funnel },
    readiness: {
      profiles: profiles.length,
      averageCompleteness: profiles.length ? round(profiles.reduce((t, p) => t + p.completeness, 0) / profiles.length) : null,
      completeness: buckets.map(([label, lo, hi]) => ({ label, students: profiles.filter((p) => p.completeness >= lo && p.completeness < hi).length })),
      verification,
      topSkills: [...skills.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([name, students]) => ({ name, students })),
    },
    engagement: {
      tasks: { assigned: assignees.length, completed: done, completionRate: pct(done, assignees.length) },
      assessments: { attempts: attempts.length, studentsAttempted: new Set(attempts.map((a) => a.membershipId)).size, averagePercent: scored.length ? round(scored.reduce((a, b) => a + b, 0) / scored.length) : null, passRate: pct(gradedAttempts.filter((a) => a.passed).length, gradedAttempts.length) },
      programmes: { enrolments: enrolments.length, studentsEnrolled: new Set(enrolments.map((e) => e.membershipId)).size },
      mockInterviews: { completed: interviews.length, averageScore: iv.length ? round(iv.reduce((a, b) => a + b, 0) / iv.length) : null },
    },
  };

  // Employer pipeline data is organisation-wide, so only organisation-level analytics may see it.
  if (sc.level === 'ORGANIZATION') {
    const [stages, companies, driveStatus, outreach] = await Promise.all([
      prisma.crmStage.findMany({ where: { organizationId: orgId }, orderBy: { position: 'asc' }, select: { id: true, name: true } }),
      prisma.company.groupBy({ by: ['stageId'], where: { organizationId: orgId, deletedAt: null }, _count: true }),
      prisma.placementDrive.groupBy({ by: ['status'], where: { organizationId: orgId, deletedAt: null }, _count: true }),
      prisma.outreachMessage.count({ where: { organizationId: orgId, status: 'SENT', createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
    ]);
    const cm = new Map(companies.map((c) => [c.stageId, c._count]));
    out.employers = {
      companiesByStage: stages.map((s) => ({ stage: s.name, companies: cm.get(s.id) ?? 0 })),
      totalCompanies: companies.reduce((t, c) => t + c._count, 0),
      drivesByStatus: driveStatus.map((d) => ({ status: d.status, drives: d._count })),
      outreachSentLast30Days: outreach,
    };
  }
  return out;
}

export type Report = Awaited<ReturnType<typeof report>>;
