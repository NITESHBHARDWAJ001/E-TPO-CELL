import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './experiences.service.js';

/** Access is checked in the service: students, graduates and staff all use these, with different rights. */
export const experiencesRouter = Router({ mergeParams: true });
const id = z.object({ orgId: cuidParam, id: cuidParam });

experiencesRouter.get('/experiences', validate({ query: svc.listQuery }), asyncHandler(async (req, res) => { res.json(await svc.list(ctxOf(req), req.query as unknown as z.infer<typeof svc.listQuery>)); }));
experiencesRouter.get('/experiences/companies', validate({ query: z.object({ q: z.string().trim().max(100).optional() }) }), asyncHandler(async (req, res) => { res.json(await svc.companies(ctxOf(req), (req.query as { q?: string }).q)); }));
experiencesRouter.get('/experiences/companies/:id', validate({ params: id }), asyncHandler(async (req, res) => { res.json(await svc.companyBrief(ctxOf(req), req.params.id!)); }));
experiencesRouter.post('/experiences', validate({ body: svc.experienceBody }), asyncHandler(async (req, res) => { res.status(201).json(await svc.save(ctxOf(req), null, req.body, req)); }));
experiencesRouter.put('/experiences/:id', validate({ params: id, body: svc.experienceBody }), asyncHandler(async (req, res) => { res.json(await svc.save(ctxOf(req), req.params.id!, req.body, req)); }));
experiencesRouter.delete('/experiences/:id', validate({ params: id }), asyncHandler(async (req, res) => { await svc.remove(ctxOf(req), req.params.id!, req); res.status(204).end(); }));
experiencesRouter.post('/experiences/:id/review', validate({ params: id, body: svc.reviewBody }), asyncHandler(async (req, res) => { await svc.review(ctxOf(req), req.params.id!, req.body, req); res.status(204).end(); }));
