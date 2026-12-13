import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { activeConnection, completeConsent, disconnect, googleConfigured, startConsent } from './google.js';
import * as outreach from './outreach.service.js';

const orgParams = z.object({ orgId: cuidParam });
const companyParams = orgParams.extend({ id: cuidParam });

/** Mounted inside orgRouter. */
export const integrationsRouter = Router({ mergeParams: true });
const CONNECT = requirePermission('company.outreach.create', 'company.outreach.approve');

integrationsRouter.get('/integrations/google', CONNECT, asyncHandler(async (req, res) => {
  const conn = googleConfigured() ? await activeConnection(ctxOf(req).userId) : null;
  res.json({ configured: googleConfigured(), connected: Boolean(conn), email: conn?.email ?? null, limits: outreach.limits() });
}));

integrationsRouter.post('/integrations/google/start', CONNECT, asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  res.json({ url: await startConsent(ctx.userId, ctx.organizationId) });
}));

integrationsRouter.delete('/integrations/google', CONNECT, asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  await disconnect(ctx.userId);
  await audit({ action: 'mail.disconnected', entityType: 'MailConnection', organizationId: ctx.organizationId, req });
  res.status(204).end();
}));

integrationsRouter.get('/companies/:id/outreach', requirePermission('company.read'), validate({ params: companyParams }), asyncHandler(async (req, res) => {
  res.json(await outreach.listOutreach(ctxOf(req), req.params.id!));
}));

integrationsRouter.post('/companies/:id/outreach/send', requirePermission('company.outreach.approve'), validate({ params: companyParams, body: outreach.sendBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await outreach.sendOutreach(ctxOf(req), req.params.id!, req.body, req));
}));

/** Public callback Google redirects the browser to. Mounted at /api/integrations (no bearer token: identity comes from the one-time state). */
export const googleCallbackRouter = Router();
googleCallbackRouter.get('/google/callback', asyncHandler(async (req, res) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const back = (orgId: string | null, status: string) => res.redirect(`${env.APP_URL}${orgId ? `/app/org/${orgId}/companies` : '/app'}?gmail=${status}`);
  if (error || !code || !state) {
    return back(null, 'cancelled');
  }
  const r = await completeConsent(code, state);
  if (r.ok) await audit({ action: 'mail.connected', entityType: 'MailConnection', organizationId: r.organizationId, actorUserId: r.userId, metadata: { provider: 'GOOGLE' }, req });
  return back(r.organizationId, r.ok ? 'connected' : r.reason);
}));
