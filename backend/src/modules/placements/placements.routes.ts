/** Placement routes. Mounted inside orgRouter (authenticate + orgContext applied). */
import express, { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as drives from './drives.service.js';
import * as apps from './applications.service.js';
import * as offers from './offers.service.js';
import * as s from './placements.schemas.js';

export const placementsRouter = Router({ mergeParams: true });

const org = z.object({ orgId: cuidParam });
const drive = org.extend({ id: cuidParam });
const stage = drive.extend({ stageId: cuidParam });
const app = drive.extend({ appId: cuidParam });
const panel = drive.extend({ panelId: cuidParam });
const interview = drive.extend({ interviewId: cuidParam });
const offer = org.extend({ id: cuidParam });
type P = Record<string, string>;

const studentOnly = (req: express.Request) => {
  if (ctxOf(req).userType !== 'STUDENT_ALUMNI') throw forbidden();
};

// ───────── Organization-level ─────────

placementsRouter.get('/placements/stats', requirePermission('placement.application.read'), validate({ query: s.statsQuery }), asyncHandler(async (req, res) => {
  res.json(await drives.placementStats(ctxOf(req), (req.query as { batchId?: string }).batchId));
}));

placementsRouter.get('/placements/policy', requirePermission('placement.drive.read', 'placement.policy.manage'), asyncHandler(async (req, res) => {
  res.json(await drives.getPolicy(ctxOf(req)));
}));

placementsRouter.put('/placements/policy', requirePermission('placement.policy.manage'), validate({ body: s.policyBody }), asyncHandler(async (req, res) => {
  res.json(await drives.setPolicy(ctxOf(req), req.body.rules, req));
}));

placementsRouter.post('/placements/eligibility-preview', requirePermission('placement.drive.create', 'placement.drive.manage', 'placement.policy.manage'), validate({ body: s.eligibilityPreviewBody }), asyncHandler(async (req, res) => {
  res.json(await drives.eligibilityPreview(ctxOf(req), req.body));
}));

// ───────── Drives (staff) ─────────

placementsRouter.get('/drives', requirePermission('placement.drive.read'), validate({ query: s.driveListQuery }), asyncHandler(async (req, res) => {
  res.json(await drives.listDrives(ctxOf(req), req.query as unknown as z.infer<typeof s.driveListQuery>));
}));

placementsRouter.post('/drives', requirePermission('placement.drive.create'), validate({ body: s.createDriveBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await drives.createDrive(ctxOf(req), req.body, req));
}));

placementsRouter.get('/drives/:id', requirePermission('placement.drive.read'), validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await drives.getDrive(ctxOf(req), req.params.id!));
}));

placementsRouter.patch('/drives/:id', requirePermission('placement.drive.manage'), validate({ params: drive, body: s.updateDriveBody }), asyncHandler(async (req, res) => {
  res.json(await drives.updateDrive(ctxOf(req), req.params.id!, req.body, req));
}));

placementsRouter.put('/drives/:id/stages', requirePermission('placement.drive.manage'), validate({ params: drive, body: s.stagesBody }), asyncHandler(async (req, res) => {
  await drives.replaceStages(ctxOf(req), req.params.id!, req.body.stages, req);
  res.status(204).end();
}));

placementsRouter.post('/drives/:id/status', requirePermission('placement.drive.manage'), validate({ params: drive, body: s.driveStatusBody }), asyncHandler(async (req, res) => {
  res.json(await drives.setDriveStatus(ctxOf(req), req.params.id!, req.body.status, req.body.note ?? null, req));
}));

placementsRouter.delete('/drives/:id', requirePermission('placement.drive.manage'), validate({ params: drive }), asyncHandler(async (req, res) => {
  await drives.deleteDrive(ctxOf(req), req.params.id!, req);
  res.status(204).end();
}));

placementsRouter.get('/drives/:id/eligibility', requirePermission('placement.drive.read'), validate({ params: drive, query: s.eligibilityListQuery }), asyncHandler(async (req, res) => {
  res.json(await drives.eligibilityList(ctxOf(req), req.params.id!, req.query as unknown as z.infer<typeof s.eligibilityListQuery>));
}));

// ───────── Applications & results (staff) ─────────

placementsRouter.get('/drives/:id/applications', requirePermission('placement.application.read'), validate({ params: drive, query: s.applicationListQuery }), asyncHandler(async (req, res) => {
  res.json(await apps.listApplications(ctxOf(req), req.params.id!, req.query as unknown as z.infer<typeof s.applicationListQuery>));
}));

placementsRouter.get('/drives/:id/applications/:appId', requirePermission('placement.application.read'), validate({ params: app }), asyncHandler(async (req, res) => {
  res.json(await apps.applicationDetail(ctxOf(req), req.params.id!, req.params.appId!));
}));

placementsRouter.post('/drives/:id/stages/:stageId/results', requirePermission('placement.drive.manage', 'placement.interview.manage'), validate({ params: stage, body: s.resultsBody }), asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  drives.assertStaff(ctx);
  const p = req.params as P;
  res.json(await apps.recordResults(ctx, p.id!, p.stageId!, req.body.results, { kind: 'STAFF', userId: ctx.userId }, req));
}));

placementsRouter.post('/drives/:id/stages/:stageId/publish', requirePermission('placement.result.publish'), validate({ params: stage }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await apps.publishResults(ctxOf(req), p.id!, p.stageId!, req));
}));

placementsRouter.post('/drives/:id/release', requirePermission('recruiter.manage'), validate({ params: drive, body: s.releaseBody }), asyncHandler(async (req, res) => {
  res.json(await apps.releaseToRecruiters(ctxOf(req), req.params.id!, req.body.applicationIds, req.body.release, req));
}));

// ───────── Interviews, panels, feedback ─────────

placementsRouter.post('/drives/:id/panels', requirePermission('placement.interview.manage'), validate({ params: drive, body: s.panelBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await apps.upsertPanel(ctxOf(req), req.params.id!, null, req.body));
}));

placementsRouter.put('/drives/:id/panels/:panelId', requirePermission('placement.interview.manage'), validate({ params: panel, body: s.panelBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await apps.upsertPanel(ctxOf(req), p.id!, p.panelId!, req.body));
}));

placementsRouter.delete('/drives/:id/panels/:panelId', requirePermission('placement.interview.manage'), validate({ params: panel }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await apps.deletePanel(ctxOf(req), p.id!, p.panelId!);
  res.status(204).end();
}));

placementsRouter.get('/drives/:id/interviews', requirePermission('placement.application.read', 'placement.interview.manage'), validate({ params: drive, query: z.object({ stageId: z.string().max(40).optional() }) }), asyncHandler(async (req, res) => {
  res.json({ items: await apps.listInterviews(ctxOf(req), req.params.id!, (req.query as { stageId?: string }).stageId) });
}));

placementsRouter.post('/drives/:id/interviews', requirePermission('placement.interview.manage'), validate({ params: drive, body: s.scheduleBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await apps.scheduleInterviews(ctxOf(req), req.params.id!, req.body, req));
}));

placementsRouter.patch('/drives/:id/interviews/:interviewId', requirePermission('placement.interview.manage'), validate({ params: interview, body: s.interviewUpdateBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await apps.updateInterview(ctxOf(req), p.id!, p.interviewId!, req.body);
  res.status(204).end();
}));

placementsRouter.put('/drives/:id/interviews/:interviewId/feedback', requirePermission('placement.interview.manage'), validate({ params: interview, body: s.feedbackBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await apps.staffFeedback(ctxOf(req), p.id!, p.interviewId!, req.body));
}));

// ───────── Attendance ─────────

placementsRouter.post('/drives/:id/stages/:stageId/attendance-code', requirePermission('placement.drive.manage', 'placement.interview.manage'), validate({ params: stage }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await apps.createAttendanceCode(ctxOf(req), p.id!, p.stageId!));
}));

placementsRouter.post('/drives/:id/stages/:stageId/attendance', requirePermission('placement.drive.manage', 'placement.interview.manage'), validate({ params: stage, body: s.manualAttendanceBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await apps.markAttendanceManually(ctxOf(req), p.id!, p.stageId!, req.body.applicationIds, req.body.present));
}));

// ───────── Offers (staff) ─────────

placementsRouter.get('/offers', requirePermission('placement.offer.manage', 'placement.application.read'), validate({ query: s.offerListQuery }), asyncHandler(async (req, res) => {
  res.json(await offers.listOffers(ctxOf(req), req.query as unknown as z.infer<typeof s.offerListQuery>));
}));

placementsRouter.post('/offers', requirePermission('placement.offer.manage'), validate({ body: s.offerBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await offers.createOffer(ctxOf(req), req.body, req));
}));

placementsRouter.patch('/offers/:id', requirePermission('placement.offer.manage'), validate({ params: offer, body: s.offerUpdateBody }), asyncHandler(async (req, res) => {
  await offers.updateOffer(ctxOf(req), req.params.id!, req.body, req);
  res.status(204).end();
}));

placementsRouter.put(
  '/offers/:id/letter',
  requirePermission('placement.offer.manage'),
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '10mb' }),
  validate({ params: offer }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw badRequest('Send the PDF as the request body with Content-Type: application/pdf');
    let name: string | undefined;
    try {
      name = req.header('x-file-name') ? decodeURIComponent(req.header('x-file-name')!) : undefined;
    } catch {
      name = undefined;
    }
    await offers.uploadOfferLetter(ctxOf(req), req.params.id!, req.body, name, req);
    res.status(204).end();
  }),
);

// ───────── Student side ─────────

placementsRouter.get('/opportunities', requirePermission('placement.drive.read'), validate({ query: z.object({ tab: z.enum(['open', 'applied', 'past']).default('open') }) }), asyncHandler(async (req, res) => {
  studentOnly(req);
  res.json({ items: await apps.listOpportunities(ctxOf(req), (req.query as { tab: 'open' | 'applied' | 'past' }).tab) });
}));

placementsRouter.get('/opportunities/:id', requirePermission('placement.drive.read'), validate({ params: drive }), asyncHandler(async (req, res) => {
  studentOnly(req);
  res.json(await apps.getOpportunity(ctxOf(req), req.params.id!));
}));

placementsRouter.get('/opportunities/:id/fit', requirePermission('placement.drive.read'), validate({ params: drive }), asyncHandler(async (req, res) => {
  studentOnly(req);
  res.json(await apps.opportunityFit(ctxOf(req), req.params.id!));
}));

placementsRouter.post('/opportunities/:id/apply', requirePermission('placement.application.apply'), validate({ params: drive, body: s.applyBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await apps.apply(ctxOf(req), req.params.id!, req.body.resumeId, req));
}));

placementsRouter.post('/opportunities/:id/withdraw', requirePermission('placement.application.apply'), validate({ params: drive }), asyncHandler(async (req, res) => {
  await apps.withdraw(ctxOf(req), req.params.id!, req);
  res.status(204).end();
}));

placementsRouter.post('/attendance', requirePermission('placement.application.apply'), validate({ body: s.attendCodeBody }), asyncHandler(async (req, res) => {
  res.json(await apps.markAttendanceByCode(ctxOf(req), req.body.code));
}));

placementsRouter.get('/my-offers', asyncHandler(async (req, res) => {
  studentOnly(req);
  res.json({ items: await offers.myOffers(ctxOf(req)) });
}));

placementsRouter.post('/my-offers/:id/respond', validate({ params: offer, body: s.offerRespondBody }), asyncHandler(async (req, res) => {
  studentOnly(req);
  await offers.respondToOffer(ctxOf(req), req.params.id!, req.body.decision, req);
  res.status(204).end();
}));
