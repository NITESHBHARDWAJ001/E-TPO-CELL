import { z } from 'zod';
import { QUESTION_TYPES } from '../assessments/grading.js';
import { CODE_LANGUAGES, DIFFICULTIES } from '../assessments/assessments.schemas.js';

const text = (max: number) => z.string().trim().min(1).max(max);

export const generateQuestionsBody = z.object({
  topic: text(200),
  category: text(60),
  type: z.enum(QUESTION_TYPES),
  difficulty: z.enum(DIFFICULTIES).default('MEDIUM'),
  count: z.number().int().min(1).max(8).default(5),
  /** Extra guidance for the generator ("focus on pointers", "company style: service-based"). */
  notes: z.string().trim().max(500).optional(),
  languages: z.array(z.enum(CODE_LANGUAGES)).min(1).max(5).default(['python']),
});

export const draftProgrammeBody = z.object({
  topic: text(200),
  level: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']).default('BEGINNER'),
  modules: z.number().int().min(1).max(6).default(3),
  notes: z.string().trim().max(500).optional(),
});

/** What the model must return for a programme outline (validated before anything reaches staff). */
export const programmeDraftSchema = z.object({
  title: text(160),
  summary: text(300),
  description: text(3000),
  category: text(60),
  modules: z
    .array(
      z.object({
        title: text(160),
        description: z.string().trim().max(1000).optional().default(''),
        notes: z.array(z.object({ title: text(160), text: text(6000) })).min(1).max(4),
      }),
    )
    .min(1)
    .max(6),
});

export const feedbackDraftSchema = z.object({ feedback: text(2500) });
