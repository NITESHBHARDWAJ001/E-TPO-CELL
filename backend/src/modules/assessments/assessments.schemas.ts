import { z } from 'zod';
import { cuidParam, paginationQuery } from '../../lib/http.js';
import { QUESTION_TYPES } from './grading.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const upperKey = (max: number) => text(max).transform((s) => s.toUpperCase().replace(/\s+/g, '_'));

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export const ASSESSMENT_KINDS = ['PRACTICE', 'QUIZ', 'TIMED_TEST', 'MOCK_EXAM', 'COMPANY'] as const;
export const CODE_LANGUAGES = ['python', 'javascript', 'java', 'cpp', 'c'] as const;

// ───────── Questions ─────────
const option = z.object({ text: text(1000), correct: z.boolean() });
const testCase = z.object({ input: z.string().max(20000), expectedOutput: z.string().max(20000), hidden: z.boolean().default(false) });

const questionFields = {
  type: z.enum(QUESTION_TYPES),
  prompt: text(10000),
  /** MCQ only. */
  options: z.array(option).min(2).max(10).optional(),
  numeric: z.object({ value: z.number().finite(), tolerance: z.number().min(0).max(1e9).default(0) }).optional(),
  shortText: z.object({ accepted: z.array(text(500)).max(20).default([]), caseSensitive: z.boolean().default(false) }).optional(),
  coding: z
    .object({
      languages: z.array(z.enum(CODE_LANGUAGES)).min(1),
      starterCode: z.record(z.enum(CODE_LANGUAGES), z.string().max(20000)).default({}),
      testCases: z.array(testCase).min(1).max(30),
    })
    .optional(),
  explanation: optText(5000),
  category: upperKey(60),
  topic: optText(120),
  difficulty: z.enum(DIFFICULTIES).default('MEDIUM'),
  marks: z.number().min(0.25).max(100).default(1),
  negativeMarks: z.number().min(0).max(100).default(0),
  companyId: cuidParam.nullable().optional(),
  /** Set by the client when saving a draft produced by the AI generator. Needs a human review before use. */
  aiGenerated: z.boolean().optional(),
};

function refineQuestion(v: { type?: string; options?: { correct: boolean }[]; numeric?: unknown; coding?: unknown; shortText?: unknown }, c: z.RefinementCtx) {
  if (!v.type) return;
  if (v.type === 'MCQ_SINGLE' || v.type === 'MCQ_MULTI') {
    if (!v.options) return c.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options' });
    const n = v.options.filter((o) => o.correct).length;
    if (v.type === 'MCQ_SINGLE' && n !== 1) c.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct' });
    if (v.type === 'MCQ_MULTI' && n < 1) c.addIssue({ code: 'custom', path: ['options'], message: 'Mark at least one option as correct' });
  }
  if (v.type === 'NUMERIC' && !v.numeric) c.addIssue({ code: 'custom', path: ['numeric'], message: 'Enter the correct value' });
  if (v.type === 'CODING' && !v.coding) c.addIssue({ code: 'custom', path: ['coding'], message: 'Add languages and test cases' });
}

export const questionBody = z.object(questionFields).superRefine(refineQuestion);
/** Shape used to validate AI-drafted questions before they are shown to staff. */
export const aiQuestionDraft = z.object({ ...questionFields, aiGenerated: z.literal(true).default(true) }).superRefine(refineQuestion);
export const updateQuestionBody = z.object({ ...questionFields, aiGenerated: z.never().optional() }).partial().superRefine(refineQuestion);

export const questionListQuery = paginationQuery.extend({
  type: z.enum(QUESTION_TYPES).optional(),
  category: z.string().trim().max(60).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  topic: z.string().trim().max(120).optional(),
  archived: z.enum(['true', 'false']).default('false'),
});

// ───────── Assessments ─────────
const randomRule = z.object({
  category: upperKey(60),
  difficulty: z.enum(DIFFICULTIES).nullable().optional(),
  topic: optText(120),
  count: z.number().int().min(1).max(200),
  marks: z.number().min(0.25).max(100).nullable().optional(),
});
const assessmentFields = {
  title: text(200),
  description: optText(5000),
  kind: z.enum(ASSESSMENT_KINDS),
  companyId: cuidParam.nullable().optional(),
  durationMinutes: z.number().int().min(1).max(600).nullable().optional(),
  availableFrom: z.coerce.date().nullable().optional(),
  availableUntil: z.coerce.date().nullable().optional(),
  maxAttempts: z.number().int().min(1).max(100).nullable().optional(),
  shuffleQuestions: z.boolean().default(false),
  shuffleOptions: z.boolean().default(false),
  passPercent: z.number().int().min(1).max(100).nullable().optional(),
  resultVisibility: z.enum(['IMMEDIATE', 'AFTER_CLOSE', 'HIDDEN']).default('IMMEDIATE'),
  showAnswers: z.boolean().default(true),
  selection: z.enum(['FIXED', 'RANDOM']).default('FIXED'),
  randomRules: z.array(randomRule).max(20).default([]),
  departmentIds: z.array(cuidParam).max(200).default([]),
  batchIds: z.array(cuidParam).max(200).default([]),
};
const windowOk = (v: { availableFrom?: Date | null; availableUntil?: Date | null }) => !v.availableFrom || !v.availableUntil || v.availableFrom < v.availableUntil;
export const assessmentBody = z.object(assessmentFields).refine(windowOk, { path: ['availableUntil'], message: 'Closing time must be after the opening time' });
export const updateAssessmentBody = z
  .object({
    ...assessmentFields,
    shuffleQuestions: z.boolean(),
    shuffleOptions: z.boolean(),
    resultVisibility: z.enum(['IMMEDIATE', 'AFTER_CLOSE', 'HIDDEN']),
    showAnswers: z.boolean(),
    selection: z.enum(['FIXED', 'RANDOM']),
    randomRules: z.array(randomRule).max(20),
    departmentIds: z.array(cuidParam).max(200),
    batchIds: z.array(cuidParam).max(200),
  })
  .partial()
  .refine(windowOk, { path: ['availableUntil'], message: 'Closing time must be after the opening time' });
export const assessmentStatusBody = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED']) });
export const assessmentQuestionsBody = z.object({
  questions: z.array(z.object({ questionId: cuidParam, marks: z.number().min(0.25).max(100).nullable().optional() })).max(300),
});
export const assessmentListQuery = paginationQuery.extend({
  status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED']).optional(),
  kind: z.enum(ASSESSMENT_KINDS).optional(),
});

// ───────── Attempts & grading ─────────
export const answerBody = z.object({ response: z.unknown().nullable() });
export const gradeBody = z.object({ marksAwarded: z.number().min(-100).max(100), feedback: optText(4000) });
export const resultsQuery = paginationQuery.extend({ status: z.enum(['SUBMITTED', 'PENDING', 'IN_PROGRESS']).optional() });
