/**
 * Company drive add-on routes:
 *  - `companyDriveRouter`: mounted inside orgRouter (placement office and students).
 *  - `companyDrivePortalRouter`: the company's side (/api/recruiter/:rid/company-drive).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { authenticate, authOf, ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { prisma } from '../../lib/prisma.js';
import { loadRecruiterContext } from '../recruiters/recruiters.service.js';
import * as svc from './company-drive.service.js';

const org = z.object({ orgId: cuidParam });
const drive = org.extend({ id: cuidParam });
const update = org.extend({ updateId: cuidParam });
type P = Record<string, string>;

export const companyDriveRouter = Router({ mergeParams: true });

companyDriveRouter.get('/company-drive/settings', requirePermission('placement.drive.read', 'organization.settings.manage'), asyncHandler(async (req, res) => {
  res.json(await svc.getSetting(ctxOf(req)));
}));
companyDriveRouter.put('/company-drive/settings', requirePermission('organization.settings.manage'), validate({ body: svc.settingBody }), asyncHandler(async (req, res) => {
  res.json(await svc.setSetting(ctxOf(req), req.body.enabled, req));
}));
companyDriveRouter.get('/company-drive/drives/:id', requirePermission('placement.drive.read'), validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await svc.staffView(ctxOf(req), (req.params as P).id!));
}));
companyDriveRouter.put('/company-drive/drives/:id/delegation', requirePermission('placement.drive.manage'), validate({ params: drive, body: svc.delegationBody }), asyncHandler(async (req, res) => {
  res.json(await svc.setDelegation(ctxOf(req), (req.params as P).id!, req.body, req));
}));
companyDriveRouter.post('/company-drive/drives/:id/updates', requirePermission('placement.drive.manage'), validate({ params: drive, body: svc.updateBody }), asyncHandler(async (req, res) => {
  const me = await prisma.user.findUniqueOrThrow({ where: { id: authOf(req).userId }, select: { fullName: true } });
  res.status(201).json(await svc.staffPost(ctxOf(req), (req.params as P).id!, me.fullName, req.body, req));
}));
companyDriveRouter.post('/company-drive/updates/:updateId/approve', requirePermission('placement.drive.manage'), validate({ params: update }), asyncHandler(async (req, res) => {
  res.json(await svc.approve(ctxOf(req), (req.params as P).updateId!, req));
}));
companyDriveRouter.post('/company-drive/updates/:updateId/reject', requirePermission('placement.drive.manage'), validate({ params: update, body: svc.rejectBody }), asyncHandler(async (req, res) => {
  res.json(await svc.reject(ctxOf(req), (req.params as P).updateId!, req.body.reason, req));
}));
companyDriveRouter.get('/company-drive/journey/:id', requirePermission('placement.application.apply'), validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await svc.journey(ctxOf(req), (req.params as P).id!));
}));

// ───────── Company side ─────────

export const companyDrivePortalRouter = Router({ mergeParams: true });
companyDrivePortalRouter.use(authenticate);

const rid = z.object({ rid: cuidParam });
const rDrive = rid.extend({ id: cuidParam });
const rc = (req: Request) => loadRecruiterContext(authOf(req).userId, (req.params as P).rid!);

companyDrivePortalRouter.get('/status', validate({ params: rid }), asyncHandler(async (req, res) => {
  res.json(await svc.companyStatus(await rc(req)));
}));
companyDrivePortalRouter.get('/', validate({ params: rid }), asyncHandler(async (req, res) => {
  res.json(await svc.companyConsole(await rc(req)));
}));
companyDrivePortalRouter.get('/drives/:id', validate({ params: rDrive }), asyncHandler(async (req, res) => {
  res.json(await svc.companyDriveView(await rc(req), (req.params as P).id!));
}));
companyDrivePortalRouter.post('/drives/:id/updates', validate({ params: rDrive, body: svc.updateBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.companyPost(await rc(req), (req.params as P).id!, req.body, req));
}));
companyDrivePortalRouter.post('/drives/:id/updates/:updateId/withdraw', validate({ params: rDrive.extend({ updateId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await svc.companyWithdraw(await rc(req), (req.params as P).id!, (req.params as P).updateId!, req));
}));
