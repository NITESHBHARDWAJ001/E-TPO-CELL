/**
 * Drive applications.
 *
 * Student side: opportunities (with an explained eligibility verdict), apply with a chosen
 * résumé, withdraw, track progress. Stage outcomes stay hidden until staff publish that stage.
 *
 * Staff side: applicant lists (restricted to the caller's student scope), recording outcomes,
 * publishing results (which moves candidates forward or rejects them), interviews and panels,
 * feedback, QR/manual attendance and releasing candidates to the company's recruiters.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { driveFacts, evaluateEligibility } from './eligibility.js';
import { assertNoClash } from './clashes.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import { skillFit, normSkill } from './fit.js';
import { audienceWhere } from '../learning/common.js';
import { activeBacklogs, loadOneStudentFacts, nameLookup, parseRules, policyRules } from './facts.js';
import { ACTIVE_APPLICATION, assertStaff, loadDrive } from './drives.service.js';
import type { applicationListQuery, feedbackBody, interviewUpdateBody, panelBody, resultsBody, scheduleBody } from './placements.schemas.js';

const VISIBLE_TO_STUDENTS = ['PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED'];

// ───────────────────────── Student side ─────────────────────────

async function myEligibility(ctx: OrgContext, d: { eligibilityRules: unknown; bypassPolicy: boolean; ctcMinLpa: number | null; ctcMaxLpa: number | null; employmentType: string }) {
  const facts = await loadOneStudentFacts(ctx.organizationId, ctx.membershipId);
  if (!facts) {
    return { eligible: false, checks: [{ type: 'STUDENT' as const, source: 'POLICY' as const, label: 'Enrolled student', passed: false, reason: 'Only current students can apply to placement drives' }] };
  }
  const [policy, lookup] = await Promise.all([d.bypassPolicy ? Promise.resolve([]) : policyRules(ctx.organizationId), nameLookup(ctx.organizationId)]);
  return evaluateEligibility(facts, driveFacts(d), parseRules(d.eligibilityRules), policy, lookup);
}

export async function listOpportunities(ctx: OrgContext, tab: 'open' | 'applied' | 'past') {
  const now = new Date();
  const mine = await prisma.driveApplication.findMany({ where: { membershipId: ctx.membershipId }, select: { driveId: true, status: true, currentStage: { select: { name: true } } } });
  const appliedIds = mine.map((m) => m.driveId);
  const where: Prisma.PlacementDriveWhereInput =
    tab === 'applied'
      ? { id: { in: appliedIds } }
      : tab === 'open'
        ? { status: 'PUBLISHED', id: { notIn: appliedIds }, OR: [{ applicationDeadline: null }, { applicationDeadline: { gte: now } }] }
        : { OR: [{ status: { in: ['CLOSED', 'COMPLETED'] } }, { status: 'PUBLISHED', applicationDeadline: { lt: now } }] };
  const drives = await prisma.placementDrive.findMany({
    where: { AND: [where, { organizationId: ctx.organizationId, deletedAt: null, status: { in: VISIBLE_TO_STUDENTS } }] },
    orderBy: [{ applicationDeadline: { sort: 'asc', nulls: 'last' } }, { publishedAt: 'desc' }],
    take: 200,
    select: {
      id: true, title: true, status: true, employmentType: true, locations: true, ctcMinLpa: true, ctcMaxLpa: true, stipendMonthly: true, applicationDeadline: true, driveDate: true, bondMonths: true, publishedAt: true,
      eligibilityRules: true, bypassPolicy: true, requiredSkills: true,
      company: { select: { id: true, name: true } },
    },
  });
  const facts = await loadOneStudentFacts(ctx.organizationId, ctx.membershipId);
  const [policy, lookup] = await Promise.all([policyRules(ctx.organizationId), nameLookup(ctx.organizationId)]);
  const am = new Map(mine.map((m) => [m.driveId, m]));
  return drives.map(({ eligibilityRules, bypassPolicy, ...d }) => {
    const verdict = facts ? evaluateEligibility(facts, driveFacts(d), parseRules(eligibilityRules), bypassPolicy ? [] : policy, lookup) : null;
    const app = am.get(d.id);
    return {
      ...d,
      eligible: verdict?.eligible ?? false,
      failedChecks: verdict ? verdict.checks.filter((c) => !c.passed).map((c) => c.reason) : ['Only current students can apply to placement drives'],
      fit: skillFit(d.requiredSkills, facts?.skills ?? []),
      application: app ? { status: app.status, stage: ACTIVE_APPLICATION.includes(app.status) ? (app.currentStage?.name ?? null) : null } : null,
      deadlinePassed: Boolean(d.applicationDeadline && d.applicationDeadline < now),
    };
  });
}

/** Skill fit for one drive, with the gaps and where the student can close them. */
export async function opportunityFit(ctx: OrgContext, driveId: string) {
  const d = await prisma.placementDrive.findFirst({
    where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null, status: { in: VISIBLE_TO_STUDENTS } },
    select: { id: true, title: true, requiredSkills: true, company: { select: { name: true } } },
  });
  if (!d) throw notFound('Opportunity');
  const facts = await loadOneStudentFacts(ctx.organizationId, ctx.membershipId);
  if (!facts) throw forbidden('Only current students have a skill fit');
  const fit = skillFit(d.requiredSkills, facts.skills);
  if (!fit) return { drive: { id: d.id, title: d.title, company: d.company.name }, fit: null, gaps: [], note: 'This drive does not list required skills, so there is nothing to compare yet.' };

  // Missing skills the student's latest résumé review found, but which are not on the profile yet.
  const analysis = await prisma.resumeAnalysis.findFirst({
    where: { resume: { profile: { membershipId: ctx.membershipId } } },
    orderBy: { createdAt: 'desc' },
    select: { result: true },
  });
  const onResume = new Set(((analysis?.result as { skills?: { name: string }[] } | null)?.skills ?? []).map((s) => normSkill(s.name)));

  const gaps = [] as { skill: string; onResumeNotProfile: boolean; programmes: { id: string; title: string; level: string; category: string }[] }[];
  for (const skill of fit.missing) {
    const programmes = await prisma.learningPath.findMany({
      where: {
        organizationId: ctx.organizationId, deletedAt: null, status: 'PUBLISHED', ...audienceWhere(ctx),
        OR: [{ title: { contains: skill, mode: 'insensitive' } }, { category: { contains: skill, mode: 'insensitive' } }, { summary: { contains: skill, mode: 'insensitive' } }],
      },
      select: { id: true, title: true, level: true, category: true },
      orderBy: { createdAt: 'desc' },
      take: 3,
    });
    gaps.push({ skill, onResumeNotProfile: onResume.has(normSkill(skill)), programmes });
  }
  return {
    drive: { id: d.id, title: d.title, company: d.company.name },
    fit,
    gaps,
    note: 'Based only on the skills listed on your profile compared with the skills this drive lists. It is guidance for you, not an eligibility check, and staff do not use it to rank students.',
  };
}

export async function getOpportunity(ctx: OrgContext, driveId: string) {
  const d = await prisma.placementDrive.findFirst({
    where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null, status: { in: VISIBLE_TO_STUDENTS } },
    include: { company: { select: { id: true, name: true, website: true, careersUrl: true, industry: true, headquarters: true, description: true } }, stages: { orderBy: { position: 'asc' } } },
  });
  if (!d) throw notFound('Opportunity');
  const app = await prisma.driveApplication.findUnique({
    where: { driveId_membershipId: { driveId, membershipId: ctx.membershipId } },
    include: {
      results: true,
      interviews: { where: { status: { not: 'CANCELLED' } }, orderBy: { scheduledAt: 'asc' }, select: { id: true, stageId: true, scheduledAt: true, durationMinutes: true, mode: true, location: true, meetingUrl: true, status: true } },
      attendance: { select: { stageId: true, createdAt: true } },
      offers: { select: { id: true, status: true, title: true, ctcLpa: true } },
    },
  });
  const verdict = await myEligibility(ctx, d);
  const { eligibilityRules: _r, releasedFields: _f, createdById: _c, proposedByRecruiterId: _p, bypassPolicy: _b, ...pub } = d;
  const now = new Date();
  return {
    ...pub,
    stages: d.stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind, scheduledAt: s.scheduledAt, venue: s.venue, position: s.position, resultsPublished: Boolean(s.resultsPublishedAt) })),
    eligibility: verdict,
    canApply: !app && d.status === 'PUBLISHED' && (!d.applicationDeadline || d.applicationDeadline >= now) && verdict.eligible,
    application: app
      ? {
          id: app.id,
          status: app.status,
          resumeId: app.resumeId,
          currentStageId: app.currentStageId,
          appliedAt: app.createdAt,
          withdrawnAt: app.withdrawnAt,
          closedReason: app.closedReason,
          // For an accepted offer the note holds the offer id, which means nothing to a reader.
          closedNote: app.closedReason === 'STAFF' ? app.closedNote : null,
          canWithdraw: d.allowWithdrawal && ACTIVE_APPLICATION.includes(app.status) && !['COMPLETED', 'CANCELLED'].includes(d.status),
          // Only outcomes of stages whose results have been published.
          results: app.results
            .filter((r) => d.stages.find((s) => s.id === r.stageId)?.resultsPublishedAt && r.outcome !== 'PENDING')
            .map((r) => ({ stageId: r.stageId, outcome: r.outcome })), // remarks are staff-only
          interviews: app.interviews,
          attendance: app.attendance,
          offers: app.offers,
        }
      : null,
  };
}

export async function apply(ctx: OrgContext, driveId: string, resumeId: string | null | undefined, req: Request) {
  if (!ctx.permissions.has('placement.application.apply')) throw forbidden();
  const d = await prisma.placementDrive.findFirst({ where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null }, include: { stages: { orderBy: { position: 'asc' }, take: 1 }, company: { select: { name: true } } } });
  if (!d || !VISIBLE_TO_STUDENTS.includes(d.status)) throw notFound('Opportunity');
  if (d.status !== 'PUBLISHED') throw conflict('Applications are closed for this drive');
  if (d.applicationDeadline && d.applicationDeadline < new Date()) throw conflict('The application deadline has passed');
  const existing = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId, membershipId: ctx.membershipId } } });
  if (existing) throw conflict(existing.status === 'WITHDRAWN' ? 'You are no longer in this drive. Ask the placement office if you want to come back.' : 'You have already applied');
  const verdict = await myEligibility(ctx, d);
  if (!verdict.eligible) throw forbidden(`You are not eligible: ${verdict.checks.filter((c) => !c.passed).map((c) => c.reason).join('; ')}`);

  let resume: { id: string } | null = null;
  if (resumeId) {
    resume = await prisma.resume.findFirst({ where: { id: resumeId, profile: { membershipId: ctx.membershipId, deletedAt: null } }, select: { id: true } });
    if (!resume) throw badRequest('Choose one of your own résumés');
  } else if (d.resumeRequired) {
    throw badRequest('This drive requires a résumé. Upload one on your profile first.');
  }
  try {
    const app = await prisma.$transaction(async (tx) => {
      const a = await tx.driveApplication.create({
        data: {
          organizationId: ctx.organizationId,
          driveId,
          membershipId: ctx.membershipId,
          resumeId: resume?.id ?? null,
          status: 'APPLIED',
          currentStageId: d.stages[0]?.id ?? null,
          eligibilitySnapshot: { ...verdict, evaluatedAt: new Date().toISOString() } as unknown as Prisma.InputJsonValue,
        },
      });
      await audit({ action: 'application.submitted', entityType: 'DriveApplication', entityId: a.id, organizationId: ctx.organizationId, metadata: { driveId }, req }, tx);
      return a;
    });
    return { id: app.id };
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') throw conflict('You have already applied');
    throw err;
  }
}

export async function withdraw(ctx: OrgContext, driveId: string, req: Request) {
  const app = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId, membershipId: ctx.membershipId } }, include: { drive: true } });
  if (!app || app.drive.organizationId !== ctx.organizationId) throw notFound('Application');
  if (!app.drive.allowWithdrawal) throw conflict('Withdrawal is not allowed for this drive. Contact the placement office.');
  if (!ACTIVE_APPLICATION.includes(app.status)) throw conflict('This application can no longer be withdrawn');
  await prisma.$transaction(async (tx) => {
    await tx.driveApplication.update({ where: { id: app.id }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
    await tx.interview.updateMany({ where: { applicationId: app.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    await audit({ action: 'application.withdrawn', entityType: 'DriveApplication', entityId: app.id, organizationId: ctx.organizationId, req }, tx);
  });
}

export async function markAttendanceByCode(ctx: OrgContext, code: string) {
  const c = await prisma.attendanceCode.findUnique({ where: { codeHash: sha256(code) }, include: { stage: { include: { drive: { select: { id: true, organizationId: true, title: true, company: { select: { name: true } } } } } } } });
  if (!c || c.stage.drive.organizationId !== ctx.organizationId) throw notFound('Attendance code');
  if (c.expiresAt < new Date()) throw conflict('This QR code has expired. Scan the code currently on screen.');
  const app = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId: c.stage.drive.id, membershipId: ctx.membershipId } } });
  if (!app || !ACTIVE_APPLICATION.includes(app.status)) throw forbidden('You are not an active candidate in this drive');
  if (app.currentStageId !== c.stageId) throw forbidden('You are not shortlisted for this round');
  await prisma.attendanceRecord.upsert({
    where: { stageId_applicationId: { stageId: c.stageId, applicationId: app.id } },
    create: { stageId: c.stageId, applicationId: app.id, method: 'QR' },
    update: {},
  });
  return { drive: c.stage.drive.title, company: c.stage.drive.company.name, stage: c.stage.name };
}

// ───────────────────────── Staff: applicant lists ─────────────────────────

function scopedApplications(ctx: OrgContext): Prisma.DriveApplicationWhereInput {
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  return { membership: scope };
}

/** Applications in `ids` that belong to `driveId` and the caller's scope; throws if any don't. */
async function scopedIds(ctx: OrgContext, driveId: string, ids: string[]) {
  const uniq = [...new Set(ids)];
  const rows = await prisma.driveApplication.findMany({ where: { AND: [{ id: { in: uniq }, driveId }, scopedApplications(ctx)] }, select: { id: true, status: true, currentStageId: true, membershipId: true, membership: { select: { userId: true } } } });
  if (rows.length !== uniq.length) throw forbidden('Some applications are not in this drive or not in your scope');
  return rows;
}

export async function listApplications(ctx: OrgContext, driveId: string, q: z.infer<typeof applicationListQuery>) {
  assertStaff(ctx);
  await loadDrive(ctx, driveId);
  const and: Prisma.DriveApplicationWhereInput[] = [{ driveId }, scopedApplications(ctx)];
  if (q.status === 'ACTIVE') and.push({ status: { in: ACTIVE_APPLICATION } });
  else if (q.status) and.push({ status: q.status });
  if (q.stageId) and.push({ currentStageId: q.stageId });
  if (q.released === 'true') and.push({ releasedToRecruiterAt: { not: null } });
  if (q.released === 'false') and.push({ releasedToRecruiterAt: null });
  if (q.q) and.push({ membership: { OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { studentId: { contains: q.q, mode: 'insensitive' } }] } });
  const where = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.driveApplication.findMany({
      where,
      orderBy: [{ membership: { user: { fullName: 'asc' } } }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        membership: {
          select: {
            id: true, studentId: true,
            user: { select: { fullName: true, email: true } },
            department: { select: { code: true } },
            batch: { select: { name: true } },
            studentProfile: { select: { cgpa: true, cgpaScale: true, officialActiveBacklogs: true, marksLockedAt: true, backlogs: { where: { cleared: false }, select: { cleared: true } } } },
          },
        },
        currentStage: { select: { id: true, name: true } },
        results: { select: { stageId: true, outcome: true, score: true, remarks: true, decidedByKind: true, correctedAt: true, correctionNote: true } },
        attendance: { select: { stageId: true } },
        interviews: { where: { status: { not: 'CANCELLED' } }, select: { id: true, stageId: true, scheduledAt: true, status: true, _count: { select: { feedback: true } } } },
        offers: { select: { id: true, status: true } },
      },
    }),
    prisma.driveApplication.count({ where }),
  ]);
  const resumeIds = rows.map((r) => r.resumeId).filter((x): x is string => !!x);
  const resumes = await prisma.resume.findMany({ where: { id: { in: resumeIds } }, select: { id: true, fileId: true, version: true } });
  const rm = new Map(resumes.map((r) => [r.id, r]));
  return paged(
    rows.map((a) => ({
      id: a.id,
      membershipId: a.membership.id,
      fullName: a.membership.user.fullName,
      email: a.membership.user.email,
      studentId: a.membership.studentId,
      department: a.membership.department?.code ?? null,
      batch: a.membership.batch?.name ?? null,
      cgpa: a.membership.studentProfile?.cgpa ?? null,
      cgpaScale: a.membership.studentProfile?.cgpaScale ?? null,
      activeBacklogs: activeBacklogs(a.membership.studentProfile),
      marksVerified: Boolean(a.membership.studentProfile?.marksLockedAt),
      closedReason: a.closedReason,
      closedNote: a.closedReason === 'STAFF' ? a.closedNote : null,
      status: a.status,
      currentStage: a.currentStage,
      results: a.results,
      attendedStageIds: a.attendance.map((x) => x.stageId),
      interviews: a.interviews,
      offers: a.offers,
      resume: a.resumeId ? rm.get(a.resumeId) ?? null : null,
      releasedToRecruiterAt: a.releasedToRecruiterAt,
      appliedAt: a.createdAt,
    })),
    total,
    q,
  );
}

export async function applicationDetail(ctx: OrgContext, driveId: string, applicationId: string) {
  assertStaff(ctx);
  const a = await prisma.driveApplication.findFirst({
    where: { AND: [{ id: applicationId, driveId, organizationId: ctx.organizationId }, scopedApplications(ctx)] },
    include: {
      membership: { select: { id: true, studentId: true, user: { select: { fullName: true, email: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
      results: { include: { stage: { select: { name: true, position: true } } } },
      interviews: { orderBy: { scheduledAt: 'asc' }, include: { panel: { select: { name: true } }, feedback: { orderBy: { createdAt: 'asc' } }, stage: { select: { name: true } } } },
      attendance: { include: { stage: { select: { name: true } } } },
      offers: true,
    },
  });
  if (!a) throw notFound('Application');
  return a;
}

// ───────────────────────── Staff: results ─────────────────────────

async function loadStage(driveId: string, stageId: string) {
  const s = await prisma.recruitmentStage.findFirst({ where: { id: stageId, driveId } });
  if (!s) throw notFound('Stage');
  return s;
}

/**
 * Record outcomes for candidates currently at `stageId`. Nothing is visible to students and no
 * one moves stage until the results are published.
 */
export async function recordResults(ctx: OrgContext, driveId: string, stageId: string, input: z.infer<typeof resultsBody>['results'], decidedBy: { kind: 'STAFF' | 'RECRUITER'; userId: string }, req?: Request) {
  const d = await prisma.placementDrive.findFirst({ where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null } });
  if (!d) throw notFound('Drive');
  if (['DRAFT', 'PROPOSED', 'CANCELLED'].includes(d.status)) throw conflict('Results can only be recorded on a live drive');
  await loadStage(driveId, stageId);
  const rows = decidedBy.kind === 'STAFF' ? await scopedIds(ctx, driveId, input.map((r) => r.applicationId)) : await prisma.driveApplication.findMany({ where: { id: { in: input.map((r) => r.applicationId) }, driveId, releasedToRecruiterAt: { not: null } }, select: { id: true, status: true, currentStageId: true, membership: { select: { userId: true } } } });
  if (rows.length !== new Set(input.map((r) => r.applicationId)).size) throw forbidden('Some candidates are not available to you');
  const notHere = rows.filter((r) => r.currentStageId !== stageId || !ACTIVE_APPLICATION.includes(r.status));
  if (notHere.length) throw conflict(`${notHere.length} candidate${notHere.length === 1 ? ' is' : 's are'} not currently at this stage`);
  await prisma.$transaction(async (tx) => {
    for (const r of input) {
      const base = { outcome: r.outcome, decidedByKind: decidedBy.kind, decidedByUserId: decidedBy.userId, decidedAt: new Date() };
      // Score and remarks are only changed when sent: a recruiter recording an outcome (they never see
      // staff remarks) must not wipe what staff entered. Sending null clears them.
      const update = { ...base, ...(r.score !== undefined && { score: r.score }), ...(r.remarks !== undefined && { remarks: r.remarks }) };
      await tx.stageResult.upsert({ where: { applicationId_stageId: { applicationId: r.applicationId, stageId } }, create: { applicationId: r.applicationId, stageId, ...base, score: r.score ?? null, remarks: r.remarks ?? null }, update });
    }
    await audit({ action: 'drive.results_recorded', entityType: 'RecruitmentStage', entityId: stageId, organizationId: ctx.organizationId, actorUserId: decidedBy.userId, metadata: { driveId, count: input.length, by: decidedBy.kind }, req }, tx);
  }, { timeout: 60_000 }); // a round can hold a thousand students
  return { recorded: input.length };
}

/**
 * Publish a stage: PASSED candidates move to the next stage (or are SELECTED after the last one),
 * FAILED/ABSENT candidates are rejected, ON_HOLD stay where they are. Re-publishing later only
 * processes the candidates still at this stage. Undecided candidates block publication.
 */
export async function publishResults(ctx: OrgContext, driveId: string, stageId: string, req: Request) {
  assertStaff(ctx);
  const d = await prisma.placementDrive.findFirst({ where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null }, include: { stages: { orderBy: { position: 'asc' } }, company: { select: { name: true } } } });
  if (!d) throw notFound('Drive');
  if (['DRAFT', 'PROPOSED', 'CANCELLED'].includes(d.status)) throw conflict('Results can only be published on a live drive');
  const idx = d.stages.findIndex((s) => s.id === stageId);
  if (idx < 0) throw notFound('Stage');
  const stage = d.stages[idx]!;
  const next = d.stages[idx + 1] ?? null;
  // Publishing moves every candidate at the stage, so it covers the whole drive, not one scope.
  const apps = await prisma.driveApplication.findMany({
    where: { driveId, currentStageId: stageId, status: { in: ACTIVE_APPLICATION } },
    include: { results: { where: { stageId } }, membership: { select: { userId: true } } },
  });
  const undecided = apps.filter((a) => !a.results[0] || a.results[0].outcome === 'PENDING');
  if (undecided.length) throw conflict(`${undecided.length} candidate${undecided.length === 1 ? ' has' : 's have'} no outcome yet. Record every outcome (use “On hold” to keep someone at this stage) before publishing.`);
  const passed = apps.filter((a) => a.results[0]!.outcome === 'PASSED');
  const failed = apps.filter((a) => ['FAILED', 'ABSENT'].includes(a.results[0]!.outcome));
  const held = apps.filter((a) => a.results[0]!.outcome === 'ON_HOLD');
  await prisma.$transaction(async (tx) => {
    if (passed.length) {
      await tx.driveApplication.updateMany({
        where: { id: { in: passed.map((a) => a.id) } },
        data: next ? { status: 'IN_PROCESS', currentStageId: next.id } : { status: 'SELECTED' },
      });
    }
    if (failed.length) await tx.driveApplication.updateMany({ where: { id: { in: failed.map((a) => a.id) } }, data: { status: 'REJECTED' } });
    await tx.recruitmentStage.update({ where: { id: stageId }, data: { resultsPublishedAt: new Date() } });
    const link = `/app/org/${ctx.organizationId}/opportunities/${driveId}`;
    if (passed.length) {
      await notify(
        next
          ? { userIds: passed.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'drive.stage_passed', title: `${d.company.name}: you cleared ${stage.name}`, body: `Next: ${next.name}.`, link, severity: 'SUCCESS' }
          : { userIds: passed.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'drive.selected', title: `Congratulations! You have been selected by ${d.company.name}`, body: d.title, link, severity: 'SUCCESS' },
        tx,
      );
    }
    if (failed.length) {
      await notify({ userIds: failed.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'drive.stage_result', title: `${d.company.name}: ${stage.name} results are out`, body: 'You were not shortlisted for the next round this time.', link }, tx);
    }
    await audit({ action: 'drive.results_published', entityType: 'RecruitmentStage', entityId: stageId, organizationId: ctx.organizationId, metadata: { driveId, passed: passed.length, rejected: failed.length, onHold: held.length, final: !next }, req }, tx);
  }, { timeout: 60_000 });
  return { passed: passed.length, rejected: failed.length, onHold: held.length, selected: next ? 0 : passed.length };
}

export async function releaseToRecruiters(ctx: OrgContext, driveId: string, ids: string[], release: boolean, req: Request) {
  assertStaff(ctx);
  await loadDrive(ctx, driveId);
  await scopedIds(ctx, driveId, ids);
  await prisma.$transaction(async (tx) => {
    await tx.driveApplication.updateMany({ where: { id: { in: ids }, driveId }, data: { releasedToRecruiterAt: release ? new Date() : null } });
    await audit({ action: release ? 'drive.candidates_released' : 'drive.candidates_withheld', entityType: 'PlacementDrive', entityId: driveId, organizationId: ctx.organizationId, metadata: { count: ids.length }, req }, tx);
  });
  return { updated: ids.length };
}

// ───────────────────────── Interviews & panels ─────────────────────────

export async function upsertPanel(ctx: OrgContext, driveId: string, panelId: string | null, input: z.infer<typeof panelBody>) {
  assertStaff(ctx);
  await loadDrive(ctx, driveId);
  const staffIds = input.members.map((m) => m.membershipId).filter((x): x is string => !!x);
  if (staffIds.length) {
    const n = await prisma.organizationMembership.count({ where: { id: { in: staffIds }, organizationId: ctx.organizationId, userType: 'ORGANIZATION_STAFF', status: 'ACTIVE' } });
    if (n !== new Set(staffIds).size) throw badRequest('Panel members must be active staff of this organization');
  }
  const members = input.members as unknown as Prisma.InputJsonValue;
  if (panelId) {
    const p = await prisma.interviewPanel.findFirst({ where: { id: panelId, driveId } });
    if (!p) throw notFound('Panel');
    return prisma.interviewPanel.update({ where: { id: panelId }, data: { name: input.name, members } });
  }
  return prisma.interviewPanel.create({ data: { driveId, name: input.name, members } });
}

export async function deletePanel(ctx: OrgContext, driveId: string, panelId: string) {
  assertStaff(ctx);
  const p = await prisma.interviewPanel.findFirst({ where: { id: panelId, driveId, drive: { organizationId: ctx.organizationId } } });
  if (!p) throw notFound('Panel');
  await prisma.interviewPanel.delete({ where: { id: panelId } });
}

export async function scheduleInterviews(ctx: OrgContext, driveId: string, input: z.infer<typeof scheduleBody>, req: Request) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('Interviews can only be scheduled on a live drive');
  const stage = await loadStage(driveId, input.stageId);
  if (input.panelId && !(await prisma.interviewPanel.findFirst({ where: { id: input.panelId, driveId } }))) throw badRequest('Unknown panel');
  if (input.mode === 'ONLINE' && !input.meetingUrl) throw badRequest('Add the meeting link for an online interview');
  const rows = await scopedIds(ctx, driveId, input.applicationIds);
  const notHere = rows.filter((r) => r.currentStageId !== stage.id || !ACTIVE_APPLICATION.includes(r.status));
  if (notHere.length) throw conflict(`${notHere.length} candidate${notHere.length === 1 ? ' is' : 's are'} not at ${stage.name}`);
  const order = input.applicationIds.filter((id, i, a) => a.indexOf(id) === i);
  const userOf = new Map(rows.map((r) => [r.id, r.membership.userId]));
  const memberOf = new Map(rows.map((r) => [r.id, r.membershipId]));
  const zone = await orgZone(ctx.organizationId);
  const created = await prisma.$transaction(async (tx) => {
    const replaced = await tx.interview.findMany({ where: { applicationId: { in: order }, stageId: stage.id, status: 'SCHEDULED' }, select: { id: true } });
    await assertNoClash(tx, { slots: order.map((id, i) => ({ membershipId: memberOf.get(id)!, at: new Date(input.startsAt.getTime() + i * input.slotGapMinutes * 60_000) })), durationMinutes: input.durationMinutes, panelId: input.panelId, stageId: stage.id, ignoreInterviewIds: replaced.map((r) => r.id), zone });
    // Rescheduling replaces a candidate's existing slot for this stage.
    await tx.interview.updateMany({ where: { applicationId: { in: order }, stageId: stage.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    const out = [];
    for (const [i, applicationId] of order.entries()) {
      const at = new Date(input.startsAt.getTime() + i * input.slotGapMinutes * 60_000);
      out.push(
        await tx.interview.create({
          data: { applicationId, stageId: stage.id, panelId: input.panelId ?? null, scheduledAt: at, durationMinutes: input.durationMinutes, mode: input.mode, location: input.location ?? null, meetingUrl: input.meetingUrl ?? null, createdById: ctx.userId },
        }),
      );
      await notify(
        { userIds: [userOf.get(applicationId)!], organizationId: ctx.organizationId, type: 'drive.interview_scheduled', title: `${stage.name} scheduled for ${d.title}`, body: `${formatInZone(at, zone)}${input.mode === 'ONLINE' ? ' (online)' : input.location ? ` at ${input.location}` : ''}`, link: `/app/org/${ctx.organizationId}/opportunities/${driveId}` },
        tx,
      );
    }
    await audit({ action: 'drive.interviews_scheduled', entityType: 'RecruitmentStage', entityId: stage.id, organizationId: ctx.organizationId, metadata: { driveId, count: out.length }, req }, tx);
    return out;
  }, { timeout: 60_000 });
  return { scheduled: created.length };
}

export async function listInterviews(ctx: OrgContext, driveId: string, stageId?: string) {
  assertStaff(ctx);
  await loadDrive(ctx, driveId);
  return prisma.interview.findMany({
    where: { AND: [{ stage: { driveId }, ...(stageId ? { stageId } : {}) }, { application: scopedApplications(ctx) }] },
    orderBy: { scheduledAt: 'asc' },
    include: {
      stage: { select: { id: true, name: true } },
      panel: { select: { id: true, name: true } },
      application: { select: { id: true, membership: { select: { studentId: true, user: { select: { fullName: true } } } } } },
      feedback: { select: { id: true, authorName: true, authorKind: true, rating: true, recommendation: true, comments: true, createdAt: true } },
    },
  });
}

async function scopedInterview(ctx: OrgContext, driveId: string, interviewId: string) {
  const i = await prisma.interview.findFirst({ where: { AND: [{ id: interviewId, stage: { driveId, drive: { organizationId: ctx.organizationId } } }, { application: scopedApplications(ctx) }] }, include: { application: { select: { membershipId: true, membership: { select: { userId: true } } } }, stage: { select: { name: true } } } });
  if (!i) throw notFound('Interview');
  return i;
}

export async function updateInterview(ctx: OrgContext, driveId: string, interviewId: string, input: z.infer<typeof interviewUpdateBody>) {
  assertStaff(ctx);
  const i = await scopedInterview(ctx, driveId, interviewId);
  if (input.panelId && !(await prisma.interviewPanel.findFirst({ where: { id: input.panelId, driveId } }))) throw badRequest('Unknown panel');
  const zone = await orgZone(ctx.organizationId);
  await prisma.$transaction(async (tx) => {
    const stays = (input.status ?? i.status) === 'SCHEDULED';
    if (stays && (input.scheduledAt || input.panelId || (input.status && i.status !== 'SCHEDULED'))) {
      await assertNoClash(tx, { slots: [{ membershipId: i.application.membershipId, at: input.scheduledAt ?? i.scheduledAt }], durationMinutes: i.durationMinutes, panelId: input.panelId !== undefined ? input.panelId : i.panelId, stageId: i.stageId, ignoreInterviewIds: [i.id], zone });
    }
    await tx.interview.update({ where: { id: interviewId }, data: input });
    if (input.scheduledAt || input.status === 'CANCELLED') {
      await notify({ userIds: [i.application.membership.userId], organizationId: ctx.organizationId, type: 'drive.interview_changed', title: input.status === 'CANCELLED' ? `${i.stage.name} slot cancelled` : `${i.stage.name} rescheduled`, body: input.status !== 'CANCELLED' && input.scheduledAt ? `New time: ${formatInZone(input.scheduledAt, zone)}` : undefined, link: `/app/org/${ctx.organizationId}/opportunities/${driveId}`, severity: 'WARNING' }, tx);
    }
  });
}

export async function addFeedback(ctx: OrgContext, driveId: string, interviewId: string, input: z.infer<typeof feedbackBody>, author: { kind: 'STAFF' | 'RECRUITER'; userId: string; name: string }) {
  const data = { rating: input.rating, recommendation: input.recommendation, comments: input.comments ?? null, authorName: author.name };
  return prisma.interviewFeedback.upsert({
    where: { interviewId_authorUserId: { interviewId, authorUserId: author.userId } },
    create: { interviewId, authorKind: author.kind, authorUserId: author.userId, ...data },
    update: data,
  });
}

export async function staffFeedback(ctx: OrgContext, driveId: string, interviewId: string, input: z.infer<typeof feedbackBody>) {
  assertStaff(ctx);
  await scopedInterview(ctx, driveId, interviewId);
  const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
  return addFeedback(ctx, driveId, interviewId, input, { kind: 'STAFF', userId: ctx.userId, name: me.fullName });
}

// ───────────────────────── Attendance ─────────────────────────

/** A fresh short-lived code for the QR shown at the venue. Older codes stay valid until they expire. */
export async function createAttendanceCode(ctx: OrgContext, driveId: string, stageId: string) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('Attendance can only be taken on a live drive');
  await loadStage(driveId, stageId);
  const code = randomToken(24);
  const expiresAt = new Date(Date.now() + 90_000);
  await prisma.$transaction([
    prisma.attendanceCode.deleteMany({ where: { stageId, expiresAt: { lt: new Date() } } }),
    prisma.attendanceCode.create({ data: { stageId, codeHash: sha256(code), expiresAt, createdById: ctx.userId } }),
  ]);
  const [present, expected] = await Promise.all([
    prisma.attendanceRecord.count({ where: { stageId } }),
    prisma.driveApplication.count({ where: { driveId, currentStageId: stageId, status: { in: ACTIVE_APPLICATION } } }),
  ]);
  return { code, expiresAt, present, expected };
}

export async function markAttendanceManually(ctx: OrgContext, driveId: string, stageId: string, ids: string[], present: boolean) {
  assertStaff(ctx);
  await loadDrive(ctx, driveId);
  await loadStage(driveId, stageId);
  const rows = await scopedIds(ctx, driveId, ids);
  const notHere = rows.filter((r) => r.currentStageId !== stageId);
  if (notHere.length && present) throw conflict(`${notHere.length} candidate${notHere.length === 1 ? ' is' : 's are'} not at this stage`);
  if (present) {
    await prisma.attendanceRecord.createMany({ data: ids.map((applicationId) => ({ stageId, applicationId, method: 'MANUAL', markedById: ctx.userId })), skipDuplicates: true });
  } else {
    await prisma.attendanceRecord.deleteMany({ where: { stageId, applicationId: { in: ids } } });
  }
  return { updated: ids.length };
}
