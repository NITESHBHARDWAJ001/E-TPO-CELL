/**
 * Analytics: aggregates only, never student-level rows. Visibility follows the caller's scope:
 * organisation-wide analytics sees everyone; department analytics sees only students in the caller's departments/batches.
 * What "placed" means is defined once, in placements/figures.ts. With a season or batch chosen, graduates of it are included.
 */
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { notFound } from '../../lib/errors.js';
import { cohortWhere, pct, placementFigures, round } from '../placements/figures.js';
import { cached } from '../../lib/ttl-cache.js';

export const filterQuery = z.object({
  batchId: z.string().max(40).optional(),
  departmentId: z.string().max(40).optional(),
  seasonId: z.string().max(40).optional(),
});
export type Filters = z.infer<typeof filterQuery>;


function scope(ctx: OrgContext) {
  const org = membershipScopeWhere(ctx, 'analytics.view.organization');
  if (org) return { where: org, level: 'ORGANIZATION' as const };
  const dept = membershipScopeWhere(ctx, 'analytics.view.department');
  if (dept) return { where: dept, level: 'DEPARTMENT' as const };
  throw forbidden();
}

/** Figures may be up to 30 seconds old; the same person asking again, or many people in the same scope, share one computation. */
export function report(ctx: OrgContext, f: Filters) {
  return cached(`analytics:${ctx.organizationId}:${ctx.userId}:${f.batchId ?? ''}:${f.departmentId ?? ''}:${f.seasonId ?? ''}`, 30_000, () => buildReport(ctx, f));
}

async function buildReport(ctx: OrgContext, f: Filters) {
  const sc = scope(ctx);
  const extra: Prisma.OrganizationMembershipWhereInput[] = [];
  const season = f.seasonId ? await prisma.placementSeason.findFirst({ where: { id: f.seasonId, organizationId: ctx.organizationId } }) : null;
  if (f.seasonId && !season) throw notFound('Season');
  if (f.departmentId) extra.push({ departmentId: f.departmentId });
  const studentWhere: Prisma.OrganizationMembershipWhereInput = { AND: [sc.where, cohortWhere({ batchId: f.batchId, years: season?.graduationYears }), ...extra] };
  const orgId = ctx.organizationId;

  // Counting happens in the database. Only offers (a small table) are loaded as rows.
  const profWhere: Prisma.StudentProfileWhereInput = { organizationId: orgId, deletedAt: null, membership: studentWhere };
  const attemptWhere: Prisma.AssessmentAttemptWhereInput = { organizationId: orgId, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] }, membership: studentWhere };
  const appWhere: Prisma.DriveApplicationWhereInput = { drive: { organizationId: orgId }, membership: studentWhere };
  const enrolWhere: Prisma.PathEnrollmentWhereInput = { path: { organizationId: orgId }, membership: studentWhere };
  const taskWhere: Prisma.TaskAssigneeWhereInput = { task: { organizationId: orgId }, membership: studentWhere };
  const ivWhere: Prisma.InterviewSessionWhereInput = { organizationId: orgId, status: 'COMPLETED', membership: studentWhere };
  const [figures, appStatus, appPeople, profAgg, completeness, verificationGroups, skillRows, taskGroups, attemptAgg, attemptPassed, attemptPeople, enrolCount, enrolPeople, ivAgg] = await Promise.all([
    placementFigures(orgId, studentWhere),
    prisma.driveApplication.groupBy({ by: ['status'], where: appWhere, _count: { _all: true } }),
    prisma.driveApplication.groupBy({ by: ['membershipId'], where: appWhere }),
    prisma.studentProfile.aggregate({ where: profWhere, _count: { _all: true }, _avg: { completeness: true } }),
    Promise.all([[0, 40], [40, 70], [70, 101]].map(([lo, hi]) => prisma.studentProfile.count({ where: { ...profWhere, completeness: { gte: lo!, lt: hi! } } }))),
    prisma.studentProfile.groupBy({ by: ['verificationStatus'], where: profWhere, _count: { _all: true } }),
    // distinct students per skill, case-insensitive; the top ten are all the report shows
    prisma.studentSkill.groupBy({ by: ['name'], where: { profile: profWhere }, _count: { _all: true }, orderBy: { _count: { name: 'desc' } }, take: 200 }),
    prisma.taskAssignee.groupBy({ by: ['status'], where: taskWhere, _count: { _all: true } }),
    prisma.assessmentAttempt.aggregate({ where: attemptWhere, _count: { _all: true }, _avg: { percent: true } }),
    prisma.assessmentAttempt.groupBy({ by: ['passed'], where: { ...attemptWhere, passed: { not: null } }, _count: { _all: true } }),
    prisma.assessmentAttempt.groupBy({ by: ['membershipId'], where: attemptWhere }),
    prisma.pathEnrollment.count({ where: enrolWhere }),
    prisma.pathEnrollment.groupBy({ by: ['membershipId'], where: enrolWhere }),
    prisma.interviewSession.aggregate({ where: ivWhere, _count: { _all: true }, _avg: { overallScore: true } }),
  ]);
  // ── Funnel
  const statusCount = (st: string) => appStatus.find((a) => a.status === st)?._count._all ?? 0;
  const funnel = ['APPLIED', 'IN_PROCESS', 'SELECTED', 'REJECTED', 'WITHDRAWN'].map((status) => ({ status, count: statusCount(status) }));
  const applications = appStatus.reduce((n, a) => n + a._count._all, 0);

  // ── Readiness
  const skills = new Map<string, number>();
  for (const r of skillRows) { const k = r.name.trim().toLowerCase(); skills.set(k, (skills.get(k) ?? 0) + r._count._all); }
  const buckets = ['Under 40%', '40 to 69%', '70% and above'];
  const verification = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'CHANGES_REQUESTED'].map((status) => ({ status, count: verificationGroups.find((v) => v.verificationStatus === status)?._count._all ?? 0 }));

  // ── Engagement
  const assigned = taskGroups.reduce((n, t) => n + t._count._all, 0);
  const done = taskGroups.find((t) => t.status === 'COMPLETED')?._count._all ?? 0;
  const gradedTotal = attemptPassed.reduce((n, g) => n + g._count._all, 0);
  const gradedPassed = attemptPassed.find((g) => g.passed === true)?._count._all ?? 0;

  const out: Record<string, unknown> = {
    level: sc.level,
    generatedAt: new Date().toISOString(),
    filters: f,
    placement: { ...figures, topRecruiters: figures.topRecruiters.slice(0, 10) },
    funnel: { applications, studentsApplied: appPeople.length, byStatus: funnel },
    readiness: {
      profiles: profAgg._count._all,
      averageCompleteness: profAgg._count._all ? round(profAgg._avg.completeness ?? 0) : null,
      completeness: buckets.map((label, i) => ({ label, students: completeness[i]! })),
      verification,
      topSkills: [...skills.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([name, students]) => ({ name, students })),
    },
    engagement: {
      tasks: { assigned, completed: done, completionRate: pct(done, assigned) },
      assessments: { attempts: attemptAgg._count._all, studentsAttempted: attemptPeople.length, averagePercent: attemptAgg._avg.percent != null ? round(attemptAgg._avg.percent) : null, passRate: pct(gradedPassed, gradedTotal) },
      programmes: { enrolments: enrolCount, studentsEnrolled: enrolPeople.length },
      mockInterviews: { completed: ivAgg._count._all, averageScore: ivAgg._avg.overallScore != null ? round(ivAgg._avg.overallScore) : null },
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
