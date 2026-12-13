import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './discovery.service.js';

export const discoveryRouter = Router({ mergeParams: true });
const orgParams = z.object({ orgId: cuidParam });
const RUN = requirePermission('company.discovery.run');

discoveryRouter.get('/discovery', RUN, validate({ params: orgParams }), asyncHandler(async (req, res) => {
  res.json(await svc.discover(ctxOf(req)));
}));

discoveryRouter.post('/discovery/ideas', RUN, validate({ params: orgParams, body: svc.ideasBody }), asyncHandler(async (req, res) => {
  res.json(await svc.ideas(ctxOf(req), req.body));
}));

discoveryRouter.post('/discovery/add', RUN, requirePermission('company.create'), validate({ params: orgParams, body: svc.addBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.addLead(ctxOf(req), req.body, req));
}));
