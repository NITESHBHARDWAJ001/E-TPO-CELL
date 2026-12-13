import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './ai.service.js';
import { draftOutreach, outreachDraftBody } from './outreach-draft.js';
import * as s from './ai.schemas.js';

export const aiRouter = Router({ mergeParams: true });
const org = z.object({ orgId: cuidParam });

// Any member can see whether AI is available and how much of their daily allowance is left.
aiRouter.get('/status', asyncHandler(async (req, res) => res.json(await svc.status(ctxOf(req)))));
aiRouter.post('/questions/generate', requirePermission('assessment.manage'), validate({ params: org, body: s.generateQuestionsBody }), asyncHandler(async (req, res) => {
  res.json(await svc.generateQuestions(ctxOf(req), req.body));
}));
aiRouter.post('/learning/draft', requirePermission('preparation.program.create'), validate({ params: org, body: s.draftProgrammeBody }), asyncHandler(async (req, res) => {
  res.json(await svc.draftProgramme(ctxOf(req), req.body));
}));
aiRouter.post('/submissions/:id/feedback-draft', requirePermission('preparation.task.review'), validate({ params: org.extend({ id: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await svc.draftFeedback(ctxOf(req), (req.params as Record<string, string>).id!));
}));
aiRouter.post('/outreach/draft', requirePermission('company.outreach.create'), validate({ params: org, body: outreachDraftBody }), asyncHandler(async (req, res) => {
  res.json(await draftOutreach(ctxOf(req), req.body));
}));
