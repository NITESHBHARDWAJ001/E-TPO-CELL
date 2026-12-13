/** Question bank (assessment.manage). Questions answered in any attempt keep their scoring fields frozen. */
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { paged, toSkipTake } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { sandbox, LANGUAGE_LABELS } from '../../services/sandbox/index.js';
import type { OrgContext } from '../../rbac/context.js';
import type * as s from './assessments.schemas.js';

type QBody = z.infer<typeof s.questionBody>;
const optId = () => randomBytes(4).toString('hex');

async function assertCompany(ctx: OrgContext, companyId: string | null | undefined) {
  if (!companyId) return;
  const c = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId }, select: { id: true } });
  if (!c) throw notFound('Company');
}

/** Turn the editor payload into stored options/answer JSON for the question type. */
function scoring(body: Pick<QBody, 'type' | 'options' | 'numeric' | 'shortText' | 'coding'>): { options: Prisma.InputJsonValue; answer: Prisma.InputJsonValue } {
  switch (body.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      const opts = body.options!.map((o) => ({ id: optId(), text: o.text, correct: o.correct }));
      return { options: opts.map(({ id, text }) => ({ id, text })), answer: { optionIds: opts.filter((o) => o.correct).map((o) => o.id) } };
    }
    case 'NUMERIC':
      return { options: [], answer: { value: body.numeric!.value, tolerance: body.numeric!.tolerance } };
    case 'SHORT_TEXT':
      return { options: [], answer: { accepted: body.shortText?.accepted ?? [], caseSensitive: body.shortText?.caseSensitive ?? false } };
    case 'CODING': {
      const c = body.coding!;
      const starterCode = Object.fromEntries(Object.entries(c.starterCode ?? {}).filter(([k]) => c.languages.includes(k as never)));
      return { options: [], answer: { languages: c.languages, starterCode, testCases: c.testCases } };
    }
  }
}

export async function meta(ctx: OrgContext) {
  const [cats, topics] = await Promise.all([
    prisma.question.findMany({ where: { organizationId: ctx.organizationId, archivedAt: null }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
    prisma.question.findMany({ where: { organizationId: ctx.organizationId, archivedAt: null, topic: { not: null } }, distinct: ['topic'], select: { topic: true }, orderBy: { topic: 'asc' } }),
  ]);
  return {
    categories: cats.map((c) => c.category),
    topics: topics.map((t) => t.topic!),
    sandbox: { enabled: sandbox.enabled, provider: sandbox.name },
    languages: sandbox.supportedLanguages().map((id) => ({ id, label: LANGUAGE_LABELS[id] ?? id })),
  };
}

export async function listQuestions(ctx: OrgContext, q: z.infer<typeof s.questionListQuery>) {
  const where: Prisma.QuestionWhereInput = {
    organizationId: ctx.organizationId,
    archivedAt: q.archived === 'true' ? { not: null } : null,
    ...(q.type && { type: q.type }),
    ...(q.category && { category: q.category.toUpperCase().replace(/\s+/g, '_') }),
    ...(q.difficulty && { difficulty: q.difficulty }),
    ...(q.topic && { topic: { equals: q.topic, mode: 'insensitive' } }),
    ...(q.q && { prompt: { contains: q.q, mode: 'insensitive' } }),
  };
  const [items, total] = await Promise.all([
    prisma.question.findMany({
      where,
      orderBy: { createdAt: q.order },
      ...toSkipTake(q),
      select: { id: true, type: true, prompt: true, category: true, topic: true, difficulty: true, marks: true, negativeMarks: true, companyId: true, archivedAt: true, createdAt: true, aiGenerated: true, reviewedAt: true, _count: { select: { inAssessments: true, answers: true } } },
    }),
    prisma.question.count({ where }),
  ]);
  return paged(
    items.map(({ _count, ...i }) => ({ ...i, prompt: i.prompt.length > 300 ? `${i.prompt.slice(0, 300)}…` : i.prompt, usedIn: _count.inAssessments, answered: _count.answers > 0 })),
    total,
    q,
  );
}

async function loadQuestion(ctx: OrgContext, id: string) {
  const q = await prisma.question.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!q) throw notFound('Question');
  return q;
}

/** Staff view, including the correct answer and all test cases. */
export async function getQuestion(ctx: OrgContext, id: string) {
  const q = await loadQuestion(ctx, id);
  const [usedIn, answered] = await Promise.all([prisma.assessmentQuestion.count({ where: { questionId: id } }), prisma.attemptAnswer.count({ where: { questionId: id } })]);
  return { ...q, usedIn, answered: answered > 0 };
}

export async function createQuestion(ctx: OrgContext, body: QBody, req: Request) {
  await assertCompany(ctx, body.companyId);
  const q = await prisma.question.create({
    data: {
      organizationId: ctx.organizationId,
      type: body.type,
      prompt: body.prompt,
      ...scoring(body),
      explanation: body.explanation ?? null,
      category: body.category,
      topic: body.topic ?? null,
      difficulty: body.difficulty,
      marks: body.marks,
      negativeMarks: body.negativeMarks,
      companyId: body.companyId ?? null,
      createdById: ctx.membershipId,
      aiGenerated: body.aiGenerated ?? false,
    },
  });
  await audit({ action: 'question.create', entityType: 'Question', entityId: q.id, organizationId: ctx.organizationId, req });
  return q;
}

/** Staff confirm they have checked an AI-drafted question (answer, options, explanation). */
export async function markReviewed(ctx: OrgContext, id: string, req: Request) {
  const q = await loadQuestion(ctx, id);
  if (!q.aiGenerated) return q;
  const updated = await prisma.question.update({ where: { id }, data: { reviewedAt: new Date(), reviewedById: ctx.membershipId } });
  await audit({ action: 'question.ai.reviewed', entityType: 'Question', entityId: id, organizationId: ctx.organizationId, req });
  return updated;
}

const SCORING_KEYS = ['type', 'options', 'numeric', 'shortText', 'coding', 'marks', 'negativeMarks'] as const;

export async function updateQuestion(ctx: OrgContext, id: string, body: z.infer<typeof s.updateQuestionBody>) {
  const existing = await loadQuestion(ctx, id);
  const touchesScoring = SCORING_KEYS.some((k) => body[k] !== undefined);
  if (touchesScoring && (await prisma.attemptAnswer.count({ where: { questionId: id } }))) {
    throw conflict('Students have already answered this question, so its answer, options and marks are locked. Archive it and create a new version instead.');
  }
  if (body.companyId !== undefined) await assertCompany(ctx, body.companyId);
  const type = body.type ?? existing.type;
  let scoringData = {};
  if (touchesScoring && (body.type || body.options || body.numeric || body.shortText || body.coding)) {
    const needs: Record<string, keyof QBody> = { MCQ_SINGLE: 'options', MCQ_MULTI: 'options', NUMERIC: 'numeric', CODING: 'coding' };
    const k = needs[type];
    if (k && !body[k as keyof typeof body]) throw badRequest(`Send ${k} together with the question type`);
    scoringData = scoring({ type: type as QBody['type'], options: body.options, numeric: body.numeric, shortText: body.shortText, coding: body.coding });
  }
  return prisma.question.update({
    where: { id },
    data: {
      ...(body.type !== undefined && { type: body.type }),
      ...scoringData,
      ...(body.prompt !== undefined && { prompt: body.prompt }),
      ...(body.explanation !== undefined && { explanation: body.explanation }),
      ...(body.category !== undefined && { category: body.category }),
      ...(body.topic !== undefined && { topic: body.topic }),
      ...(body.difficulty !== undefined && { difficulty: body.difficulty }),
      ...(body.marks !== undefined && { marks: body.marks }),
      ...(body.negativeMarks !== undefined && { negativeMarks: body.negativeMarks }),
      ...(body.companyId !== undefined && { companyId: body.companyId }),
    },
  });
}

export async function setArchived(ctx: OrgContext, id: string, archived: boolean) {
  await loadQuestion(ctx, id);
  return prisma.question.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
}

/** Hard delete only when never used; otherwise archive. */
export async function deleteQuestion(ctx: OrgContext, id: string, req: Request) {
  await loadQuestion(ctx, id);
  const [used, answered] = await Promise.all([prisma.assessmentQuestion.count({ where: { questionId: id } }), prisma.attemptAnswer.count({ where: { questionId: id } })]);
  if (used || answered) throw conflict('This question is used in an assessment or has been answered. Archive it instead.');
  await prisma.question.delete({ where: { id } });
  await audit({ action: 'question.delete', entityType: 'Question', entityId: id, organizationId: ctx.organizationId, req });
}
