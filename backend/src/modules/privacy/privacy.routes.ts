import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { authenticate, authenticateBeforeTerms, authOf, requirePlatformAdmin } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { LEGAL_VERSION, recordConsent } from './consent.js';
import * as svc from './privacy.service.js';

export const privacyRouter = Router();
// Open before the terms are accepted: people keep their data rights even if they refuse.
privacyRouter.use(authenticateBeforeTerms);

privacyRouter.post('/consent', validate({ body: z.object({ acceptTerms: z.literal(true), isAdult: z.literal(true) }) }), asyncHandler(async (req, res) => {
  await recordConsent(authOf(req).userId, req);
  res.status(201).json({ version: LEGAL_VERSION });
}));
privacyRouter.get('/export', authLimiter, asyncHandler(async (req, res) => {
  const { userId } = authOf(req);
  const data = await svc.exportData(userId);
  await audit({ action: 'privacy.data_exported', entityType: 'User', entityId: userId, actorUserId: userId, req });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
  res.json(data);
}));
privacyRouter.get('/requests', asyncHandler(async (req, res) => res.json({ items: await svc.myRequests(authOf(req).userId) })));
privacyRouter.post('/requests', validate({ body: svc.requestBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.createRequest(authOf(req).userId, req.body, req));
}));

export const privacyAdminRouter = Router();
privacyAdminRouter.use(authenticate, requirePlatformAdmin);
const byId = z.object({ id: cuidParam });
privacyAdminRouter.get('/', asyncHandler(async (_req, res) => res.json({ items: await svc.allRequests() })));
privacyAdminRouter.patch('/:id', validate({ params: byId, body: svc.updateBody }), asyncHandler(async (req, res) => {
  res.json(await svc.updateRequest(authOf(req).userId, String(req.params.id), req.body, req));
}));
privacyAdminRouter.post('/:id/erase', validate({ params: byId, body: z.object({ confirm: z.literal('ERASE') }) }), asyncHandler(async (req, res) => {
  res.json(await svc.eraseUser(authOf(req).userId, String(req.params.id), req));
}));
