/**
 * Company drive add-on routes:
 *  - `companyDriveRouter`: mounted inside orgRouter (placement office and students).
 *  - `companyDrivePortalRouter`: the company's side (/api/recruiter/:rid/company-drive).
 */
import express, { Router, type Request } from 'express';
import { feedbackBody } from '../placements/placements.schemas.js';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { authenticate, authOf, ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { prisma } from '../../lib/prisma.js';
import { loadRecruiterContext } from '../recruiters/recruiters.service.js';
import * as svc from './company-drive.service.js';
import * as shortlist from './shortlist.service.js';
import * as tests from './test.service.js';
import * as proctor from './proctor.service.js';
import * as interviews from './interview.service.js';
import * as offers from './offer.service.js';
import * as visits from './visit.service.js';
import { storage } from '../../services/storage/index.js';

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

// ───────── Shortlisting ─────────

companyDrivePortalRouter.get('/drives/:id/criteria', validate({ params: rDrive }), asyncHandler(async (req, res) => {
  res.json(await shortlist.listCriteria(await rc(req), (req.params as P).id!));
}));
companyDrivePortalRouter.put('/drives/:id/criteria', validate({ params: rDrive, body: shortlist.criteriaBody }), asyncHandler(async (req, res) => {
  res.json(await shortlist.saveCriteria(await rc(req), (req.params as P).id!, req.body));
}));
companyDrivePortalRouter.delete('/drives/:id/criteria/:criteriaId', validate({ params: rDrive.extend({ criteriaId: cuidParam }) }), asyncHandler(async (req, res) => {
  await shortlist.deleteCriteria(await rc(req), (req.params as P).id!, (req.params as P).criteriaId!);
  res.status(204).end();
}));
companyDrivePortalRouter.post('/drives/:id/shortlist/preview', validate({ params: rDrive, body: shortlist.previewBody }), asyncHandler(async (req, res) => {
  res.json(await shortlist.preview(await rc(req), (req.params as P).id!, req.body));
}));
companyDrivePortalRouter.post('/drives/:id/shortlist', validate({ params: rDrive, body: shortlist.applyBody }), asyncHandler(async (req, res) => {
  res.json(await shortlist.apply(await rc(req), (req.params as P).id!, req.body, req));
}));

// ───────── Company tests ─────────

const rStage = rDrive.extend({ stageId: cuidParam });
companyDrivePortalRouter.get('/drives/:id/stages/:stageId/test', validate({ params: rStage }), asyncHandler(async (req, res) => {
  res.json(await tests.companyGet(await rc(req), (req.params as P).id!, (req.params as P).stageId!));
}));
companyDrivePortalRouter.put('/drives/:id/stages/:stageId/test', validate({ params: rStage, body: tests.testBody }), asyncHandler(async (req, res) => {
  res.json(await tests.companySave(await rc(req), (req.params as P).id!, (req.params as P).stageId!, req.body));
}));
companyDrivePortalRouter.post('/drives/:id/stages/:stageId/test/submit', validate({ params: rStage }), asyncHandler(async (req, res) => {
  res.json(await tests.companySubmit(await rc(req), (req.params as P).id!, (req.params as P).stageId!));
}));

const testParams = org.extend({ testId: cuidParam });
companyDriveRouter.get('/company-drive/drives/:id/tests', requirePermission('placement.drive.read'), validate({ params: drive, query: z.object({ q: z.string().trim().max(80).optional() }) }), asyncHandler(async (req, res) => {
  res.json(await tests.staffList(ctxOf(req), (req.params as P).id!, req.query.q as string | undefined));
}));
companyDriveRouter.post('/company-drive/tests/:testId/decision', requirePermission('placement.drive.manage'), validate({ params: testParams, body: tests.decisionBody }), asyncHandler(async (req, res) => {
  res.json(await tests.decide(ctxOf(req), (req.params as P).testId!, req.body, req));
}));
companyDriveRouter.delete('/company-drive/tests/:testId/attempts/:attemptId', requirePermission('placement.drive.manage'), validate({ params: testParams.extend({ attemptId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await tests.allowRetake(ctxOf(req), (req.params as P).testId!, (req.params as P).attemptId!, req));
}));

const apply = requirePermission('placement.application.apply');
companyDriveRouter.get('/company-drive/journey/:id/tests', apply, validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await tests.studentList(ctxOf(req), (req.params as P).id!));
}));
companyDriveRouter.get('/company-drive/my-tests/:testId', apply, validate({ params: testParams }), asyncHandler(async (req, res) => {
  res.json(await tests.studentGet(ctxOf(req), (req.params as P).testId!));
}));
companyDriveRouter.post('/company-drive/my-tests/:testId/start', apply, validate({ params: testParams, body: tests.startBody }), asyncHandler(async (req, res) => {
  res.json(await tests.start(ctxOf(req), (req.params as P).testId!, req.body.captureConsent));
}));
companyDriveRouter.put('/company-drive/my-tests/:testId/answer', apply, validate({ params: testParams, body: tests.answerBody }), asyncHandler(async (req, res) => {
  res.json(await tests.answer(ctxOf(req), (req.params as P).testId!, req.body));
}));
companyDriveRouter.post('/company-drive/my-tests/:testId/event', apply, validate({ params: testParams, body: tests.eventBody }), asyncHandler(async (req, res) => {
  res.json(await tests.event(ctxOf(req), (req.params as P).testId!, req.body));
}));
companyDriveRouter.post('/company-drive/my-tests/:testId/submit', apply, validate({ params: testParams, body: tests.sessionBody }), asyncHandler(async (req, res) => {
  res.json(await tests.submit(ctxOf(req), (req.params as P).testId!, req.body.sessionKey));
}));

// ───────── Camera and screen photos ─────────

const photo = express.raw({ type: 'image/jpeg', limit: proctor.CAPTURE_MAX_BYTES });
companyDriveRouter.post('/company-drive/my-tests/:testId/capture/:kind', apply, validate({ params: testParams.extend({ kind: z.enum(proctor.CAPTURE_KINDS) }) }), photo, asyncHandler(async (req, res) => {
  res.json(await proctor.saveCapture(ctxOf(req), (req.params as P).testId!, req.get('x-test-session') ?? '', (req.params as P).kind as proctor.CaptureKind, req.body));
}));

const manage = requirePermission('placement.drive.manage');
const attemptParams = testParams.extend({ attemptId: cuidParam });
companyDriveRouter.get('/company-drive/tests/:testId/attempts/:attemptId/photos', manage, validate({ params: attemptParams }), asyncHandler(async (req, res) => {
  res.json(await proctor.listCaptures(ctxOf(req), (req.params as P).testId!, (req.params as P).attemptId!, req));
}));
companyDriveRouter.get('/company-drive/tests/:testId/attempts/:attemptId/photos/:captureId', manage, validate({ params: attemptParams.extend({ captureId: cuidParam }) }), asyncHandler(async (req, res) => {
  const f = await proctor.openCapture(ctxOf(req), (req.params as P).testId!, (req.params as P).attemptId!, (req.params as P).captureId!, req);
  res.set({ 'Content-Type': 'image/jpeg', 'Content-Length': String(f.size), 'Cache-Control': 'no-store', 'Content-Disposition': 'inline' });
  f.stream.pipe(res);
}));
companyDriveRouter.put('/company-drive/tests/:testId/attempts/:attemptId/hold', manage, validate({ params: attemptParams, body: proctor.holdBody }), asyncHandler(async (req, res) => {
  res.json(await proctor.setHold(ctxOf(req), (req.params as P).testId!, (req.params as P).attemptId!, req.body.hold, req));
}));
companyDriveRouter.put('/company-drive/tests/:testId/exemptions', manage, validate({ params: testParams, body: proctor.exemptionBody }), asyncHandler(async (req, res) => {
  res.json(await proctor.exempt(ctxOf(req), (req.params as P).testId!, req.body, req));
}));
companyDriveRouter.delete('/company-drive/tests/:testId/exemptions/:applicationId', manage, validate({ params: testParams.extend({ applicationId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await proctor.removeExemption(ctxOf(req), (req.params as P).testId!, (req.params as P).applicationId!, req));
}));

// ───────── Interviews: company ─────────

const interviewerParams = rDrive.extend({ interviewerId: cuidParam });
companyDrivePortalRouter.get('/drives/:id/interviews', validate({ params: rDrive }), asyncHandler(async (req, res) => {
  res.json(await interviews.companyView(await rc(req), (req.params as P).id!));
}));
companyDrivePortalRouter.post('/drives/:id/interviewers', validate({ params: rDrive, body: interviews.interviewerBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await interviews.addInterviewer(await rc(req), (req.params as P).id!, req.body));
}));
companyDrivePortalRouter.post('/drives/:id/interviewers/:interviewerId/link', validate({ params: interviewerParams }), asyncHandler(async (req, res) => {
  res.json(await interviews.renewLink(await rc(req), (req.params as P).id!, (req.params as P).interviewerId!));
}));
companyDrivePortalRouter.delete('/drives/:id/interviewers/:interviewerId', validate({ params: interviewerParams }), asyncHandler(async (req, res) => {
  res.json(await interviews.revokeByCompany(await rc(req), (req.params as P).id!, (req.params as P).interviewerId!));
}));
companyDrivePortalRouter.post('/drives/:id/interview-plans', validate({ params: rDrive, body: interviews.planBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await interviews.propose(await rc(req), (req.params as P).id!, req.body));
}));
companyDrivePortalRouter.delete('/drives/:id/interview-plans/:planId', validate({ params: rDrive.extend({ planId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await interviews.withdrawPlan(await rc(req), (req.params as P).id!, (req.params as P).planId!));
}));

// ───────── Interviews: placement office ─────────

companyDriveRouter.get('/company-drive/drives/:id/interview-plans', requirePermission('placement.drive.read'), validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await interviews.officeView(ctxOf(req), (req.params as P).id!));
}));
companyDriveRouter.post('/company-drive/drives/:id/interview-plans/:planId/decision', manage, validate({ params: drive.extend({ planId: cuidParam }), body: interviews.planDecisionBody }), asyncHandler(async (req, res) => {
  res.json(await interviews.decidePlan(ctxOf(req), (req.params as P).id!, (req.params as P).planId!, req.body, req));
}));
companyDriveRouter.delete('/company-drive/drives/:id/interviewers/:interviewerId', manage, validate({ params: drive.extend({ interviewerId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await interviews.revokeByOffice(ctxOf(req), (req.params as P).id!, (req.params as P).interviewerId!, req));
}));

// ───────── Interviewers (secret link, no account) ─────────

/** The token travels in a header, never in the address, so it stays out of logs and history on the server. */
export const interviewerRouter = Router();
const linkToken = (req: Request) => req.get('x-interviewer-token');
const slotParams = z.object({ interviewId: cuidParam });
interviewerRouter.get('/slots', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await interviews.interviewerView(linkToken(req)));
}));
interviewerRouter.put('/slots/:interviewId/feedback', validate({ params: slotParams, body: feedbackBody }), asyncHandler(async (req, res) => {
  res.json(await interviews.interviewerFeedback(linkToken(req), (req.params as P).interviewId!, req.body));
}));
interviewerRouter.put('/slots/:interviewId/attendance', validate({ params: slotParams, body: interviews.attendanceBody }), asyncHandler(async (req, res) => {
  res.json(await interviews.interviewerAttendance(linkToken(req), (req.params as P).interviewId!, req.body.status, req));
}));

// ───────── Offers ─────────

const pdf = express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '10mb' });
async function sendPdf(res: express.Response, f: { storageKey: string; originalName: string; sizeBytes: number }) {
  res.set({ 'Content-Type': 'application/pdf', 'Content-Length': String(f.sizeBytes), 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.originalName)}` });
  (await storage.open(f.storageKey)).pipe(res);
}
const rProposal = rDrive.extend({ proposalId: cuidParam });

companyDrivePortalRouter.get('/drives/:id/offers', validate({ params: rDrive }), asyncHandler(async (req, res) => {
  res.json(await offers.companyView(await rc(req), (req.params as P).id!));
}));
companyDrivePortalRouter.post('/drives/:id/offers', validate({ params: rDrive, body: offers.offerProposalBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await offers.propose(await rc(req), (req.params as P).id!, req.body));
}));
companyDrivePortalRouter.put('/drives/:id/offers/:proposalId/letter', validate({ params: rProposal }), pdf, asyncHandler(async (req, res) => {
  const name = req.get('x-file-name');
  res.json(await offers.uploadLetter(await rc(req), (req.params as P).id!, (req.params as P).proposalId!, req.body, name && safeDecode(name)));
}));
companyDrivePortalRouter.get('/drives/:id/offers/:proposalId/letter', validate({ params: rProposal }), asyncHandler(async (req, res) => {
  await sendPdf(res, await offers.companyLetter(await rc(req), (req.params as P).id!, (req.params as P).proposalId!));
}));
companyDrivePortalRouter.delete('/drives/:id/offers/:proposalId', validate({ params: rProposal }), asyncHandler(async (req, res) => {
  res.json(await offers.withdraw(await rc(req), (req.params as P).id!, (req.params as P).proposalId!));
}));

const offerManage = requirePermission('placement.offer.manage');
const proposalParams = drive.extend({ proposalId: cuidParam });
companyDriveRouter.get('/company-drive/drives/:id/offers', offerManage, validate({ params: drive }), asyncHandler(async (req, res) => {
  res.json(await offers.officeView(ctxOf(req), (req.params as P).id!));
}));
companyDriveRouter.get('/company-drive/drives/:id/offers/:proposalId/letter', offerManage, validate({ params: proposalParams }), asyncHandler(async (req, res) => {
  await sendPdf(res, await offers.officeLetter(ctxOf(req), (req.params as P).id!, (req.params as P).proposalId!, req));
}));
companyDriveRouter.post('/company-drive/drives/:id/offers/:proposalId/decision', offerManage, validate({ params: proposalParams, body: offers.offerDecisionBody }), asyncHandler(async (req, res) => {
  res.json(await offers.decide(ctxOf(req), (req.params as P).id!, (req.params as P).proposalId!, req.body, req));
}));

function safeDecode(v: string) {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

// ───────── Campus visits ─────────

const visitParams = rid.extend({ visitId: cuidParam });
companyDrivePortalRouter.get('/visits', validate({ params: rid }), asyncHandler(async (req, res) => {
  res.json(await visits.companyVisits(await rc(req)));
}));
companyDrivePortalRouter.post('/visits', validate({ params: rid, body: visits.visitBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await visits.requestVisit(await rc(req), req.body));
}));
companyDrivePortalRouter.post('/visits/:visitId/accept', validate({ params: visitParams }), asyncHandler(async (req, res) => {
  res.json(await visits.acceptSuggestion(await rc(req), (req.params as P).visitId!));
}));
companyDrivePortalRouter.post('/visits/:visitId/cancel', validate({ params: visitParams, body: visits.cancelBody }), asyncHandler(async (req, res) => {
  res.json(await visits.cancelByCompany(await rc(req), (req.params as P).visitId!, req.body));
}));

const visitManage = requirePermission('placement.drive.manage');
companyDriveRouter.get('/company-drive/visits', visitManage, asyncHandler(async (req, res) => {
  res.json(await visits.officeVisits(ctxOf(req)));
}));
companyDriveRouter.post('/company-drive/visits/:visitId/decision', visitManage, validate({ params: z.object({ orgId: cuidParam, visitId: cuidParam }), body: visits.visitDecisionBody }), asyncHandler(async (req, res) => {
  res.json(await visits.decideVisit(ctxOf(req), (req.params as P).visitId!, req.body));
}));
