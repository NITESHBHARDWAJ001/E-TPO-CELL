import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './interviews.service.js';
import * as s from './interviews.schemas.js';

export const interviewsRouter = Router({ mergeParams: true });

const org = z.object({ orgId: cuidParam });
const byId = org.extend({ id: cuidParam });
type P = Record<string, string>;
const MANAGE = requirePermission('interview.ai.manage');
const REVIEW = requirePermission('interview.ai.review');
const PRACTICE = requirePermission('interview.ai.practice');
const ANY = requirePermission('interview.ai.manage', 'interview.ai.review', 'interview.ai.practice');

// ───────── Templates ─────────
interviewsRouter.get('/templates', ANY, validate({ query: s.templateListQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.listTemplates(ctxOf(req), req.query as unknown as z.infer<typeof s.templateListQuery>));
}));
interviewsRouter.post('/templates', MANAGE, validate({ body: s.templateBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.createTemplate(ctxOf(req), req.body, req));
}));
interviewsRouter.get('/templates/:id', ANY, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.getTemplate(ctxOf(req), (req.params as P).id!))));
interviewsRouter.patch('/templates/:id', MANAGE, validate({ params: byId, body: s.updateTemplateBody }), asyncHandler(async (req, res) => res.json(await svc.updateTemplate(ctxOf(req), (req.params as P).id!, req.body))));
interviewsRouter.post('/templates/:id/status', MANAGE, validate({ params: byId, body: s.templateStatusBody }), asyncHandler(async (req, res) => res.json(await svc.setTemplateStatus(ctxOf(req), (req.params as P).id!, req.body.status, req))));
interviewsRouter.post('/templates/:id/assign', MANAGE, validate({ params: byId, body: s.assignBody }), asyncHandler(async (req, res) => res.json(await svc.assignTemplate(ctxOf(req), (req.params as P).id!, req.body, req))));
interviewsRouter.delete('/templates/:id', MANAGE, validate({ params: byId }), asyncHandler(async (req, res) => {
  await svc.deleteTemplate(ctxOf(req), (req.params as P).id!, req);
  res.status(204).end();
}));

// ───────── Student sessions ─────────
interviewsRouter.get('/sessions/mine', PRACTICE, asyncHandler(async (req, res) => res.json(await svc.mySessions(ctxOf(req)))));
interviewsRouter.post('/sessions', PRACTICE, validate({ body: s.startBody }), asyncHandler(async (req, res) => res.status(201).json(await svc.startSession(ctxOf(req), req.body, req))));
interviewsRouter.get('/sessions/mine/:id', PRACTICE, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.studentView(ctxOf(req), (req.params as P).id!))));
interviewsRouter.post('/sessions/mine/:id/start', PRACTICE, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.startAssigned(ctxOf(req), (req.params as P).id!, req))));
interviewsRouter.post('/sessions/mine/:id/answer', PRACTICE, validate({ params: byId, body: s.answerBody }), asyncHandler(async (req, res) => res.json(await svc.answer(ctxOf(req), (req.params as P).id!, req.body.text, req, req.body.modality))));
interviewsRouter.post('/sessions/mine/:id/end', PRACTICE, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.endEarly(ctxOf(req), (req.params as P).id!))));
interviewsRouter.post('/sessions/mine/:id/feedback/retry', PRACTICE, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.retryFeedback(ctxOf(req), (req.params as P).id!))));

// ───────── Staff review ─────────
interviewsRouter.get('/sessions', REVIEW, validate({ query: s.sessionListQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.listSessions(ctxOf(req), req.query as unknown as z.infer<typeof s.sessionListQuery>));
}));
interviewsRouter.get('/sessions/:id', REVIEW, validate({ params: byId }), asyncHandler(async (req, res) => res.json(await svc.staffSession(ctxOf(req), (req.params as P).id!))));
interviewsRouter.post('/sessions/:id/reviews', REVIEW, validate({ params: byId, body: s.reviewBody }), asyncHandler(async (req, res) => res.status(201).json(await svc.addReview(ctxOf(req), (req.params as P).id!, req.body, req))));
