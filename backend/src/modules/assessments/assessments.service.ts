/**
 * Assessments: definition (assessment.manage), student attempts (assessment.attempt) with a
 * server-enforced timer and frozen per-attempt papers, grading (auto / manual / external code
 * sandbox), and results & analytics (assessment.results.read, scoped to the caller's students).
 */
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged, toSkipTake } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { jobs } from '../../services/jobs/index.js';
import { logger } from '../../config/logger.js';
import { sandbox } from '../../services/sandbox/index.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { inAudience, isStaff, orgWide } from '../learning/common.js';
import { onAssessmentGraded } from '../learning/paths.service.js';
import { onAssessmentGradedForTasks } from '../learning/tasks.service.js';
import {
  cleanResponse,
  codingMarks,
  gradeAnswer,
  publicQuestion,
  revealAnswer,
  round2,
  shuffle,
  totals,
  type CodingAnswer,
  type PaperEntry,
  type QuestionOption,
} from './grading.js';
import type * as s from './assessments.schemas.js';

/** Grace period for answers sent just as the timer expires (network latency). */
const GRACE_MS = 5000;
export const CODE_JOB = 'assessment.code.evaluate';
const attemptLink = (orgId: string, assessmentId: string, attemptId: string) => `/app/org/${orgId}/assessments/${assessmentId}/attempts/${attemptId}`;

type Assessment = Prisma.AssessmentGetPayload<object>;
interface RandomRule { category: string; difficulty?: string | null; topic?: string | null; count: number; marks?: number | null }

// ───────────────────────── Access ─────────────────────────

async function loadAssessment(ctx: OrgContext, id: string) {
  const a = await prisma.assessment.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!a) throw notFound('Assessment');
  return a;
}
function canEdit(ctx: OrgContext, a: { createdById: string }) {
  if (!ctx.permissions.has('assessment.manage')) return false;
  return a.createdById === ctx.membershipId || orgWide(ctx, 'assessment.manage');
}
async function editable(ctx: OrgContext, id: string) {
  const a = await loadAssessment(ctx, id);
  if (!canEdit(ctx, a)) throw forbidden('Only the creator or an organization-wide assessment manager can change this assessment');
  return a;
}
const isStaffReader = (ctx: OrgContext) => isStaff(ctx) && (ctx.permissions.has('assessment.manage') || ctx.permissions.has('assessment.results.read'));

/** Scope over students for results: union of results.read and manage scopes. */
function resultsScope(ctx: OrgContext): Prisma.OrganizationMembershipWhereInput | null {
  const parts = ['assessment.results.read', 'assessment.manage'].map((k) => membershipScopeWhere(ctx, k)).filter(Boolean) as Prisma.OrganizationMembershipWhereInput[];
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0]! : { OR: parts };
}

/**
 * A student may take an assessment that is in their audience, or that they reach through a task
 * assigned to them or a programme they are enrolled in.
 */
async function studentCanAccess(ctx: OrgContext, a: Assessment) {
  if (inAudience(a, ctx)) return true;
  const [task, item] = await Promise.all([
    prisma.taskAssignee.count({ where: { membershipId: ctx.membershipId, status: { not: 'EXCUSED' }, task: { assessmentId: a.id, status: { not: 'CANCELLED' } } } }),
    prisma.learningItem.count({ where: { assessmentId: a.id, module: { path: { status: 'PUBLISHED', deletedAt: null, enrollments: { some: { membershipId: ctx.membershipId } } } } } }),
  ]);
  return task + item > 0;
}
async function studentAssessment(ctx: OrgContext, id: string) {
  const a = await loadAssessment(ctx, id);
  if (a.status === 'DRAFT' || !(await studentCanAccess(ctx, a))) throw notFound('Assessment');
  return a;
}

const isOpen = (a: Assessment, now = new Date()) =>
  a.status === 'PUBLISHED' && (!a.availableFrom || a.availableFrom <= now) && (!a.availableUntil || a.availableUntil > now);
const isClosed = (a: Assessment, now = new Date()) => a.status === 'CLOSED' || Boolean(a.availableUntil && a.availableUntil <= now);

export function resultsVisible(a: Pick<Assessment, 'resultVisibility' | 'status' | 'availableUntil'>, now = new Date()) {
  if (a.resultVisibility === 'HIDDEN') return false;
  if (a.resultVisibility === 'AFTER_CLOSE') return a.status === 'CLOSED' || Boolean(a.availableUntil && a.availableUntil <= now);
  return true;
}
/** Correct answers are revealed only when results are visible and the student can no longer retake for credit. */
export function answersVisible(a: Assessment, attemptsUsed: number, now = new Date()) {
  if (!a.showAnswers || !resultsVisible(a, now)) return false;
  return a.kind === 'PRACTICE' || isClosed(a, now) || (a.maxAttempts !== null && attemptsUsed >= a.maxAttempts);
}

function questionCount(a: Assessment & { _count?: { questions: number } }) {
  if (a.selection === 'RANDOM') return (a.randomRules as unknown as RandomRule[]).reduce((n, r) => n + r.count, 0);
  return a._count?.questions ?? 0;
}

// ───────────────────────── Definition (staff) ─────────────────────────

async function assertCompany(ctx: OrgContext, companyId: string | null | undefined) {
  if (!companyId) return;
  if (!(await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId }, select: { id: true } }))) throw notFound('Company');
}
async function assertAudience(ctx: OrgContext, departmentIds?: string[], batchIds?: string[]) {
  if (departmentIds?.length && (await prisma.department.count({ where: { id: { in: departmentIds }, organizationId: ctx.organizationId } })) !== new Set(departmentIds).size) throw notFound('Department');
  if (batchIds?.length && (await prisma.batch.count({ where: { id: { in: batchIds }, organizationId: ctx.organizationId } })) !== new Set(batchIds).size) throw notFound('Batch');
}

export async function listAssessments(ctx: OrgContext, q: z.infer<typeof s.assessmentListQuery>) {
  const now = new Date();
  if (isStaffReader(ctx)) {
    const where: Prisma.AssessmentWhereInput = {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(q.status && { status: q.status }),
      ...(q.kind && { kind: q.kind }),
      ...(q.q && { title: { contains: q.q, mode: 'insensitive' } }),
      // Drafts are visible only to people who can edit them.
      ...(!orgWide(ctx, 'assessment.manage') && { OR: [{ status: { not: 'DRAFT' } }, { createdById: ctx.membershipId }] }),
    };
    const [items, total] = await Promise.all([
      prisma.assessment.findMany({ where, orderBy: { createdAt: q.order }, ...toSkipTake(q), include: { _count: { select: { questions: true, attempts: true } } } }),
      prisma.assessment.count({ where }),
    ]);
    return paged(
      items.map((a) => ({
        id: a.id, title: a.title, kind: a.kind, status: a.status, durationMinutes: a.durationMinutes, availableFrom: a.availableFrom, availableUntil: a.availableUntil,
        maxAttempts: a.maxAttempts, selection: a.selection, questionCount: questionCount(a), attemptCount: a._count.attempts, canEdit: canEdit(ctx, a), createdAt: a.createdAt,
      })),
      total,
      q,
    );
  }
  // Student: published/closed assessments in their audience or reachable via tasks/programmes.
  const where: Prisma.AssessmentWhereInput = {
    organizationId: ctx.organizationId,
    deletedAt: null,
    status: q.status && q.status !== 'DRAFT' ? q.status : { in: ['PUBLISHED', 'CLOSED'] },
    ...(q.kind && { kind: q.kind }),
    ...(q.q && { title: { contains: q.q, mode: 'insensitive' } }),
    OR: [
      {
        AND: [
          { OR: [{ departmentIds: { isEmpty: true } }, ...(ctx.departmentId ? [{ departmentIds: { has: ctx.departmentId } }] : [])] },
          { OR: [{ batchIds: { isEmpty: true } }, ...(ctx.batchId ? [{ batchIds: { has: ctx.batchId } }] : [])] },
        ],
      },
      { tasks: { some: { status: { not: 'CANCELLED' }, assignees: { some: { membershipId: ctx.membershipId, status: { not: 'EXCUSED' } } } } } },
      { items: { some: { module: { path: { status: 'PUBLISHED', deletedAt: null, enrollments: { some: { membershipId: ctx.membershipId } } } } } } },
    ],
  };
  const [items, total] = await Promise.all([
    prisma.assessment.findMany({ where, orderBy: { createdAt: q.order }, ...toSkipTake(q), include: { _count: { select: { questions: true } } } }),
    prisma.assessment.count({ where }),
  ]);
  const attempts = await prisma.assessmentAttempt.findMany({
    where: { membershipId: ctx.membershipId, assessmentId: { in: items.map((a) => a.id) } },
    select: { id: true, assessmentId: true, status: true, percent: true, pendingReview: true },
  });
  return paged(
    items.map((a) => {
      const mine = attempts.filter((t) => t.assessmentId === a.id);
      const done = mine.filter((t) => t.status !== 'IN_PROGRESS');
      const visible = resultsVisible(a, now);
      const best = visible ? done.filter((t) => t.pendingReview === 0 && t.percent !== null).reduce<number | null>((m, t) => (m === null || t.percent! > m ? t.percent! : m), null) : null;
      return {
        id: a.id, title: a.title, description: a.description, kind: a.kind, status: a.status, durationMinutes: a.durationMinutes, availableFrom: a.availableFrom,
        availableUntil: a.availableUntil, maxAttempts: a.maxAttempts, passPercent: a.passPercent, questionCount: questionCount(a), open: isOpen(a, now),
        attemptsUsed: mine.length, inProgressAttemptId: mine.find((t) => t.status === 'IN_PROGRESS')?.id ?? null, bestPercent: best,
      };
    }),
    total,
    q,
  );
}

export async function getAssessment(ctx: OrgContext, id: string) {
  if (!isStaffReader(ctx)) return studentOverview(ctx, id);
  const a = await loadAssessment(ctx, id);
  if (a.status === 'DRAFT' && !canEdit(ctx, a)) throw notFound('Assessment');
  const questions = await prisma.assessmentQuestion.findMany({
    where: { assessmentId: id },
    orderBy: { position: 'asc' },
    include: { question: { select: { id: true, type: true, prompt: true, category: true, topic: true, difficulty: true, marks: true, negativeMarks: true, archivedAt: true } } },
  });
  const [attemptCount, company] = await Promise.all([
    prisma.assessmentAttempt.count({ where: { assessmentId: id } }),
    a.companyId ? prisma.company.findUnique({ where: { id: a.companyId }, select: { id: true, name: true } }) : null,
  ]);
  return {
    ...a,
    company,
    questions: questions.map((q) => ({ ...q.question, marks: q.marks ?? q.question.marks, position: q.position })),
    questionCount: a.selection === 'RANDOM' ? questionCount(a) : questions.length,
    attemptCount,
    canEdit: canEdit(ctx, a),
    canGrade: ctx.permissions.has('assessment.manage'),
    sandbox: { enabled: sandbox.enabled },
  };
}

async function studentOverview(ctx: OrgContext, id: string) {
  const a = await studentAssessment(ctx, id);
  const now = new Date();
  const [count, attempts] = await Promise.all([
    a.selection === 'FIXED' ? prisma.assessmentQuestion.count({ where: { assessmentId: id } }) : Promise.resolve(questionCount(a)),
    prisma.assessmentAttempt.findMany({ where: { assessmentId: id, membershipId: ctx.membershipId }, orderBy: { attemptNumber: 'desc' } }),
  ]);
  const visible = resultsVisible(a, now);
  return {
    id: a.id, title: a.title, description: a.description, kind: a.kind, status: a.status, durationMinutes: a.durationMinutes, availableFrom: a.availableFrom,
    availableUntil: a.availableUntil, maxAttempts: a.maxAttempts, passPercent: a.passPercent, questionCount: count, open: isOpen(a, now),
    resultVisibility: a.resultVisibility, attemptsUsed: attempts.length,
    canStart: isOpen(a, now) && (attempts.some((t) => t.status === 'IN_PROGRESS') || a.maxAttempts === null || attempts.length < a.maxAttempts),
    attempts: attempts.map((t) => ({
      id: t.id, attemptNumber: t.attemptNumber, status: t.status, startedAt: t.startedAt, submittedAt: t.submittedAt, deadlineAt: t.deadlineAt,
      ...(visible ? { score: t.score, maxScore: t.maxScore, percent: t.percent, passed: t.passed, pendingReview: t.pendingReview } : {}),
    })),
  };
}

export async function createAssessment(ctx: OrgContext, body: z.infer<typeof s.assessmentBody>, req: Request) {
  await assertCompany(ctx, body.companyId);
  await assertAudience(ctx, body.departmentIds, body.batchIds);
  const a = await prisma.assessment.create({
    data: {
      organizationId: ctx.organizationId,
      createdById: ctx.membershipId,
      title: body.title,
      description: body.description ?? null,
      kind: body.kind,
      companyId: body.companyId ?? null,
      durationMinutes: body.durationMinutes ?? null,
      availableFrom: body.availableFrom ?? null,
      availableUntil: body.availableUntil ?? null,
      maxAttempts: body.maxAttempts ?? null,
      shuffleQuestions: body.shuffleQuestions,
      shuffleOptions: body.shuffleOptions,
      passPercent: body.passPercent ?? null,
      resultVisibility: body.resultVisibility,
      showAnswers: body.showAnswers,
      selection: body.selection,
      randomRules: body.randomRules as Prisma.InputJsonValue,
      departmentIds: body.departmentIds,
      batchIds: body.batchIds,
    },
  });
  await audit({ action: 'assessment.create', entityType: 'Assessment', entityId: a.id, organizationId: ctx.organizationId, req });
  return a;
}

export async function updateAssessment(ctx: OrgContext, id: string, body: z.infer<typeof s.updateAssessmentBody>) {
  const a = await editable(ctx, id);
  if (body.companyId !== undefined) await assertCompany(ctx, body.companyId);
  await assertAudience(ctx, body.departmentIds, body.batchIds);
  const from = body.availableFrom !== undefined ? body.availableFrom : a.availableFrom;
  const until = body.availableUntil !== undefined ? body.availableUntil : a.availableUntil;
  if (from && until && from >= until) throw badRequest('Closing time must be after the opening time');
  const { randomRules, ...rest } = body;
  return prisma.assessment.update({ where: { id }, data: { ...rest, ...(randomRules !== undefined && { randomRules: randomRules as Prisma.InputJsonValue }) } });
}

/** Replace the fixed question list (order = position). */
export async function setQuestions(ctx: OrgContext, id: string, body: z.infer<typeof s.assessmentQuestionsBody>) {
  await editable(ctx, id);
  const ids = body.questions.map((q) => q.questionId);
  if (new Set(ids).size !== ids.length) throw badRequest('A question appears twice');
  const found = await prisma.question.count({ where: { id: { in: ids }, organizationId: ctx.organizationId } });
  if (found !== ids.length) throw notFound('Question');
  await prisma.$transaction([
    prisma.assessmentQuestion.deleteMany({ where: { assessmentId: id } }),
    prisma.assessmentQuestion.createMany({ data: body.questions.map((q, i) => ({ assessmentId: id, questionId: q.questionId, position: i, marks: q.marks ?? null })) }),
  ]);
  return getAssessment(ctx, id);
}

/** Draws per rule, never repeating a question across rules. Throws when the bank is too small. */
async function drawRandom(organizationId: string, rules: RandomRule[]) {
  const taken = new Set<string>();
  const out: { id: string; marks: number | null }[] = [];
  for (const r of rules) {
    const pool = await prisma.question.findMany({
      where: {
        organizationId,
        archivedAt: null,
        // AI-drafted questions need a human review before they can reach students
        OR: [{ aiGenerated: false }, { reviewedAt: { not: null } }],
        category: r.category,
        ...(r.difficulty && { difficulty: r.difficulty }),
        ...(r.topic && { topic: { equals: r.topic, mode: 'insensitive' } }),
      },
      select: { id: true },
    });
    const free = pool.filter((p) => !taken.has(p.id));
    if (free.length < r.count) {
      const label = [r.category, r.difficulty, r.topic].filter(Boolean).join(' / ');
      throw conflict(`The question bank has only ${free.length} unused question(s) for ${label}; the rule needs ${r.count}`);
    }
    for (const p of shuffle(free).slice(0, r.count)) {
      taken.add(p.id);
      out.push({ id: p.id, marks: r.marks ?? null });
    }
  }
  return out;
}

export async function setStatus(ctx: OrgContext, id: string, status: 'DRAFT' | 'PUBLISHED' | 'CLOSED', req: Request) {
  const a = await editable(ctx, id);
  if (status === a.status) return a;
  if (status === 'PUBLISHED') {
    if (a.selection === 'FIXED') {
      if (!(await prisma.assessmentQuestion.count({ where: { assessmentId: id } }))) throw conflict('Add at least one question before publishing');
      const unreviewed = await prisma.assessmentQuestion.count({ where: { assessmentId: id, question: { aiGenerated: true, reviewedAt: null } } });
      if (unreviewed) throw conflict(`${unreviewed} AI-drafted question${unreviewed === 1 ? ' has' : 's have'} not been reviewed yet. Open each one in the question bank and mark it reviewed before publishing.`);
    } else {
      const rules = a.randomRules as unknown as RandomRule[];
      if (!rules.length) throw conflict('Add at least one random selection rule before publishing');
      await drawRandom(ctx.organizationId, rules); // validates the bank can satisfy every rule
    }
  }
  if (status === 'DRAFT' && (await prisma.assessmentAttempt.count({ where: { assessmentId: id } }))) {
    throw conflict('Students have already attempted this assessment; close it instead of moving it back to draft');
  }
  const updated = await prisma.assessment.update({ where: { id }, data: { status, ...(status === 'PUBLISHED' && !a.publishedAt && { publishedAt: new Date() }) } });
  if (status === 'CLOSED') await finaliseExpired({ assessmentId: id, force: true });
  await audit({ action: `assessment.status.${status.toLowerCase()}`, entityType: 'Assessment', entityId: id, organizationId: ctx.organizationId, req });
  return updated;
}

export async function deleteAssessment(ctx: OrgContext, id: string, req: Request) {
  await editable(ctx, id);
  const [attempts, items, tasks] = await Promise.all([
    prisma.assessmentAttempt.count({ where: { assessmentId: id } }),
    prisma.learningItem.count({ where: { assessmentId: id } }),
    prisma.task.count({ where: { assessmentId: id } }),
  ]);
  if (attempts) throw conflict('This assessment has attempts; close it instead of deleting it');
  if (items || tasks) throw conflict('This assessment is linked from a learning programme or task; remove those links first');
  await prisma.assessment.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit({ action: 'assessment.delete', entityType: 'Assessment', entityId: id, organizationId: ctx.organizationId, req });
}

// ───────────────────────── Attempts (student) ─────────────────────────

export async function startAttempt(ctx: OrgContext, id: string) {
  const a = await studentAssessment(ctx, id);
  const now = new Date();
  const current = await prisma.assessmentAttempt.findFirst({ where: { assessmentId: id, membershipId: ctx.membershipId, status: 'IN_PROGRESS' } });
  if (current) {
    if (!current.deadlineAt || current.deadlineAt.getTime() + GRACE_MS > now.getTime()) return { id: current.id, resumed: true };
    await finalise(current.id, 'AUTO_SUBMITTED');
  }
  if (!isOpen(a, now)) throw conflict(a.availableFrom && a.availableFrom > now ? 'This assessment has not opened yet' : 'This assessment is closed');
  const used = await prisma.assessmentAttempt.count({ where: { assessmentId: id, membershipId: ctx.membershipId } });
  if (a.maxAttempts !== null && used >= a.maxAttempts) throw conflict('You have used all your attempts for this assessment');

  // Freeze the paper for this attempt.
  let picks: { id: string; marks: number | null }[];
  if (a.selection === 'RANDOM') picks = await drawRandom(ctx.organizationId, a.randomRules as unknown as RandomRule[]);
  else {
    const rows = await prisma.assessmentQuestion.findMany({ where: { assessmentId: id }, orderBy: { position: 'asc' }, select: { questionId: true, marks: true } });
    picks = rows.map((r) => ({ id: r.questionId, marks: r.marks }));
  }
  if (!picks.length) throw conflict('This assessment has no questions yet');
  if (a.shuffleQuestions) picks = shuffle(picks);
  const qs = await prisma.question.findMany({ where: { id: { in: picks.map((p) => p.id) } }, select: { id: true, type: true, options: true, marks: true, negativeMarks: true } });
  const byId = new Map(qs.map((q) => [q.id, q]));
  const paper: PaperEntry[] = picks.map((p) => {
    const q = byId.get(p.id)!;
    const ids = (q.options as unknown as QuestionOption[]).map((o) => o.id);
    return { questionId: q.id, marks: p.marks ?? q.marks, negativeMarks: q.negativeMarks, optionOrder: a.shuffleOptions ? shuffle(ids) : ids };
  });
  let deadlineAt: Date | null = a.durationMinutes ? new Date(now.getTime() + a.durationMinutes * 60_000) : null;
  if (a.availableUntil && (!deadlineAt || a.availableUntil < deadlineAt)) deadlineAt = a.availableUntil;
  try {
    const attempt = await prisma.assessmentAttempt.create({
      data: {
        organizationId: ctx.organizationId,
        assessmentId: id,
        membershipId: ctx.membershipId,
        attemptNumber: used + 1,
        deadlineAt,
        paper: paper as unknown as Prisma.InputJsonValue,
        maxScore: round2(paper.reduce((n, p) => n + p.marks, 0)),
      },
    });
    return { id: attempt.id, resumed: false };
  } catch (e) {
    // Double-click / two tabs: the unique (assessment, member, attemptNumber) index wins the race.
    if ((e as { code?: string }).code === 'P2002') {
      const again = await prisma.assessmentAttempt.findFirst({ where: { assessmentId: id, membershipId: ctx.membershipId, status: 'IN_PROGRESS' } });
      if (again) return { id: again.id, resumed: true };
    }
    throw e;
  }
}

async function myAttempt(ctx: OrgContext, assessmentId: string, attemptId: string) {
  const t = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId, membershipId: ctx.membershipId, organizationId: ctx.organizationId } });
  if (!t) throw notFound('Attempt');
  return t;
}
const expired = (t: { deadlineAt: Date | null }, now = Date.now()) => Boolean(t.deadlineAt && t.deadlineAt.getTime() + GRACE_MS <= now);

export async function getAttempt(ctx: OrgContext, assessmentId: string, attemptId: string) {
  const a = await studentAssessment(ctx, assessmentId);
  let t = await myAttempt(ctx, assessmentId, attemptId);
  if (t.status === 'IN_PROGRESS' && expired(t)) {
    await finalise(t.id, 'AUTO_SUBMITTED');
    t = await myAttempt(ctx, assessmentId, attemptId);
  }
  const paper = t.paper as unknown as PaperEntry[];
  const [questions, answers] = await Promise.all([
    prisma.question.findMany({ where: { id: { in: paper.map((p) => p.questionId) } }, select: { id: true, type: true, prompt: true, options: true, answer: true, explanation: true } }),
    prisma.attemptAnswer.findMany({ where: { attemptId: t.id } }),
  ]);
  const qById = new Map(questions.map((q) => [q.id, q]));
  const aById = new Map(answers.map((x) => [x.questionId, x]));
  const header = {
    id: t.id, attemptNumber: t.attemptNumber, status: t.status, startedAt: t.startedAt, deadlineAt: t.deadlineAt, submittedAt: t.submittedAt, serverNow: new Date(),
    assessment: { id: a.id, title: a.title, kind: a.kind, durationMinutes: a.durationMinutes, passPercent: a.passPercent },
  };
  if (t.status === 'IN_PROGRESS') {
    return {
      ...header,
      questions: paper.map((p) => ({ ...publicQuestion(qById.get(p.questionId)!, p), response: aById.get(p.questionId)?.response ?? null })),
    };
  }
  const used = await prisma.assessmentAttempt.count({ where: { assessmentId, membershipId: ctx.membershipId } });
  const showResults = resultsVisible(a);
  const showAnswers = answersVisible(a, used);
  return {
    ...header,
    resultsVisible: showResults,
    answersVisible: showAnswers,
    ...(showResults && { score: t.score, maxScore: t.maxScore, percent: t.percent, passed: t.passed, pendingReview: t.pendingReview }),
    questions: paper.map((p) => {
      const q = qById.get(p.questionId)!;
      const ans = aById.get(p.questionId);
      return {
        ...publicQuestion(q, p),
        response: ans?.response ?? null,
        ...(showResults && {
          gradingState: ans?.gradingState ?? 'AUTO',
          isCorrect: ans ? ans.isCorrect : false,
          marksAwarded: ans ? ans.marksAwarded : 0,
          feedback: ans?.feedback ?? null,
          tests: q.type === 'CODING' ? studentTestView(ans?.details) : undefined,
        }),
        ...(showAnswers && { correctAnswer: revealAnswer(q), explanation: q.explanation }),
      };
    }),
  };
}

/** Sandbox results for the student: hidden cases show only pass/fail and status, never inputs or outputs. */
function studentTestView(details: unknown) {
  if (!details || typeof details !== 'object' || !Array.isArray((details as { results?: unknown }).results)) return undefined;
  return ((details as { results: { passed: boolean; status: string; hidden: boolean; timeMs: number | null; message?: string }[] }).results).map((r) => ({
    passed: r.passed, status: r.status, hidden: r.hidden, timeMs: r.timeMs, ...(r.hidden ? {} : { message: r.message }),
  }));
}

export async function saveAnswer(ctx: OrgContext, assessmentId: string, attemptId: string, questionId: string, response: unknown) {
  await studentAssessment(ctx, assessmentId);
  const t = await myAttempt(ctx, assessmentId, attemptId);
  if (t.status !== 'IN_PROGRESS') throw conflict('This attempt has already been submitted');
  if (expired(t)) {
    await finalise(t.id, 'AUTO_SUBMITTED');
    throw conflict('Time is up — your attempt was submitted automatically');
  }
  const entry = (t.paper as unknown as PaperEntry[]).find((p) => p.questionId === questionId);
  if (!entry) throw notFound('Question');
  if (response === null || response === undefined) {
    await prisma.attemptAnswer.deleteMany({ where: { attemptId, questionId } });
    return { saved: true };
  }
  const q = await prisma.question.findUniqueOrThrow({ where: { id: questionId }, select: { type: true, options: true, answer: true } });
  const clean = cleanResponse(q, response);
  if (!clean.ok) throw badRequest(clean.error);
  const value = clean.value as Prisma.InputJsonValue;
  await prisma.attemptAnswer.upsert({
    where: { attemptId_questionId: { attemptId, questionId } },
    create: { attemptId, questionId, response: value },
    update: { response: value, gradingState: 'AUTO', isCorrect: null, marksAwarded: null },
  });
  return { saved: true };
}

export async function submitAttempt(ctx: OrgContext, assessmentId: string, attemptId: string) {
  await studentAssessment(ctx, assessmentId);
  const t = await myAttempt(ctx, assessmentId, attemptId);
  if (t.status !== 'IN_PROGRESS') throw conflict('This attempt has already been submitted');
  await finalise(t.id, expired(t) ? 'AUTO_SUBMITTED' : 'SUBMITTED');
  return getAttempt(ctx, assessmentId, attemptId);
}

// ───────────────────────── Grading ─────────────────────────

/** Recompute an attempt's totals from its answers and propagate completion when fully graded. */
export async function recomputeAttempt(tx: Tx, attemptId: string) {
  const t = await tx.assessmentAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { assessment: { select: { passPercent: true, organizationId: true } } } });
  const answers = await tx.attemptAnswer.findMany({ where: { attemptId }, select: { questionId: true, marksAwarded: true, gradingState: true } });
  const r = totals(t.paper as unknown as PaperEntry[], answers);
  const passed = r.pending ? null : t.assessment.passPercent === null ? null : r.percent >= t.assessment.passPercent;
  await tx.assessmentAttempt.update({
    where: { id: attemptId },
    data: { score: r.score, maxScore: r.maxScore, percent: r.percent, pendingReview: r.pending, passed, gradedAt: r.pending ? null : new Date() },
  });
  if (!r.pending) {
    await onAssessmentGraded(tx, { organizationId: t.organizationId, assessmentId: t.assessmentId, membershipId: t.membershipId, passed });
    await onAssessmentGradedForTasks(tx, { assessmentId: t.assessmentId, membershipId: t.membershipId, percent: r.percent, pending: false });
  }
  return { ...r, passed };
}

/** Close an in-progress attempt and grade it. Idempotent: a second call is a no-op. */
export async function finalise(attemptId: string, status: 'SUBMITTED' | 'AUTO_SUBMITTED') {
  const sandboxAnswers = await prisma.$transaction(async (tx) => {
    const claimed = await tx.assessmentAttempt.updateMany({ where: { id: attemptId, status: 'IN_PROGRESS' }, data: { status, submittedAt: new Date() } });
    if (!claimed.count) return [];
    const t = await tx.assessmentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    const paper = t.paper as unknown as PaperEntry[];
    const [questions, answers] = await Promise.all([
      tx.question.findMany({ where: { id: { in: paper.map((p) => p.questionId) } }, select: { id: true, type: true, options: true, answer: true } }),
      tx.attemptAnswer.findMany({ where: { attemptId } }),
    ]);
    const qById = new Map(questions.map((q) => [q.id, q]));
    const queued: string[] = [];
    for (const ans of answers) {
      const entry = paper.find((p) => p.questionId === ans.questionId);
      const q = qById.get(ans.questionId);
      if (!entry || !q) continue;
      const g = gradeAnswer(q, ans.response, entry, sandbox.enabled);
      await tx.attemptAnswer.update({ where: { id: ans.id }, data: g });
      if (g.gradingState === 'PENDING_SANDBOX') queued.push(ans.id);
    }
    await recomputeAttempt(tx, attemptId);
    return queued;
  });
  for (const answerId of sandboxAnswers) {
    await jobs.enqueue(CODE_JOB, { answerId }, { maxAttempts: 3, dedupeKey: `code:${answerId}:${Date.now()}` });
  }
}

/** Auto-submit attempts whose timer ran out (called by the worker and before staff read results). */
export async function finaliseExpired(opts: { assessmentId?: string; force?: boolean } = {}) {
  const cutoff = new Date(Date.now() - GRACE_MS);
  const stale = await prisma.assessmentAttempt.findMany({
    where: { status: 'IN_PROGRESS', ...(opts.assessmentId && { assessmentId: opts.assessmentId }), ...(opts.force ? {} : { deadlineAt: { lte: cutoff } }) },
    select: { id: true },
    take: 500,
  });
  for (const s of stale) await finalise(s.id, 'AUTO_SUBMITTED');
  return stale.length;
}

/**
 * Job handler: run a coding answer against all test cases in the external sandbox.
 * After the last retry fails the answer falls back to manual grading.
 */
export async function evaluateCodingAnswer(payload: unknown, meta: { attempt: number }) {
  const { answerId } = payload as { answerId: string };
  const ans = await prisma.attemptAnswer.findUnique({ where: { id: answerId }, include: { question: true, attempt: true } });
  if (!ans || ans.gradingState !== 'PENDING_SANDBOX') return { skipped: true };
  const entry = (ans.attempt.paper as unknown as PaperEntry[]).find((p) => p.questionId === ans.questionId);
  const spec = ans.question.answer as unknown as CodingAnswer;
  const resp = ans.response as { language: string; code: string };
  try {
    if (!sandbox.enabled) throw new Error('No code sandbox is configured');
    const results = await sandbox.run(resp.language, resp.code, spec.testCases.map((c) => ({ input: c.input, expectedOutput: c.expectedOutput })));
    const detailed = results.map((r, i) => ({ ...r, hidden: spec.testCases[i]?.hidden ?? false }));
    const m = codingMarks(entry?.marks ?? ans.question.marks, results);
    await prisma.$transaction(async (tx) => {
      const upd = await tx.attemptAnswer.updateMany({
        where: { id: answerId, gradingState: 'PENDING_SANDBOX' },
        data: { gradingState: 'SANDBOX', marksAwarded: m.marksAwarded, isCorrect: m.isCorrect, details: { provider: sandbox.name, results: detailed } as Prisma.InputJsonValue },
      });
      if (upd.count) await recomputeAttempt(tx, ans.attemptId);
    });
    return { passed: results.filter((r) => r.passed).length, total: results.length };
  } catch (err) {
    if (meta.attempt < 3 && sandbox.enabled) throw err;
    logger.warn({ answerId, err }, 'Code sandbox failed; falling back to manual grading');
    await prisma.$transaction(async (tx) => {
      await tx.attemptAnswer.updateMany({
        where: { id: answerId, gradingState: 'PENDING_SANDBOX' },
        data: { gradingState: 'PENDING_MANUAL', details: { provider: sandbox.name, error: 'The code runner was unavailable; a staff member will grade this answer.' } },
      });
      await recomputeAttempt(tx, ans.attemptId);
    });
    return { fallback: 'manual' };
  }
}

// ───────────────────────── Results (staff) ─────────────────────────

async function scopedAttempt(ctx: OrgContext, assessmentId: string, attemptId: string) {
  const scope = resultsScope(ctx);
  if (!scope) throw forbidden();
  const t = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId, organizationId: ctx.organizationId, membership: scope } });
  if (!t) throw notFound('Attempt');
  return t;
}

export async function listResults(ctx: OrgContext, assessmentId: string, q: z.infer<typeof s.resultsQuery>) {
  await loadAssessment(ctx, assessmentId);
  const scope = resultsScope(ctx);
  if (!scope) throw forbidden();
  await finaliseExpired({ assessmentId });
  const where: Prisma.AssessmentAttemptWhereInput = {
    assessmentId,
    membership: { AND: [scope, ...(q.q ? [{ user: { OR: [{ fullName: { contains: q.q, mode: 'insensitive' as const } }, { email: { contains: q.q, mode: 'insensitive' as const } }] } }] : [])] },
    ...(q.status === 'IN_PROGRESS' && { status: 'IN_PROGRESS' }),
    ...(q.status === 'SUBMITTED' && { status: { not: 'IN_PROGRESS' }, pendingReview: 0 }),
    ...(q.status === 'PENDING' && { pendingReview: { gt: 0 } }),
  };
  const [items, total] = await Promise.all([
    prisma.assessmentAttempt.findMany({
      where,
      orderBy: { startedAt: q.order },
      ...toSkipTake(q),
      include: { membership: { select: { id: true, user: { select: { fullName: true, email: true } }, department: { select: { name: true } }, batch: { select: { name: true } } } } },
    }),
    prisma.assessmentAttempt.count({ where }),
  ]);
  return paged(
    items.map((t) => ({
      id: t.id, attemptNumber: t.attemptNumber, status: t.status, startedAt: t.startedAt, submittedAt: t.submittedAt, score: t.score, maxScore: t.maxScore,
      percent: t.percent, passed: t.passed, pendingReview: t.pendingReview,
      student: { membershipId: t.membership.id, fullName: t.membership.user.fullName, email: t.membership.user.email, department: t.membership.department?.name ?? null, batch: t.membership.batch?.name ?? null },
    })),
    total,
    q,
  );
}

/** Full attempt with answers and correct answers, for staff review and manual grading. */
export async function staffAttempt(ctx: OrgContext, assessmentId: string, attemptId: string) {
  await loadAssessment(ctx, assessmentId);
  const t = await scopedAttempt(ctx, assessmentId, attemptId);
  const paper = t.paper as unknown as PaperEntry[];
  const [questions, answers, member] = await Promise.all([
    prisma.question.findMany({ where: { id: { in: paper.map((p) => p.questionId) } } }),
    prisma.attemptAnswer.findMany({ where: { attemptId } }),
    prisma.organizationMembership.findUniqueOrThrow({ where: { id: t.membershipId }, select: { id: true, user: { select: { fullName: true, email: true } } } }),
  ]);
  const qById = new Map(questions.map((q) => [q.id, q]));
  const aById = new Map(answers.map((x) => [x.questionId, x]));
  return {
    id: t.id, attemptNumber: t.attemptNumber, status: t.status, startedAt: t.startedAt, deadlineAt: t.deadlineAt, submittedAt: t.submittedAt,
    score: t.score, maxScore: t.maxScore, percent: t.percent, passed: t.passed, pendingReview: t.pendingReview,
    student: { membershipId: member.id, fullName: member.user.fullName, email: member.user.email },
    canGrade: ctx.permissions.has('assessment.manage') && t.status !== 'IN_PROGRESS',
    questions: paper.map((p) => {
      const q = qById.get(p.questionId)!;
      const ans = aById.get(p.questionId);
      return {
        id: q.id, type: q.type, prompt: q.prompt, marks: p.marks, negativeMarks: p.negativeMarks,
        options: q.type.startsWith('MCQ') ? p.optionOrder.map((id) => (q.options as unknown as QuestionOption[]).find((o) => o.id === id)).filter(Boolean) : undefined,
        correctAnswer: revealAnswer(q),
        testCases: q.type === 'CODING' ? (q.answer as unknown as CodingAnswer).testCases : undefined,
        explanation: q.explanation,
        answer: ans ? { id: ans.id, response: ans.response, gradingState: ans.gradingState, isCorrect: ans.isCorrect, marksAwarded: ans.marksAwarded, feedback: ans.feedback, details: ans.details } : null,
      };
    }),
  };
}

export async function gradeAnswerManually(ctx: OrgContext, assessmentId: string, attemptId: string, answerId: string, body: z.infer<typeof s.gradeBody>, req: Request) {
  await loadAssessment(ctx, assessmentId);
  const scope = membershipScopeWhere(ctx, 'assessment.manage');
  if (!scope) throw forbidden();
  const t = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId, organizationId: ctx.organizationId, membership: scope } });
  if (!t) throw notFound('Attempt');
  if (t.status === 'IN_PROGRESS') throw conflict('This attempt is still in progress');
  const ans = await prisma.attemptAnswer.findFirst({ where: { id: answerId, attemptId } });
  if (!ans) throw notFound('Answer');
  const entry = (t.paper as unknown as PaperEntry[]).find((p) => p.questionId === ans.questionId)!;
  if (body.marksAwarded > entry.marks) throw badRequest(`Marks cannot exceed ${entry.marks}`);
  if (body.marksAwarded < -entry.negativeMarks) throw badRequest(`Marks cannot be below -${entry.negativeMarks}`);
  const wasPending = t.pendingReview > 0;
  const result = await prisma.$transaction(async (tx) => {
    await tx.attemptAnswer.update({
      where: { id: answerId },
      data: { gradingState: 'MANUAL', marksAwarded: body.marksAwarded, isCorrect: body.marksAwarded >= entry.marks, feedback: body.feedback ?? null, gradedById: ctx.membershipId },
    });
    const r = await recomputeAttempt(tx, attemptId);
    await audit({ action: 'assessment.answer.grade', entityType: 'AttemptAnswer', entityId: answerId, organizationId: ctx.organizationId, metadata: { attemptId, marks: body.marksAwarded }, req }, tx);
    if (wasPending && !r.pending) {
      const m = await tx.organizationMembership.findUniqueOrThrow({ where: { id: t.membershipId }, select: { userId: true } });
      const a = await tx.assessment.findUniqueOrThrow({ where: { id: assessmentId }, select: { title: true, resultVisibility: true, status: true, availableUntil: true } });
      if (resultsVisible(a)) {
        await notify({ userIds: [m.userId], organizationId: ctx.organizationId, type: 'assessment.graded', title: `Your attempt at “${a.title}” has been graded`, link: attemptLink(ctx.organizationId, assessmentId, attemptId) }, tx);
      }
    }
    return r;
  });
  return result;
}

export async function analytics(ctx: OrgContext, assessmentId: string) {
  const a = await loadAssessment(ctx, assessmentId);
  const scope = resultsScope(ctx);
  if (!scope) throw forbidden();
  await finaliseExpired({ assessmentId });
  const attempts = await prisma.assessmentAttempt.findMany({
    where: { assessmentId, status: { not: 'IN_PROGRESS' }, membership: scope },
    select: { id: true, membershipId: true, percent: true, passed: true, pendingReview: true, paper: true, startedAt: true, submittedAt: true },
    take: 5000,
  });
  const graded = attempts.filter((t) => t.pendingReview === 0 && t.percent !== null);
  const buckets = Array.from({ length: 10 }, (_, i) => ({ from: i * 10, to: i * 10 + 10, count: 0 }));
  for (const t of graded) buckets[Math.min(9, Math.max(0, Math.floor(t.percent! / 10)))]!.count++;
  const answers = attempts.length
    ? await prisma.attemptAnswer.findMany({ where: { attemptId: { in: attempts.map((t) => t.id) } }, select: { questionId: true, isCorrect: true, marksAwarded: true, gradingState: true } })
    : [];
  const perQ = new Map<string, { seen: number; answered: number; correct: number; marks: number }>();
  for (const t of attempts) for (const p of t.paper as unknown as PaperEntry[]) {
    const e = perQ.get(p.questionId) ?? { seen: 0, answered: 0, correct: 0, marks: 0 };
    e.seen++;
    perQ.set(p.questionId, e);
  }
  for (const x of answers) {
    const e = perQ.get(x.questionId);
    if (!e) continue;
    e.answered++;
    if (x.isCorrect) e.correct++;
    e.marks += x.marksAwarded ?? 0;
  }
  const qs = await prisma.question.findMany({ where: { id: { in: [...perQ.keys()] } }, select: { id: true, prompt: true, type: true, category: true, difficulty: true } });
  const withPass = graded.filter((t) => t.passed !== null);
  const durations = attempts.filter((t) => t.submittedAt).map((t) => (t.submittedAt!.getTime() - t.startedAt.getTime()) / 60000);
  return {
    assessment: { id: a.id, title: a.title, passPercent: a.passPercent },
    attempts: attempts.length,
    students: new Set(attempts.map((t) => t.membershipId)).size,
    pendingReview: attempts.filter((t) => t.pendingReview > 0).length,
    averagePercent: graded.length ? round2(graded.reduce((n, t) => n + t.percent!, 0) / graded.length) : null,
    highestPercent: graded.length ? Math.max(...graded.map((t) => t.percent!)) : null,
    passRate: withPass.length ? round2((withPass.filter((t) => t.passed).length / withPass.length) * 100) : null,
    averageMinutes: durations.length ? round2(durations.reduce((n, d) => n + d, 0) / durations.length) : null,
    distribution: buckets,
    questions: qs
      .map((q) => {
        const e = perQ.get(q.id)!;
        return { id: q.id, prompt: q.prompt.length > 160 ? `${q.prompt.slice(0, 160)}…` : q.prompt, type: q.type, category: q.category, difficulty: q.difficulty, seen: e.seen, answered: e.answered, correctRate: e.seen ? round2((e.correct / e.seen) * 100) : null, averageMarks: e.seen ? round2(e.marks / e.seen) : null };
      })
      .sort((x, y) => (x.correctRate ?? 0) - (y.correctRate ?? 0)),
  };
}

/** Student: every attempt across assessments (preparation history). */
export async function myAttempts(ctx: OrgContext) {
  const rows = await prisma.assessmentAttempt.findMany({
    where: { membershipId: ctx.membershipId, organizationId: ctx.organizationId },
    orderBy: { startedAt: 'desc' },
    take: 100,
    include: { assessment: { select: { id: true, title: true, kind: true, resultVisibility: true, status: true, availableUntil: true } } },
  });
  return rows.map((t) => {
    const visible = resultsVisible(t.assessment);
    return {
      id: t.id, attemptNumber: t.attemptNumber, status: t.status, startedAt: t.startedAt, submittedAt: t.submittedAt,
      assessment: { id: t.assessment.id, title: t.assessment.title, kind: t.assessment.kind },
      ...(visible ? { score: t.score, maxScore: t.maxScore, percent: t.percent, passed: t.passed, pendingReview: t.pendingReview } : {}),
    };
  });
}
