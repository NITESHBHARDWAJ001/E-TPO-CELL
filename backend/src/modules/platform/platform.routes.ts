import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam, paginationQuery } from '../../lib/http.js';
import { authenticate, authOf, requirePlatformAdmin } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { emailSchema } from '../auth/auth.schemas.js';
import { resetByAdmin } from '../auth/two-factor.service.js';
import * as svc from './platform.service.js';

export const platformRouter = Router();
platformRouter.use(authenticate, requirePlatformAdmin);

const idParams = z.object({ id: cuidParam });
const note = z.string().trim().min(5, 'Add a short note (at least 5 characters)').max(2000);

platformRouter.get('/stats', asyncHandler(async (_req, res) => res.json(await svc.platformStats())));
platformRouter.get('/integrations', (_req, res) => res.json({ items: svc.integrationHealth() }));

// ── Organization registration requests ──
platformRouter.get(
  '/organization-requests',
  validate({ query: paginationQuery.extend({ status: z.enum(['PENDING', 'INFO_REQUESTED', 'APPROVED', 'REJECTED']).optional() }) }),
  asyncHandler(async (req, res) => res.json(await svc.listRequests(req.query as never))),
);
platformRouter.get(
  '/organization-requests/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.getRequest(req.params.id!))),
);
platformRouter.post(
  '/organization-requests/:id/approve',
  validate({ params: idParams, body: z.object({ note: z.string().trim().max(2000).optional() }) }),
  asyncHandler(async (req, res) => {
    const org = await svc.approveRequest(req.params.id!, authOf(req).userId, req.body.note, req);
    res.json({ organizationId: org.id, slug: org.slug });
  }),
);
platformRouter.post(
  '/organization-requests/:id/reject',
  validate({ params: idParams, body: z.object({ note }) }),
  asyncHandler(async (req, res) => {
    await svc.rejectRequest(req.params.id!, authOf(req).userId, req.body.note, req);
    res.json({ ok: true });
  }),
);
platformRouter.post(
  '/organization-requests/:id/request-info',
  validate({ params: idParams, body: z.object({ note }) }),
  asyncHandler(async (req, res) => {
    await svc.requestInfo(req.params.id!, authOf(req).userId, req.body.note, req);
    res.json({ ok: true });
  }),
);

// ── Organizations ──
platformRouter.get(
  '/organizations',
  validate({ query: paginationQuery.extend({ status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional() }) }),
  asyncHandler(async (req, res) => res.json(await svc.listOrganizations(req.query as never))),
);
platformRouter.get(
  '/organizations/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.getOrganization(req.params.id!))),
);
platformRouter.post(
  '/organizations/:id/status',
  validate({ params: idParams, body: z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']), reason: note }) }),
  asyncHandler(async (req, res) => {
    const org = await svc.setOrganizationStatus(req.params.id!, req.body.status, req.body.reason, authOf(req).userId, req);
    res.json({ id: org.id, status: org.status });
  }),
);
platformRouter.post(
  '/organizations/:id/admin-invitations',
  validate({ params: idParams, body: z.object({ email: emailSchema }) }),
  asyncHandler(async (req, res) => {
    await svc.resendAdminInvitation(req.params.id!, req.body.email, authOf(req).userId, req);
    res.status(201).json({ ok: true });
  }),
);

// ── Users ──
platformRouter.get(
  '/users',
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => res.json(await svc.listUsers(req.query as never))),
);
platformRouter.post(
  '/users/:id/status',
  validate({ params: idParams, body: z.object({ status: z.enum(['ACTIVE', 'DISABLED']) }) }),
  asyncHandler(async (req, res) => {
    await svc.setUserStatus(req.params.id!, req.body.status, authOf(req).userId, req);
    res.json({ ok: true });
  }),
);

platformRouter.post(
  '/users/:id/two-factor/reset',
  validate({ params: idParams, body: z.object({ note }) }),
  asyncHandler(async (req, res) => {
    await resetByAdmin(req.params.id!, authOf(req).userId, req.body.note, req);
    res.json({ ok: true });
  }),
);

// ── Errors ──
platformRouter.get(
  '/errors',
  validate({ query: paginationQuery.extend({ status: z.enum(['open', 'resolved']).default('open') }) }),
  asyncHandler(async (req, res) => res.json(await svc.listErrors(req.query as never))),
);
platformRouter.post(
  '/errors/:id/resolve',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await svc.resolveError(req.params.id!, authOf(req).userId, req);
    res.json({ ok: true });
  }),
);

// ── Audit ──
platformRouter.get(
  '/audit-logs',
  validate({ query: paginationQuery.extend({ organizationId: cuidParam.optional(), action: z.string().max(80).optional() }) }),
  asyncHandler(async (req, res) => res.json(await svc.listAuditLogs(req.query as never))),
);
