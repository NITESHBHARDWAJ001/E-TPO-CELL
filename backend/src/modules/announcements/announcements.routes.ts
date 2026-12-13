import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './announcements.service.js';

export const announcementsRouter = Router({ mergeParams: true });
const orgParams = z.object({ orgId: cuidParam });

// Anyone in the organisation can read what was sent to them; only staff with the permission can send.
announcementsRouter.get('/announcements', validate({ params: orgParams }), asyncHandler(async (req, res) => {
  res.json({ items: await svc.listReceived(ctxOf(req)) });
}));
announcementsRouter.get('/announcements/sent', requirePermission('announcement.create'), validate({ params: orgParams }), asyncHandler(async (req, res) => {
  res.json({ items: await svc.listSent(ctxOf(req)), dailyLimit: svc.DAILY_LIMIT });
}));
announcementsRouter.post('/announcements/preview', requirePermission('announcement.create'), validate({ params: orgParams, body: svc.targetBody }), asyncHandler(async (req, res) => {
  res.json(await svc.preview(ctxOf(req), req.body));
}));
announcementsRouter.post('/announcements', requirePermission('announcement.create'), validate({ params: orgParams, body: svc.sendBody }), asyncHandler(async (req, res) => {
  const a = await svc.send(ctxOf(req), req.body, req);
  res.status(201).json({ id: a.id, recipients: a.recipientCount });
}));
