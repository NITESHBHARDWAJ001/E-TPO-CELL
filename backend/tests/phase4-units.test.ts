import { describe, expect, it } from 'vitest';
import { cleanResponse, codingMarks, gradeAnswer, isBlank, publicQuestion, totals } from '../src/modules/assessments/grading.js';

const mcq = { type: 'MCQ_MULTI', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }], answer: { optionIds: ['a', 'b'] } };
const entry = { marks: 2, negativeMarks: 0.5 };

describe('assessment grading', () => {
  it('MCQ: exact set match only, negative marks on wrong, zero when blank', () => {
    expect(gradeAnswer(mcq, { optionIds: ['b', 'a'] }, entry, false)).toEqual({ gradingState: 'AUTO', isCorrect: true, marksAwarded: 2 });
    expect(gradeAnswer(mcq, { optionIds: ['a'] }, entry, false).marksAwarded).toBe(-0.5);
    expect(gradeAnswer(mcq, { optionIds: ['a', 'b', 'c'] }, entry, false).isCorrect).toBe(false);
    expect(gradeAnswer(mcq, { optionIds: [] }, entry, false)).toEqual({ gradingState: 'AUTO', isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(mcq, undefined, entry, false).marksAwarded).toBe(0);
  });

  it('numeric tolerance and short-text matching', () => {
    const num = { type: 'NUMERIC', options: [], answer: { value: 10, tolerance: 0.5 } };
    expect(gradeAnswer(num, { value: 10.5 }, entry, false).isCorrect).toBe(true);
    expect(gradeAnswer(num, { value: 10.6 }, entry, false).isCorrect).toBe(false);
    const st = { type: 'SHORT_TEXT', options: [], answer: { accepted: ['New  Delhi'], caseSensitive: false } };
    expect(gradeAnswer(st, { text: '  new delhi ' }, entry, false).isCorrect).toBe(true);
    expect(gradeAnswer({ ...st, answer: { accepted: [], caseSensitive: false } }, { text: 'anything' }, entry, false).gradingState).toBe('PENDING_MANUAL');
  });

  it('coding goes to the sandbox only when one is configured; partial credit by cases', () => {
    const code = { type: 'CODING', options: [], answer: { languages: ['python'], starterCode: {}, testCases: [] } };
    expect(gradeAnswer(code, { language: 'python', code: 'x' }, entry, true).gradingState).toBe('PENDING_SANDBOX');
    expect(gradeAnswer(code, { language: 'python', code: 'x' }, entry, false).gradingState).toBe('PENDING_MANUAL');
    expect(gradeAnswer(code, { language: 'python', code: '  ' }, entry, true).marksAwarded).toBe(0);
    expect(codingMarks(3, [{ passed: true }, { passed: false }, { passed: true }])).toEqual({ marksAwarded: 2, isCorrect: false });
  });

  it('totals skip pending answers and count them', () => {
    const paper = [{ questionId: 'q1', marks: 2, negativeMarks: 0, optionOrder: [] }, { questionId: 'q2', marks: 3, negativeMarks: 0, optionOrder: [] }];
    expect(totals(paper, [{ questionId: 'q1', marksAwarded: 2, gradingState: 'AUTO' }, { questionId: 'q2', marksAwarded: null, gradingState: 'PENDING_MANUAL' }])).toEqual({ score: 2, maxScore: 5, percent: 40, pending: 1 });
  });

  it('public question view never contains answers or hidden cases', () => {
    const pq = publicQuestion({ id: 'q', type: 'MCQ_MULTI', prompt: 'p', options: mcq.options, answer: mcq.answer }, { questionId: 'q', marks: 1, negativeMarks: 0, optionOrder: ['c', 'a', 'b'] });
    expect((pq as { options: { id: string }[] }).options.map((o) => o.id)).toEqual(['c', 'a', 'b']);
    expect(JSON.stringify(pq)).not.toContain('optionIds');
    const cq = publicQuestion({ id: 'q', type: 'CODING', prompt: 'p', options: [], answer: { languages: ['python'], starterCode: {}, testCases: [{ input: '1', expectedOutput: '1', hidden: false }, { input: '2', expectedOutput: 'HIDDEN', hidden: true }] } }, { questionId: 'q', marks: 1, negativeMarks: 0, optionOrder: [] });
    expect(JSON.stringify(cq)).not.toContain('HIDDEN');
  });

  it('response validation', () => {
    expect(cleanResponse({ ...mcq, type: 'MCQ_SINGLE' }, { optionIds: ['a', 'b'] }).ok).toBe(false);
    expect(cleanResponse(mcq, { optionIds: ['zz'] }).ok).toBe(false);
    expect(cleanResponse(mcq, { optionIds: ['a', 'a'] })).toEqual({ ok: true, value: { optionIds: ['a'] } });
    expect(isBlank('NUMERIC', { value: Number.NaN })).toBe(true);
  });
});
