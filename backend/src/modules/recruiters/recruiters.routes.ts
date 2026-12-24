/**
 * Recruiter routes:
 *  - `recruitersStaffRouter`: mounted inside orgRouter, for staff with `recruiter.manage`.
 *  - `recruiterInvitationsRouter`: public preview + authenticated acceptance (/api/recruiter-invitations).
 *  - `recruiterPortalRouter`: the recruiter's own portal (/api/recruiter), scoped per Recruiter record.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { authenticate, authOf, ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { authLimiter } from '../../middleware/security.js';
import { storage } from '../../services/storage/index.js';
import { feedbackBody, resultsBody } from '../placements/placements.schemas.js';
import * as svc from './recruiters.service.js';

// ───────── Staff ─────────

export const recruitersStaffRouter = Router({ mergeParams: true });
const org = z.object({ orgId: cuidParam });
const orgId = org.extend({ id: cuidParam });

recruitersStaffRouter.get('/recruiters', requirePermission('recruiter.manage'), validate({ query: z.object({ companyId: cuidParam.optional() }) }), asyncHandler(async (req, res) => {
  res.json(await svc.listRecruiters(ctxOf(req), (req.query as { companyId?: string }).companyId));
}));
recruitersStaffRouter.post('/recruiters/invitations', requirePermission('recruiter.manage'), validate({ body: svc.inviteBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.inviteRecruiter(ctxOf(req), req.body, req));
}));
recruitersStaffRouter.delete('/recruiters/invitations/:id', requirePermission('recruiter.manage'), validate({ params: orgId }), asyncHandler(async (req, res) => {
  await svc.revokeInvitation(ctxOf(req), req.params.id!, req);
  res.status(204).end();
}));
recruitersStaffRouter.patch('/recruiters/:id', requirePermission('recruiter.manage'), validate({ params: orgId, body: svc.recruiterStatusBody }), asyncHandler(async (req, res) => {
  await svc.setRecruiterStatus(ctxOf(req), req.params.id!, req.body.status, req);
  res.json({ ok: true });
}));

// ───────── Invitations ─────────

export const recruiterInvitationsRouter = Router();
const tokenParams = z.object({ token: z.string().min(20).max(200) });

recruiterInvitationsRouter.get('/:token', authLimiter, validate({ params: tokenParams }), asyncHandler(async (req, res) => {
  res.json(await svc.previewRecruiterInvitation(req.params.token!));
}));
recruiterInvitationsRouter.post('/:token/accept', authenticate, authLimiter, validate({ params: tokenParams }), asyncHandler(async (req, res) => {
  res.json(await svc.acceptRecruiterInvitation(req.params.token!, authOf(req).userId, req));
}));

// ───────── Portal ─────────

export const recruiterPortalRouter = Router();
recruiterPortalRouter.use(authenticate);

const rid = z.object({ rid: cuidParam });
const rDrive = rid.extend({ id: cuidParam });
const rc = (req: Request) => svc.loadRecruiterContext(authOf(req).userId, req.params.rid!);

recruiterPortalRouter.get('/accounts', asyncHandler(async (req, res) => {
  res.json({ items: await svc.listMyRecruiterAccounts(authOf(req).userId) });
}));
recruiterPortalRouter.get('/:rid', validate({ params: rid }), asyncHandler(async (req, res) => {
  res.json(await svc.overview(await rc(req)));
}));
recruiterPortalRouter.patch('/:rid/company', validate({ params: rid, body: svc.recruiterCompanyBody }), asyncHandler(async (req, res) => {
  await svc.updateCompanyProfile(await rc(req), req.body, req);
  res.json({ ok: true });
}));
recruiterPortalRouter.get('/:rid/offers', validate({ params: rid }), asyncHandler(async (req, res) => {
  res.json({ items: await svc.recruiterOffers(await rc(req)) });
}));
recruiterPortalRouter.post('/:rid/drives', validate({ params: rid, body: svc.proposeDriveBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.proposeDrive(await rc(req), req.body, req));
}));
recruiterPortalRouter.get('/:rid/drives/:id', validate({ params: rDrive, query: svc.candidatePageQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.driveForRecruiter(await rc(req), req.params.id!, req.query as unknown as z.infer<typeof svc.candidatePageQuery>));
}));
recruiterPortalRouter.post('/:rid/drives/:id/stages/:stageId/results', validate({ params: rDrive.extend({ stageId: cuidParam }), body: resultsBody }), asyncHandler(async (req, res) => {
  res.json(await svc.recruiterResults(await rc(req), req.params.id!, req.params.stageId!, req.body.results, req));
}));
recruiterPortalRouter.put('/:rid/drives/:id/interviews/:interviewId/feedback', validate({ params: rDrive.extend({ interviewId: cuidParam }), body: feedbackBody }), asyncHandler(async (req, res) => {
  res.json(await svc.recruiterFeedback(await rc(req), req.params.id!, req.params.interviewId!, req.body));
}));
recruiterPortalRouter.get('/:rid/drives/:id/applications/:appId/resume', validate({ params: rDrive.extend({ appId: cuidParam }) }), asyncHandler(async (req, res) => {
  const file = await svc.recruiterResumeFile(await rc(req), req.params.id!, req.params.appId!, req);
  const stream = await storage.open(file.storageKey);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.sizeBytes));
  res.setHeader('Content-Disposition', `attachment; filename="${file.originalName.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}));
