/** Alumni network routes. Mounted inside orgRouter (authenticate + orgContext applied). */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './alumni.service.js';

export const alumniRouter = Router({ mergeParams: true });
const idParams = z.object({ orgId: cuidParam, id: cuidParam });
const reqParams = idParams.extend({ requestId: cuidParam });

// Profile (self)
alumniRouter.get('/alumni/me', asyncHandler(async (req, res) => res.json(await svc.getMyAlumniProfile(ctxOf(req)))));
alumniRouter.patch(
  '/alumni/me',
  validate({ body: svc.alumniProfileBody }),
  asyncHandler(async (req, res) => res.json(await svc.updateMyAlumniProfile(ctxOf(req), req.body))),
);
alumniRouter.post(
  '/alumni/me/confirm',
  asyncHandler(async (req, res) => {
    await svc.confirmMyDetails(ctxOf(req));
    res.status(204).end();
  }),
);
alumniRouter.get('/alumni/details-health', requirePermission('alumni.read'), asyncHandler(async (req, res) => res.json(await svc.detailsHealth(ctxOf(req)))));
alumniRouter.post(
  '/alumni/ask-to-confirm',
  requirePermission('announcement.create'),
  validate({ body: z.object({ graduationYear: z.number().int().min(1950).max(2100).nullish() }) }),
  asyncHandler(async (req, res) => res.json(await svc.askToConfirm(ctxOf(req), req.body.graduationYear ?? null, req))),
);
alumniRouter.post(
  '/alumni/me/employments',
  validate({ body: svc.employmentBody }),
  asyncHandler(async (req, res) => res.status(201).json(await svc.addEmployment(ctxOf(req), req.body))),
);
alumniRouter.delete(
  '/alumni/me/employments/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await svc.deleteEmployment(ctxOf(req), req.params.id!);
    res.status(204).end();
  }),
);

// Directory
alumniRouter.get(
  '/alumni/directory',
  requirePermission('alumni.read'),
  validate({ query: svc.directoryQuery }),
  asyncHandler(async (req, res) => res.json(await svc.directory(ctxOf(req), req.query as unknown as z.infer<typeof svc.directoryQuery>))),
);

// Mentorship
alumniRouter.get('/alumni/mentorships', asyncHandler(async (req, res) => res.json(await svc.listMentorships(ctxOf(req)))));
alumniRouter.post(
  '/alumni/mentorships',
  requirePermission('mentorship.request'),
  validate({ body: svc.mentorshipBody }),
  asyncHandler(async (req, res) => res.status(201).json(await svc.requestMentorship(ctxOf(req), req.body, req))),
);
alumniRouter.post(
  '/alumni/mentorships/:id/respond',
  requirePermission('alumni.mentor'),
  validate({ params: idParams, body: svc.respondBody }),
  asyncHandler(async (req, res) => res.json(await svc.respondMentorship(ctxOf(req), req.params.id!, req.body, req))),
);
alumniRouter.post(
  '/alumni/mentorships/:id/cancel',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.cancelMentorship(ctxOf(req), req.params.id!))),
);

// Referrals
alumniRouter.get(
  '/alumni/referrals',
  requirePermission('alumni.read'),
  validate({ query: z.object({ mine: z.enum(['true', 'false']).optional() }) }),
  asyncHandler(async (req, res) => res.json({ items: await svc.listReferrals(ctxOf(req), (req.query as { mine?: string }).mine === 'true') })),
);
alumniRouter.post(
  '/alumni/referrals',
  requirePermission('alumni.referral.post'),
  validate({ body: svc.referralBody }),
  asyncHandler(async (req, res) => res.status(201).json(await svc.postReferral(ctxOf(req), req.body, req))),
);
alumniRouter.get(
  '/alumni/referrals/:id',
  requirePermission('alumni.read'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.getReferral(ctxOf(req), req.params.id!))),
);
alumniRouter.post(
  '/alumni/referrals/:id/close',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.closeReferral(ctxOf(req), req.params.id!))),
);
alumniRouter.post(
  '/alumni/referrals/:id/requests',
  requirePermission('alumni.referral.request'),
  validate({ params: idParams, body: svc.referralRequestBody }),
  asyncHandler(async (req, res) => res.status(201).json(await svc.requestReferral(ctxOf(req), req.params.id!, req.body, req))),
);
alumniRouter.post(
  '/alumni/referrals/:id/requests/withdraw',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await svc.withdrawReferralRequest(ctxOf(req), req.params.id!))),
);
alumniRouter.post(
  '/alumni/referrals/:id/requests/:requestId/decision',
  validate({ params: reqParams, body: svc.referralDecisionBody }),
  asyncHandler(async (req, res) => res.json(await svc.decideReferralRequest(ctxOf(req), req.params.id!, req.params.requestId!, req.body, req))),
);

// Events
alumniRouter.get(
  '/alumni/events',
  validate({ query: z.object({ drafts: z.enum(['true', 'false']).optional() }) }),
  asyncHandler(async (req, res) => res.json({ items: await svc.listEvents(ctxOf(req), (req.query as { drafts?: string }).drafts === 'true') })),
);
alumniRouter.post(
  '/alumni/events',
  requirePermission('alumni.manage'),
  validate({ body: svc.eventBody }),
  asyncHandler(async (req, res) => res.status(201).json(await svc.createEvent(ctxOf(req), req.body, req))),
);
alumniRouter.patch(
  '/alumni/events/:id',
  requirePermission('alumni.manage'),
  validate({ params: idParams, body: svc.eventBody.partial().extend({ status: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED']).optional() }) }),
  asyncHandler(async (req, res) => res.json(await svc.updateEvent(ctxOf(req), req.params.id!, req.body, req))),
);
alumniRouter.get(
  '/alumni/events/:id/registrations',
  requirePermission('alumni.manage'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json({ items: await svc.eventRegistrations(ctxOf(req), req.params.id!) })),
);
alumniRouter.post(
  '/alumni/events/:id/registration',
  requirePermission('alumni.event.register'),
  validate({ params: idParams, body: z.object({ register: z.boolean() }) }),
  asyncHandler(async (req, res) => res.json(await svc.registerForEvent(ctxOf(req), req.params.id!, req.body.register))),
);
