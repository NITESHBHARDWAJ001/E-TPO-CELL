import { z } from 'zod';
import { cuidParam, paginationQuery } from '../../lib/http.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();

export const INTERVIEW_KINDS = ['TECHNICAL', 'HR', 'DSA', 'PROJECT', 'ROLE_SPECIFIC', 'COMPANY_SPECIFIC', 'BEHAVIOURAL'] as const;
export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;

const templateFields = {
  title: text(160),
  kind: z.enum(INTERVIEW_KINDS),
  role: optText(120),
  companyName: optText(120),
  skills: z.array(text(60)).max(15).default([]),
  difficulty: z.enum(DIFFICULTIES).default('MEDIUM'),
  questionCount: z.number().int().min(3).max(10).default(5),
  durationMinutes: z.number().int().min(5).max(120).nullable().optional(),
  instructions: optText(2000),
  departmentIds: z.array(cuidParam).max(200).default([]),
  batchIds: z.array(cuidParam).max(200).default([]),
};
export const templateBody = z.object(templateFields);
export const updateTemplateBody = z.object(templateFields).partial();
export const templateListQuery = paginationQuery.extend({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional() });
export const templateStatusBody = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) });

export const assignBody = z.object({
  type: z.enum(['INDIVIDUAL', 'DEPARTMENT', 'BATCH', 'GROUP', 'PATH']),
  refIds: z.array(cuidParam).min(1).max(500),
  dueAt: z.coerce.date().nullable().optional(),
});

/** A student starts from a template or describes a custom practice interview. */
export const startBody = z
  .object({
    templateId: cuidParam.optional(),
    kind: z.enum(INTERVIEW_KINDS).optional(),
    role: optText(120),
    skills: z.array(text(60)).max(10).optional(),
    difficulty: z.enum(DIFFICULTIES).optional(),
    questionCount: z.number().int().min(3).max(8).optional(),
  })
  .refine((v) => v.templateId || v.kind, { message: 'Choose a template or an interview type' });

/** `VOICE` means the browser transcribed speech to text; no audio ever reaches the server. */
export const answerBody = z.object({ text: text(4000), modality: z.enum(['TEXT', 'VOICE']).default('TEXT') });
export const reviewBody = z.object({ comment: text(2000), rating: z.number().int().min(1).max(5).nullable().optional() });
export const sessionListQuery = paginationQuery.extend({
  status: z.enum(['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'EXPIRED']).optional(),
  kind: z.enum(INTERVIEW_KINDS).optional(),
  templateId: cuidParam.optional(),
});

// ───────── What the model must return ─────────
export const planSchema = z.object({ questions: z.array(z.object({ question: text(700), focus: z.string().trim().max(160).default('') })).min(1).max(12) });

export const evaluationSchema = z.object({
  score: z.number().min(0).max(10),
  strengths: z.array(text(300)).max(3).default([]),
  gaps: z.array(text(300)).max(3).default([]),
  followUp: z.string().trim().max(500).nullable().optional(),
});

const dimension = z.object({ score: z.number().min(0).max(10), comment: text(600) });
export const feedbackSchema = z.object({
  summary: text(1200),
  dimensions: z.object({
    technicalAccuracy: dimension,
    conceptualUnderstanding: dimension,
    problemSolving: dimension,
    communication: dimension,
    clarity: dimension,
    completeness: dimension,
  }),
  strengths: z.array(text(300)).min(1).max(5),
  improvements: z.array(text(300)).min(1).max(5),
  preparationTopics: z.array(text(120)).max(6).default([]),
});
export type InterviewFeedback = z.infer<typeof feedbackSchema>;
