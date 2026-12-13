import { z } from 'zod';
import { cuidParam, paginationQuery } from '../../lib/http.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const url = z.string().trim().url().max(1000).refine((u) => /^https?:\/\//i.test(u), 'Only http(s) links are allowed');
const optUrl = url.nullable().optional();
const date = z.coerce.date();
const ids = z.array(cuidParam).max(200);

export const PATH_KINDS = ['LEARNING_PATH', 'COURSE'] as const;
export const LEVELS = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as const;
export const ITEM_KINDS = ['VIDEO', 'LINK', 'NOTE', 'PDF', 'ASSESSMENT'] as const;

export const pathListQuery = paginationQuery.extend({
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  category: z.string().trim().max(60).optional(),
  enrolled: z.enum(['true', 'false']).optional(),
});

const pathFields = {
  kind: z.enum(PATH_KINDS),
  title: text(160),
  summary: optText(300),
  description: optText(8000),
  category: text(60).transform((s) => s.toUpperCase().replace(/\s+/g, '_')),
  level: z.enum(LEVELS),
  estimatedHours: z.number().int().min(1).max(2000).nullable().optional(),
  departmentIds: ids.default([]),
  batchIds: ids.default([]),
  allowSelfEnroll: z.boolean().default(true),
};
export const createPathBody = z.object(pathFields);
export const updatePathBody = z.object(pathFields).partial();
export const pathStatusBody = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) });

export const moduleBody = z.object({ title: text(160), description: optText(2000) });
export const orderBody = z.object({ ids: z.array(cuidParam).min(1).max(500) });

export const itemBody = z
  .object({
    kind: z.enum(ITEM_KINDS),
    title: text(200),
    body: optText(20000),
    url: optUrl,
    assessmentId: cuidParam.nullable().optional(),
    durationMinutes: z.number().int().min(1).max(1000).nullable().optional(),
  })
  .superRefine((v, c) => {
    if ((v.kind === 'VIDEO' || v.kind === 'LINK') && !v.url) c.addIssue({ code: 'custom', path: ['url'], message: 'A link is required' });
    if (v.kind === 'NOTE' && !v.body) c.addIssue({ code: 'custom', path: ['body'], message: 'Write the note' });
    if (v.kind === 'ASSESSMENT' && !v.assessmentId) c.addIssue({ code: 'custom', path: ['assessmentId'], message: 'Choose an assessment' });
  });
export const updateItemBody = z.object({
  title: text(200).optional(),
  body: optText(20000),
  url: optUrl,
  assessmentId: cuidParam.nullable().optional(),
  durationMinutes: z.number().int().min(1).max(1000).nullable().optional(),
});

export const milestoneBody = z
  .object({
    title: text(160),
    description: optText(4000),
    startAt: date.nullable().optional(),
    dueAt: date.nullable().optional(),
    requiredItemIds: ids.default([]),
    submissionRequired: z.boolean().default(false),
    submissionInstructions: optText(4000),
    completionCriteria: optText(2000),
  })
  .refine((v) => !v.startAt || !v.dueAt || v.startAt <= v.dueAt, { path: ['dueAt'], message: 'Due date must be after the start date' });
export const updateMilestoneBody = z.object({
  title: text(160).optional(),
  description: optText(4000),
  startAt: date.nullable().optional(),
  dueAt: date.nullable().optional(),
  requiredItemIds: ids.optional(),
  submissionRequired: z.boolean().optional(),
  submissionInstructions: optText(4000),
  completionCriteria: optText(2000),
});

/** Who to enrol / assign. Every target is intersected with the caller's scope. */
export const targetBody = z.object({
  type: z.enum(['INDIVIDUAL', 'DEPARTMENT', 'BATCH', 'GROUP', 'PATH']),
  refIds: z.array(cuidParam).min(1).max(500),
});
export const enrollBody = z.object({
  type: z.enum(['INDIVIDUAL', 'DEPARTMENT', 'BATCH', 'GROUP']),
  refIds: z.array(cuidParam).min(1).max(500),
});

export const submissionBody = z
  .object({ text: optText(20000), linkUrl: optUrl })
  .refine((v) => Boolean(v.text) || Boolean(v.linkUrl), { message: 'Add a write-up or a link (you can attach a PDF after submitting)' });

export const reviewBody = z.object({
  decision: z.enum(['APPROVED', 'CHANGES_REQUESTED']),
  feedback: optText(4000),
  score: z.number().min(0).max(1000).nullable().optional(),
});

export const reviewQueueQuery = paginationQuery.extend({
  kind: z.enum(['TASK', 'MILESTONE']).optional(),
  status: z.enum(['SUBMITTED', 'APPROVED', 'CHANGES_REQUESTED']).default('SUBMITTED'),
});

// ───────── Groups ─────────
export const groupBody = z.object({ name: text(120), description: optText(1000) });
export const groupMembersBody = z.object({ membershipIds: z.array(cuidParam).min(1).max(500) });

// ───────── Tasks ─────────
export const COMPLETION_MODES = ['SUBMISSION', 'MARK_DONE', 'ASSESSMENT'] as const;
const resource = z.object({ title: text(200), url });
const taskFields = {
  title: text(200),
  description: optText(8000),
  instructions: optText(8000),
  pathId: cuidParam.nullable().optional(),
  dueAt: date.nullable().optional(),
  completionMode: z.enum(COMPLETION_MODES),
  assessmentId: cuidParam.nullable().optional(),
  passPercent: z.number().int().min(1).max(100).nullable().optional(),
  resources: z.array(resource).max(20).default([]),
};
export const createTaskBody = z
  .object({ ...taskFields, targets: z.array(targetBody).max(10).default([]) })
  .refine((v) => v.completionMode !== 'ASSESSMENT' || v.assessmentId, { path: ['assessmentId'], message: 'Choose the assessment students must complete' });
export const updateTaskBody = z.object({
  title: text(200).optional(),
  description: optText(8000),
  instructions: optText(8000),
  dueAt: date.nullable().optional(),
  passPercent: z.number().int().min(1).max(100).nullable().optional(),
  resources: z.array(resource).max(20).optional(),
});
export const taskStatusBody = z.object({ status: z.enum(['ACTIVE', 'CLOSED', 'CANCELLED']) });
export const taskListQuery = paginationQuery.extend({
  view: z.enum(['all', 'created', 'delegated']).default('all'),
  status: z.enum(['ACTIVE', 'CLOSED', 'CANCELLED']).optional(),
});
export const delegateBody = z.object({ toMembershipId: cuidParam, note: optText(1000), canRedelegate: z.boolean().default(true) });
export const assigneeListQuery = paginationQuery.extend({
  status: z.enum(['ASSIGNED', 'SUBMITTED', 'CHANGES_REQUESTED', 'COMPLETED', 'EXCUSED']).optional(),
});
export const myTasksQuery = z.object({ status: z.enum(['OPEN', 'DONE']).default('OPEN') });
export const peopleQuery = z.object({ q: z.string().trim().max(100).optional() });
