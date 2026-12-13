/**
 * Pure grading and presentation helpers for assessments. No database access here so the rules
 * are unit-testable. Correct answers never leave this module except through `revealAnswer`,
 * which callers use only when the assessment's answer-visibility rules allow it.
 */
import { randomInt } from 'node:crypto';

export const QUESTION_TYPES = ['MCQ_SINGLE', 'MCQ_MULTI', 'NUMERIC', 'SHORT_TEXT', 'CODING'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface McqAnswer { optionIds: string[] }
export interface NumericAnswer { value: number; tolerance: number }
export interface ShortTextAnswer { accepted: string[]; caseSensitive: boolean }
export interface CodingTestCase { input: string; expectedOutput: string; hidden: boolean }
export interface CodingAnswer { languages: string[]; starterCode: Record<string, string>; testCases: CodingTestCase[] }
export interface QuestionOption { id: string; text: string }

export interface GradableQuestion {
  type: string;
  options: unknown;
  answer: unknown;
}

/** Frozen per attempt at start time. */
export interface PaperEntry {
  questionId: string;
  marks: number;
  negativeMarks: number;
  /** MCQ option ids in the order this student sees them. */
  optionOrder: string[];
}

export type GradingState = 'AUTO' | 'PENDING_MANUAL' | 'PENDING_SANDBOX' | 'MANUAL' | 'SANDBOX';
export interface GradeResult {
  gradingState: GradingState;
  isCorrect: boolean | null;
  marksAwarded: number | null;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const normText = (s: string, caseSensitive: boolean) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return caseSensitive ? t : t.toLowerCase();
};

/** True when the student gave no usable answer. */
export function isBlank(type: string, response: unknown): boolean {
  if (response === null || response === undefined || typeof response !== 'object') return true;
  const r = response as Record<string, unknown>;
  switch (type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI':
      return !Array.isArray(r.optionIds) || r.optionIds.length === 0;
    case 'NUMERIC':
      return typeof r.value !== 'number' || !Number.isFinite(r.value);
    case 'SHORT_TEXT':
      return typeof r.text !== 'string' || !r.text.trim();
    case 'CODING':
      return typeof r.code !== 'string' || !r.code.trim();
    default:
      return true;
  }
}

/**
 * Grade one answer. Blank answers score 0 (no negative marking). Wrong objective answers lose
 * `negativeMarks`. Coding answers go to the sandbox when one is configured, otherwise to staff.
 */
export function gradeAnswer(q: GradableQuestion, response: unknown, entry: Pick<PaperEntry, 'marks' | 'negativeMarks'>, sandboxEnabled: boolean): GradeResult {
  if (isBlank(q.type, response)) return { gradingState: 'AUTO', isCorrect: false, marksAwarded: 0 };
  const r = response as Record<string, unknown>;
  const wrong: GradeResult = { gradingState: 'AUTO', isCorrect: false, marksAwarded: entry.negativeMarks ? -entry.negativeMarks : 0 };
  const right: GradeResult = { gradingState: 'AUTO', isCorrect: true, marksAwarded: entry.marks };
  switch (q.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      const correct = new Set((q.answer as McqAnswer).optionIds ?? []);
      const given = new Set(r.optionIds as string[]);
      if (given.size !== correct.size) return wrong;
      for (const id of given) if (!correct.has(id)) return wrong;
      return right;
    }
    case 'NUMERIC': {
      const a = q.answer as NumericAnswer;
      return Math.abs((r.value as number) - a.value) <= (a.tolerance ?? 0) + 1e-9 ? right : wrong;
    }
    case 'SHORT_TEXT': {
      const a = q.answer as ShortTextAnswer;
      if (!a.accepted?.length) return { gradingState: 'PENDING_MANUAL', isCorrect: null, marksAwarded: null };
      const given = normText(r.text as string, a.caseSensitive);
      return a.accepted.some((x) => normText(x, a.caseSensitive) === given) ? right : wrong;
    }
    case 'CODING':
      return { gradingState: sandboxEnabled ? 'PENDING_SANDBOX' : 'PENDING_MANUAL', isCorrect: null, marksAwarded: null };
    default:
      return { gradingState: 'PENDING_MANUAL', isCorrect: null, marksAwarded: null };
  }
}

/** Partial credit for coding answers: marks × passed / total. */
export function codingMarks(marks: number, results: { passed: boolean }[]) {
  if (!results.length) return { marksAwarded: 0, isCorrect: false };
  const passed = results.filter((r) => r.passed).length;
  return { marksAwarded: round2((marks * passed) / results.length), isCorrect: passed === results.length };
}

export interface AttemptTotals {
  score: number;
  maxScore: number;
  percent: number;
  pending: number;
}
export function totals(paper: PaperEntry[], answers: { questionId: string; marksAwarded: number | null; gradingState: string }[]): AttemptTotals {
  const inPaper = new Set(paper.map((p) => p.questionId));
  const maxScore = round2(paper.reduce((s, p) => s + p.marks, 0));
  let score = 0;
  let pending = 0;
  for (const a of answers) {
    if (!inPaper.has(a.questionId)) continue;
    if (a.gradingState === 'PENDING_MANUAL' || a.gradingState === 'PENDING_SANDBOX') pending++;
    else score += a.marksAwarded ?? 0;
  }
  score = round2(score);
  return { score, maxScore, percent: maxScore > 0 ? round2((score / maxScore) * 100) : 0, pending };
}

/** Question as the student sees it while attempting: no answers, no hidden test cases. */
export function publicQuestion(q: { id: string; type: string; prompt: string; options: unknown; answer: unknown }, entry: PaperEntry) {
  const base = { id: q.id, type: q.type, prompt: q.prompt, marks: entry.marks, negativeMarks: entry.negativeMarks };
  if (q.type === 'MCQ_SINGLE' || q.type === 'MCQ_MULTI') {
    const byId = new Map((q.options as QuestionOption[]).map((o) => [o.id, o]));
    const order = entry.optionOrder.length ? entry.optionOrder : [...byId.keys()];
    return { ...base, options: order.map((id) => byId.get(id)).filter(Boolean) as QuestionOption[] };
  }
  if (q.type === 'CODING') {
    const a = q.answer as CodingAnswer;
    return {
      ...base,
      coding: {
        languages: a.languages ?? [],
        starterCode: a.starterCode ?? {},
        examples: (a.testCases ?? []).filter((t) => !t.hidden).map((t) => ({ input: t.input, expectedOutput: t.expectedOutput })),
        hiddenCases: (a.testCases ?? []).filter((t) => t.hidden).length,
      },
    };
  }
  return base;
}

/** Correct answer for post-attempt review. Hidden coding test cases are never revealed. */
export function revealAnswer(q: { type: string; answer: unknown }) {
  switch (q.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI':
      return { optionIds: (q.answer as McqAnswer).optionIds ?? [] };
    case 'NUMERIC': {
      const a = q.answer as NumericAnswer;
      return { value: a.value, tolerance: a.tolerance ?? 0 };
    }
    case 'SHORT_TEXT':
      return { accepted: (q.answer as ShortTextAnswer).accepted ?? [] };
    default:
      return null;
  }
}

/** Validate a student response against the question; returns a cleaned response or an error message. */
export function cleanResponse(q: { type: string; options: unknown; answer: unknown }, response: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (!response || typeof response !== 'object') return { ok: false, error: 'Invalid answer' };
  const r = response as Record<string, unknown>;
  switch (q.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      if (!Array.isArray(r.optionIds) || !r.optionIds.every((x) => typeof x === 'string')) return { ok: false, error: 'Choose an option' };
      const valid = new Set((q.options as QuestionOption[]).map((o) => o.id));
      const ids = [...new Set(r.optionIds as string[])];
      if (!ids.every((id) => valid.has(id))) return { ok: false, error: 'Unknown option' };
      if (q.type === 'MCQ_SINGLE' && ids.length > 1) return { ok: false, error: 'Choose only one option' };
      return { ok: true, value: { optionIds: ids } };
    }
    case 'NUMERIC':
      if (typeof r.value !== 'number' || !Number.isFinite(r.value)) return { ok: false, error: 'Enter a number' };
      return { ok: true, value: { value: r.value } };
    case 'SHORT_TEXT':
      if (typeof r.text !== 'string' || r.text.length > 2000) return { ok: false, error: 'Answer must be text up to 2000 characters' };
      return { ok: true, value: { text: r.text } };
    case 'CODING': {
      const a = q.answer as CodingAnswer;
      if (typeof r.language !== 'string' || !(a.languages ?? []).includes(r.language)) return { ok: false, error: 'Choose one of the allowed languages' };
      if (typeof r.code !== 'string' || r.code.length > 50_000) return { ok: false, error: 'Code must be text up to 50,000 characters' };
      return { ok: true, value: { language: r.language, code: r.code } };
    }
    default:
      return { ok: false, error: 'Unsupported question type' };
  }
}
