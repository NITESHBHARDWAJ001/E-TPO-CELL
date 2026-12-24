/**
 * Company drive add-on, phase 3: the company's own online test for a round, with the "Basic" safeguards:
 * server-held timer, shuffled paper, one window at a time, and a record of leaving the page or copying.
 *
 * Honest scope: the browser reports those events, so a determined person can suppress them. They are
 * information for a human reviewer. Nothing here passes or fails anyone; scores go into the company
 * shortlist, which the placement office still publishes.
 *
 * Grading uses the same pure functions as college assessments. Company questions live in their own
 * tables and never enter the college's question bank.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { randomToken } from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import type { RecruiterContext } from '../recruiters/recruiters.service.js';
import { assertStaff, loadDrive } from '../placements/drives.service.js';
import { cleanResponse, gradeAnswer, publicQuestion, shuffle, totals, type PaperEntry, type QuestionOption } from '../assessments/grading.js';
import { companyDrive, isEnabled, officeUserIds } from './company-drive.service.js';

const GRACE_MS = 5000;
const MAX_EVENTS = 500;
export const EVENT_KINDS = ['TAB_HIDDEN', 'WINDOW_BLUR', 'FULLSCREEN_EXIT', 'COPY', 'PASTE', 'CONTEXT_MENU', 'CAMERA_STOPPED', 'SCREEN_STOPPED', 'SECOND_SCREEN', 'NO_FACE', 'MANY_FACES', 'FACE_CHECK_UNAVAILABLE'] as const;

interface Question { id: string; type: string; prompt: string; options: QuestionOption[]; answer: Record<string, unknown>; marks: number; negativeMarks: number }

const questionInput = z.object({
  type: z.enum(['MCQ_SINGLE', 'MCQ_MULTI', 'NUMERIC', 'SHORT_TEXT']),
  prompt: z.string().trim().min(3).max(4000),
  options: z.array(z.object({ text: z.string().trim().min(1).max(1000), correct: z.boolean() })).max(10).default([]),
  /** NUMERIC: the value. SHORT_TEXT: accepted answers. */
  value: z.number().finite().nullable().optional(),
  accepted: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
  marks: z.number().min(0.25).max(100).default(1),
  negativeMarks: z.number().min(0).max(100).default(0),
}).superRefine((q, c) => {
  const right = q.options.filter((o) => o.correct).length;
  if (q.type.startsWith('MCQ') && q.options.length < 2) c.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options' });
  if (q.type === 'MCQ_SINGLE' && right !== 1) c.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct' });
  if (q.type === 'MCQ_MULTI' && right < 1) c.addIssue({ code: 'custom', path: ['options'], message: 'Mark at least one option as correct' });
  if (q.type === 'NUMERIC' && q.value == null) c.addIssue({ code: 'custom', path: ['value'], message: 'Enter the correct value' });
  if (q.type === 'SHORT_TEXT' && !q.accepted.length) c.addIssue({ code: 'custom', path: ['accepted'], message: 'Give at least one accepted answer' });
});

export const testBody = z
  .object({
    title: z.string().trim().min(3).max(120),
    instructions: z.string().trim().max(2000).nullable().optional(),
    durationMinutes: z.number().int().min(5).max(240),
    /** STANDARD adds camera and whole-screen photos. */
    level: z.enum(['BASIC', 'STANDARD']).default('BASIC'),
    opensAt: z.coerce.date(),
    closesAt: z.coerce.date(),
    questions: z.array(questionInput).min(1).max(100),
  })
  .refine((t) => t.closesAt > t.opensAt, { message: 'The test must close after it opens', path: ['closesAt'] });
export const decisionBody = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() });
export const startBody = z.object({ acknowledge: z.literal(true), captureConsent: z.boolean().default(false) });
export const answerBody = z.object({ sessionKey: z.string().max(100), questionId: z.string().max(40), response: z.unknown() });
export const eventBody = z.object({ sessionKey: z.string().max(100), kind: z.enum(EVENT_KINDS) });
export const sessionBody = z.object({ sessionKey: z.string().max(100) });

const questionsOf = (t: { questions: Prisma.JsonValue }) => t.questions as unknown as Question[];

// ───────────────────────── Grading ─────────────────────────

async function finalise(attemptId: string, status: 'SUBMITTED' | 'AUTO_SUBMITTED') {
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.companyTestAttempt.updateMany({ where: { id: attemptId, status: 'IN_PROGRESS' }, data: { status, submittedAt: new Date() } });
    if (!claimed.count) return;
    const a = await tx.companyTestAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { test: true, answers: true } });
    const paper = a.paper as unknown as PaperEntry[];
    const byId = new Map(questionsOf(a.test).map((q) => [q.id, q]));
    const graded = a.answers.map((x) => ({ questionId: x.questionId, ...gradeAnswer(byId.get(x.questionId)!, x.response, paper.find((p) => p.questionId === x.questionId)!, false) }));
    const t = totals(paper, graded);
    await tx.companyTestAttempt.update({ where: { id: attemptId }, data: { score: t.score, maxScore: t.maxScore, percent: t.percent } });
  });
}

async function finaliseExpired(testId: string) {
  const stale = await prisma.companyTestAttempt.findMany({ where: { testId, status: 'IN_PROGRESS', deadlineAt: { lte: new Date(Date.now() - GRACE_MS) } }, select: { id: true } });
  for (const s of stale) await finalise(s.id, 'AUTO_SUBMITTED');
}

/** Results screens show this many attempts, best first. */
const RESULT_ROWS = 1000;

async function results(testId: string) {
  await finaliseExpired(testId);
  const attempts = await prisma.companyTestAttempt.findMany({
    where: { testId },
    include: { application: { select: { membership: { select: { user: { select: { fullName: true } } } } } }, events: { orderBy: { at: 'asc' }, select: { kind: true, at: true } } },
    orderBy: [{ percent: { sort: 'desc', nulls: 'last' } }, { startedAt: 'asc' }],
    take: RESULT_ROWS, // best 1,000 shown; the photo rows are counted in the database below, not loaded
  });
  const photoCounts = await prisma.companyTestCapture.groupBy({ by: ['attemptId', 'kind'], where: { attemptId: { in: attempts.map((a) => a.id) } }, _count: { _all: true } });
  const photoOf = (id: string, kind: string) => photoCounts.find((c) => c.attemptId === id && c.kind === kind)?._count._all ?? 0;
  return attempts.map((a) => ({
    id: a.id,
    applicationId: a.applicationId,
    name: a.application.membership.user.fullName,
    status: a.status,
    startedAt: a.startedAt,
    submittedAt: a.submittedAt,
    score: a.score,
    maxScore: a.maxScore,
    percent: a.percent,
    flags: a.events.reduce<Record<string, number>>((n, e) => ({ ...n, [e.kind]: (n[e.kind] ?? 0) + 1 }), {}),
    events: a.events,
    photos: a.captureConsentAt ? { camera: photoOf(a.id, 'CAMERA'), screen: photoOf(a.id, 'SCREEN') } : null,
    holdEvidence: a.holdEvidence,
  }));
}

// ───────────────────────── Company ─────────────────────────

async function grantedDrive(rc: RecruiterContext, driveId: string) {
  const d = await companyDrive(rc, driveId);
  if (!d.delegation) throw forbidden('The placement office has not given your company access to run this drive');
  return d;
}

async function grantedStage(rc: RecruiterContext, driveId: string, stageId: string) {
  const d = await grantedDrive(rc, driveId);
  if (!(await prisma.recruitmentStage.findFirst({ where: { id: stageId, driveId } }))) throw notFound('Round');
  return d;
}

/** The company sees its own test in full, and results only for candidates it was given. */
export async function companyGet(rc: RecruiterContext, driveId: string, stageId: string) {
  await grantedStage(rc, driveId, stageId);
  const t = await prisma.companyTest.findFirst({ where: { stageId, companyId: rc.companyId } });
  return { test: t, results: t ? await results(t.id) : [] };
}

export async function companySave(rc: RecruiterContext, driveId: string, stageId: string, input: z.infer<typeof testBody>) {
  await grantedStage(rc, driveId, stageId);
  const existing = await prisma.companyTest.findUnique({ where: { stageId }, include: { _count: { select: { attempts: true } } } });
  if (existing?._count.attempts) throw conflict('Students have already started this test, so it can’t be changed');
  const questions = input.questions.map((q) => {
    const options = q.options.map((o) => ({ id: randomToken(8), text: o.text, correct: o.correct }));
    const answer = q.type === 'NUMERIC' ? { value: q.value, tolerance: 0 } : q.type === 'SHORT_TEXT' ? { accepted: q.accepted, caseSensitive: false } : { optionIds: options.filter((o) => o.correct).map((o) => o.id) };
    return { id: randomToken(8), type: q.type, prompt: q.prompt, options: options.map(({ id: oid, text }) => ({ id: oid, text })), answer, marks: q.marks, negativeMarks: q.negativeMarks };
  });
  const data = {
    level: input.level, title: input.title, instructions: input.instructions ?? null, durationMinutes: input.durationMinutes, opensAt: input.opensAt, closesAt: input.closesAt,
    questions: questions as unknown as Prisma.InputJsonValue,
    // Any change has to be approved again.
    status: 'DRAFT', decisionNote: null, decidedById: null,
  };
  const t = await prisma.companyTest.upsert({ where: { stageId }, create: { ...data, stageId, driveId, companyId: rc.companyId, organizationId: rc.organizationId }, update: data });
  await audit({ action: 'company_drive.test_saved', entityType: 'CompanyTest', entityId: t.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId, questions: questions.length } });
  return { id: t.id, status: t.status };
}

export async function companySubmit(rc: RecruiterContext, driveId: string, stageId: string) {
  await grantedStage(rc, driveId, stageId);
  const moved = await prisma.companyTest.updateMany({ where: { stageId, companyId: rc.companyId, status: 'DRAFT' }, data: { status: 'SUBMITTED', decisionNote: null } });
  if (!moved.count) throw conflict('Save the test as a draft before sending it for approval');
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'drive.test_review', title: `${rc.companyName} sent a test for approval`, link: `/app/org/${rc.organizationId}/drives/${driveId}` });
  return { status: 'SUBMITTED' };
}

// ───────────────────────── Placement office ─────────────────────────

export async function staffTest(ctx: OrgContext, testId: string) {
  assertStaff(ctx);
  if (!(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  const t = await prisma.companyTest.findFirst({ where: { id: testId, organizationId: ctx.organizationId, drive: { deletedAt: null } } });
  if (!t) throw notFound('Test');
  await loadDrive(ctx, t.driveId);
  return t;
}

export async function staffList(ctx: OrgContext, driveId: string, search?: string) {
  assertStaff(ctx);
  if (!(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  await loadDrive(ctx, driveId);
  const tests = await prisma.companyTest.findMany({ where: { driveId, status: { not: 'DRAFT' } }, include: { exemptions: { select: { applicationId: true, reason: true } } } });
  const stages = await prisma.recruitmentStage.findMany({ where: { driveId }, select: { id: true, name: true } });
  // For a STANDARD test the office can let a candidate sit it without photos. A round can hold thousands of
  // candidates, so only the first 100 matching the search are sent, with the total.
  const waitingWhere = (stageId: string): Prisma.DriveApplicationWhereInput => ({
    driveId, currentStageId: stageId, status: { in: ['APPLIED', 'IN_PROCESS'] }, releasedToRecruiterAt: { not: null },
    ...(search && { membership: { user: { fullName: { contains: search, mode: 'insensitive' } } } }),
  });
  return {
    items: await Promise.all(tests.map(async (t) => {
      const standard = t.level === 'STANDARD';
      const [rows, candidateCount] = standard
        ? await Promise.all([
            prisma.driveApplication.findMany({ where: waitingWhere(t.stageId), select: { id: true, membership: { select: { user: { select: { fullName: true } } } } }, orderBy: [{ membership: { user: { fullName: 'asc' } } }, { id: 'asc' }], take: 100 }),
            prisma.driveApplication.count({ where: waitingWhere(t.stageId) }),
          ])
        : [[], 0];
      return {
        ...t,
        stageName: stages.find((s) => s.id === t.stageId)?.name ?? '',
        results: await results(t.id),
        candidates: rows.map((a) => ({ applicationId: a.id, name: a.membership.user.fullName })),
        candidateCount,
      };
    })),
  };
}

export async function decide(ctx: OrgContext, testId: string, input: z.infer<typeof decisionBody>, req: Request) {
  const t = await staffTest(ctx, testId);
  if (!input.approve && !input.note) throw badRequest('Say why the test is being sent back');
  const moved = await prisma.companyTest.updateMany({ where: { id: t.id, status: 'SUBMITTED' }, data: { status: input.approve ? 'APPROVED' : 'DRAFT', decisionNote: input.approve ? null : input.note, decidedById: ctx.userId } });
  if (!moved.count) throw conflict('This test is not waiting for approval');
  if (input.approve) {
    const apps = await prisma.driveApplication.findMany({ where: { driveId: t.driveId, currentStageId: t.stageId, status: { in: ['APPLIED', 'IN_PROCESS'] }, releasedToRecruiterAt: { not: null } }, select: { membership: { select: { userId: true } } } });
    await notify({ userIds: apps.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'drive.test', title: `Online test: ${t.title}`, body: 'Check the time window and rules before you start.', link: `/app/org/${ctx.organizationId}/opportunities/${t.driveId}` });
  }
  await audit({ action: input.approve ? 'company_drive.test_approved' : 'company_drive.test_returned', entityType: 'CompanyTest', entityId: t.id, organizationId: ctx.organizationId, req });
  return { ok: true };
}

/** A fresh chance after a genuine problem. The earlier answers and events are removed. */
export async function allowRetake(ctx: OrgContext, testId: string, attemptId: string, req: Request) {
  const t = await staffTest(ctx, testId);
  if (await prisma.companyTestAttempt.count({ where: { id: attemptId, testId: t.id, holdEvidence: true } })) throw conflict('Release the hold on this attempt’s photos first');
  const gone = await prisma.companyTestAttempt.deleteMany({ where: { id: attemptId, testId: t.id } });
  if (!gone.count) throw notFound('Attempt');
  await audit({ action: 'company_drive.test_retake_allowed', entityType: 'CompanyTest', entityId: t.id, organizationId: ctx.organizationId, metadata: { attemptId }, req });
  return { ok: true };
}

// ───────────────────────── Student ─────────────────────────

/** The test, only if this student is one of the released candidates waiting at its round. */
async function studentTest(ctx: OrgContext, testId: string) {
  if (ctx.userType !== 'STUDENT_ALUMNI' || !ctx.permissions.has('placement.application.apply')) throw forbidden();
  if (!(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  const test = await prisma.companyTest.findFirst({ where: { id: testId, organizationId: ctx.organizationId, status: 'APPROVED', drive: { deletedAt: null, delegation: { isNot: null } } } });
  const app = test && (await prisma.driveApplication.findFirst({ where: { driveId: test.driveId, membershipId: ctx.membershipId, releasedToRecruiterAt: { not: null }, status: { not: 'WITHDRAWN' } } }));
  if (!test || !app) throw notFound('Test');
  const attempt = await prisma.companyTestAttempt.findUnique({ where: { testId_applicationId: { testId, applicationId: app.id } } });
  const eligible = app.currentStageId === test.stageId && ['APPLIED', 'IN_PROCESS'].includes(app.status);
  if (!attempt && !eligible) throw notFound('Test');
  const capture = test.level === 'STANDARD' && !(await prisma.companyTestExemption.findUnique({ where: { testId_applicationId: { testId, applicationId: app.id } } }));
  return { test, app, attempt, eligible, capture };
}

const summary = (t: { id: string; title: string; instructions: string | null; durationMinutes: number; opensAt: Date; closesAt: Date; questions: Prisma.JsonValue }, attempt: { status: string } | null, capture: boolean) => ({
  capture,
  id: t.id, title: t.title, instructions: t.instructions, durationMinutes: t.durationMinutes, opensAt: t.opensAt, closesAt: t.closesAt,
  questionCount: questionsOf(t).length,
  state: attempt ? (attempt.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'SUBMITTED') : t.opensAt > new Date() ? 'UPCOMING' : t.closesAt <= new Date() ? 'MISSED' : 'OPEN',
});

export async function studentList(ctx: OrgContext, driveId: string) {
  if (ctx.userType !== 'STUDENT_ALUMNI' || !(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  const tests = await prisma.companyTest.findMany({ where: { driveId, organizationId: ctx.organizationId, status: 'APPROVED' }, select: { id: true } });
  const items = [];
  for (const { id: testId } of tests) {
    try {
      const { test, attempt, capture } = await studentTest(ctx, testId);
      items.push(summary(test, attempt, capture));
    } catch { /* not for this student */ }
  }
  return { items };
}

export async function studentGet(ctx: OrgContext, testId: string) {
  const { test, attempt, capture } = await studentTest(ctx, testId);
  return summary(test, attempt, capture);
}

/** Start, or take over from another window. Either way only the newest session key works. */
export async function start(ctx: OrgContext, testId: string, captureConsent = false) {
  const { test, app, attempt, eligible, capture } = await studentTest(ctx, testId);
  if (capture && !captureConsent) throw badRequest('Agree to the camera and screen photos to take this test, or ask the placement office for a supervised alternative');
  const captureConsentAt = capture ? new Date() : null;
  const now = new Date();
  const sessionKey = randomToken(24);
  let current = attempt;
  if (current && (current.status !== 'IN_PROGRESS' || current.deadlineAt.getTime() + GRACE_MS <= now.getTime())) {
    await finalise(current.id, 'AUTO_SUBMITTED');
    throw conflict('This test has already been submitted');
  }
  if (current) {
    await prisma.companyTestAttempt.update({ where: { id: current.id }, data: { sessionKey, captureConsentAt, events: { create: { kind: 'REOPENED' } } } });
  } else {
    if (!eligible || test.opensAt > now) throw conflict('This test is not open yet');
    if (test.closesAt <= now) throw conflict('This test has closed');
    const paper: PaperEntry[] = shuffle(questionsOf(test)).map((q) => ({ questionId: q.id, marks: q.marks, negativeMarks: q.negativeMarks, optionOrder: shuffle(q.options.map((o) => o.id)) }));
    const deadlineAt = new Date(Math.min(now.getTime() + test.durationMinutes * 60_000, test.closesAt.getTime()));
    try {
      current = await prisma.companyTestAttempt.create({ data: { testId, applicationId: app.id, sessionKey, deadlineAt, captureConsentAt, paper: paper as unknown as Prisma.InputJsonValue } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw conflict('The test was just opened in another window');
      throw e;
    }
  }
  const byId = new Map(questionsOf(test).map((q) => [q.id, q]));
  const answers = await prisma.companyTestAnswer.findMany({ where: { attemptId: current!.id } });
  return {
    sessionKey,
    title: test.title,
    capture,
    deadlineAt: current!.deadlineAt,
    serverNow: now,
    questions: (current!.paper as unknown as PaperEntry[]).map((p) => ({ ...publicQuestion(byId.get(p.questionId)!, p), response: answers.find((a) => a.questionId === p.questionId)?.response ?? null })),
  };
}

/** The caller's running attempt, refusing an old window and closing it if time is up. */
export async function running(ctx: OrgContext, testId: string, sessionKey: string) {
  const { test, attempt } = await studentTest(ctx, testId);
  if (!attempt || attempt.status !== 'IN_PROGRESS') throw conflict('This test has already been submitted');
  if (attempt.sessionKey !== sessionKey) throw conflict('This test was opened in another window. Continue there.');
  if (attempt.deadlineAt.getTime() + GRACE_MS <= Date.now()) {
    await finalise(attempt.id, 'AUTO_SUBMITTED');
    throw conflict('Time is up. Your test was submitted.');
  }
  return { test, attempt };
}

export async function answer(ctx: OrgContext, testId: string, input: z.infer<typeof answerBody>) {
  const { test, attempt } = await running(ctx, testId, input.sessionKey);
  const q = questionsOf(test).find((x) => x.id === input.questionId);
  if (!q) throw notFound('Question');
  const where = { attemptId_questionId: { attemptId: attempt.id, questionId: q.id } };
  if (input.response == null) {
    await prisma.companyTestAnswer.deleteMany({ where: { attemptId: attempt.id, questionId: q.id } });
    return { saved: true };
  }
  const clean = cleanResponse(q, input.response);
  if (!clean.ok) throw badRequest(clean.error);
  const response = clean.value as Prisma.InputJsonValue;
  await prisma.companyTestAnswer.upsert({ where, create: { attemptId: attempt.id, questionId: q.id, response }, update: { response } });
  return { saved: true };
}

export async function event(ctx: OrgContext, testId: string, input: z.infer<typeof eventBody>) {
  const { attempt } = await running(ctx, testId, input.sessionKey);
  if ((await prisma.companyTestEvent.count({ where: { attemptId: attempt.id } })) < MAX_EVENTS) await prisma.companyTestEvent.create({ data: { attemptId: attempt.id, kind: input.kind } });
  return { ok: true };
}

export async function submit(ctx: OrgContext, testId: string, sessionKey: string) {
  const { attempt } = await running(ctx, testId, sessionKey);
  await finalise(attempt.id, 'SUBMITTED');
  // Scores are not returned: students learn the outcome when the office publishes the round.
  return { submitted: true };
}
