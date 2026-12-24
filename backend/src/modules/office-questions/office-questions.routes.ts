import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './office-questions.service.js';

/** Access is checked in the service: students and staff use the same routes with different rights. */
export const officeQuestionsRouter = Router({ mergeParams: true });
const id = z.object({ orgId: cuidParam, id: cuidParam });

officeQuestionsRouter.get('/office-questions', validate({ query: svc.listQuery }), asyncHandler(async (req, res) => { res.json(await svc.list(ctxOf(req), req.query as unknown as z.infer<typeof svc.listQuery>)); }));
officeQuestionsRouter.post('/office-questions', validate({ body: svc.askBody }), asyncHandler(async (req, res) => { res.status(201).json(await svc.ask(ctxOf(req), req.body, req)); }));
officeQuestionsRouter.get('/office-questions/:id', validate({ params: id }), asyncHandler(async (req, res) => { res.json(await svc.get(ctxOf(req), req.params.id!)); }));
officeQuestionsRouter.post('/office-questions/:id/messages', validate({ params: id, body: svc.replyBody }), asyncHandler(async (req, res) => { await svc.reply(ctxOf(req), req.params.id!, req.body.body, req); res.status(204).end(); }));
officeQuestionsRouter.post('/office-questions/:id/close', validate({ params: id }), asyncHandler(async (req, res) => { await svc.close(ctxOf(req), req.params.id!, req); res.status(204).end(); }));
officeQuestionsRouter.put('/office-questions/:id/published', validate({ params: id, body: svc.publishBody }), asyncHandler(async (req, res) => { await svc.publish(ctxOf(req), req.params.id!, req.body, req); res.status(204).end(); }));
officeQuestionsRouter.delete('/office-questions/:id/published', validate({ params: id }), asyncHandler(async (req, res) => { await svc.publish(ctxOf(req), req.params.id!, null, req); res.status(204).end(); }));
