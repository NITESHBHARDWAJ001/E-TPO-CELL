/** Staff-side AI drafting. Nothing here writes records: the caller gets drafts that a person reviews and saves. */
import { z } from 'zod';
import { aiJson, type ChatMessage } from '../../services/ai/index.js';
import { aiStatus, runAi, SAFETY_PREAMBLE, untrusted } from '../../services/ai/guard.js';
import { sandbox } from '../../services/sandbox/index.js';
import { badRequest } from '../../lib/errors.js';
import type { OrgContext } from '../../rbac/context.js';
import { aiQuestionDraft } from '../assessments/assessments.schemas.js';
import { loadSubmissionForReview } from '../learning/tasks.service.js';
import * as s from './ai.schemas.js';

const actor = (ctx: OrgContext) => ({ organizationId: ctx.organizationId, membershipId: ctx.membershipId });
export const status = (ctx: OrgContext) => aiStatus(actor(ctx));

const SHAPES: Record<string, string> = {
  MCQ_SINGLE: '{"type":"MCQ_SINGLE","prompt":"...","options":[{"text":"...","correct":false},{"text":"...","correct":true},...4 options, exactly ONE correct],"explanation":"why the answer is right"}',
  MCQ_MULTI: '{"type":"MCQ_MULTI","prompt":"...","options":[{"text":"...","correct":true},...4-5 options, at least ONE and not all correct],"explanation":"..."}',
  NUMERIC: '{"type":"NUMERIC","prompt":"...","numeric":{"value":<number>,"tolerance":0},"explanation":"worked solution"}',
  SHORT_TEXT: '{"type":"SHORT_TEXT","prompt":"...","shortText":{"accepted":["canonical answer","accepted variant"],"caseSensitive":false},"explanation":"..."}',
  CODING:
    '{"type":"CODING","prompt":"problem statement with input/output format and constraints","coding":{"languages":[...],"starterCode":{"<language>":"..."},"testCases":[{"input":"stdin text","expectedOutput":"stdout text","hidden":false}, ...at least 5 cases, at least 2 hidden]},"explanation":"approach"}',
};

export async function generateQuestions(ctx: OrgContext, b: z.infer<typeof s.generateQuestionsBody>) {
  const languages = b.type === 'CODING' ? b.languages.filter((l) => sandbox.supportedLanguages().includes(l)) : [];
  if (b.type === 'CODING' && !languages.length) throw badRequest('None of the chosen languages is supported');
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You write exam questions for college placement preparation. ${SAFETY_PREAMBLE}\n` +
        `Return {"questions":[ ... ]} with exactly ${b.count} question objects shaped like:\n${SHAPES[b.type]}\n` +
        'Every question must be self-contained, unambiguous, factually correct and have a single defensible answer. Vary the sub-topics. Do not repeat questions. ' +
        (b.type === 'CODING' ? `Allowed languages: ${languages.join(', ')}. Test cases read stdin and print to stdout; expected outputs must be exactly right.` : ''),
    },
    { role: 'user', content: `Topic: ${untrusted('topic', b.topic, 200)}\nDifficulty: ${b.difficulty}\n${b.notes ? `Staff notes: ${untrusted('notes', b.notes, 500)}` : ''}` },
  ];
  const raw = await runAi(actor(ctx), 'question.generate', () => aiJson(z.object({ questions: z.array(z.record(z.unknown())).min(1) }), messages));
  const list = raw.questions;
  const drafts: z.infer<typeof aiQuestionDraft>[] = [];
  let rejected = 0;
  const seen = new Set<string>();
  for (const item of list.slice(0, b.count)) {
    const base = typeof item === 'object' && item ? (item as Record<string, unknown>) : {};
    const candidate: Record<string, unknown> = { ...base, type: b.type, category: b.category, topic: b.topic, difficulty: b.difficulty, marks: 1, negativeMarks: 0, aiGenerated: true };
    if (b.type === 'CODING' && typeof candidate.coding === 'object' && candidate.coding) (candidate.coding as Record<string, unknown>).languages = languages;
    const r = aiQuestionDraft.safeParse(candidate);
    const key = r.success ? r.data.prompt.trim().toLowerCase() : '';
    if (r.success && !seen.has(key)) {
      seen.add(key);
      drafts.push(r.data);
    } else rejected++;
  }
  return { drafts, rejected, requested: b.count, notice: 'AI-drafted. Check every answer before use. Saved questions must be marked reviewed before an assessment containing them can be published.' };
}

export async function draftProgramme(ctx: OrgContext, b: z.infer<typeof s.draftProgrammeBody>) {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You help college training staff outline learning programmes for placement preparation. ${SAFETY_PREAMBLE}\n` +
        `Return {"title","summary" (one line),"description","category" (one or two words),"modules":[{"title","description","notes":[{"title","text"}]}]} with exactly ${b.modules} modules. ` +
        'Each module has 1-3 study notes; each note is 120-350 words of accurate, plain-text teaching content (no markdown headings, no links). Order modules from fundamentals upward.',
    },
    { role: 'user', content: `Topic: ${untrusted('topic', b.topic, 200)}\nLevel: ${b.level}\n${b.notes ? `Staff notes: ${untrusted('notes', b.notes, 500)}` : ''}` },
  ];
  const draft = await runAi(actor(ctx), 'learning.draft', () => aiJson(s.programmeDraftSchema, messages));
  return { draft: { ...draft, modules: draft.modules.slice(0, b.modules) }, notice: 'AI-drafted outline and notes. Review and edit before publishing to students.' };
}

export async function draftFeedback(ctx: OrgContext, submissionId: string) {
  const sub = await loadSubmissionForReview(ctx, submissionId);
  const content = [sub.text, sub.linkUrl ? `Link: ${sub.linkUrl}` : null, sub.fileId ? '(A PDF was attached; its contents are not available to the AI.)' : null].filter(Boolean).join('\n');
  if (!content.trim()) throw badRequest('There is no text to base feedback on');
  const what = sub.taskAssignee?.task ? { title: sub.taskAssignee.task.title, brief: [sub.taskAssignee.task.instructions, sub.taskAssignee.task.description].filter(Boolean).join('\n') } : { title: sub.milestone?.title ?? 'Milestone', brief: [sub.milestone?.submissionInstructions, sub.milestone?.completionCriteria].filter(Boolean).join('\n') };
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You draft constructive, specific, kind feedback that a staff reviewer will edit before sending to a student. ${SAFETY_PREAMBLE}\n` +
        'Return {"feedback": "<=180 words: one genuine strength, then 2-3 concrete improvements, no grade, no decision"}. Never state whether the work is approved.',
    },
    { role: 'user', content: `Task: ${untrusted('task', `${what.title}\n${what.brief}`, 1500)}\nStudent submission:\n${untrusted('submission', content, 6000)}` },
  ];
  const out = await runAi(actor(ctx), 'feedback.draft', () => aiJson(s.feedbackDraftSchema, messages));
  return { feedback: out.feedback, notice: 'AI-drafted. Edit before sending; the approve / request-changes decision is yours.' };
}
