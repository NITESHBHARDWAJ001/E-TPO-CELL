import { env } from '../../config/env.js';
import { LEGAL_VERSION } from '../privacy/consent.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler, clientIp } from '../../lib/http.js';
import { conflict } from '../../lib/errors.js';
import { validate } from '../../middleware/validate.js';
import { lookupLimiter, publicFormLimiter, reportLimiter } from '../../middleware/security.js';
import { audit } from '../../services/audit.js';
import { sendEmailSafe } from '../../services/email/index.js';
import { contactBody, registrationRequestBody } from '../organizations/organizations.schemas.js';
import { recordError } from '../../services/errors-log.js';
import { verifyOffer } from '../placements/offers.service.js';
import { publicProfile } from '../students/students.service.js';

export const publicRouter = Router();

/** Visitor submits a college for onboarding. Creates a PENDING request only — no org, no access. */
publicRouter.post(
  '/organization-requests',
  publicFormLimiter,
  validate({ body: registrationRequestBody }),
  asyncHandler(async (req, res) => {
    const { companyFax: _hp, ...data } = req.body as z.infer<typeof registrationRequestBody>;
    const duplicate = await prisma.organizationRegistrationRequest.findFirst({
      where: {
        status: { in: ['PENDING', 'INFO_REQUESTED'] },
        OR: [
          { contactEmail: data.contactEmail },
          { institutionName: { equals: data.institutionName, mode: 'insensitive' }, city: { equals: data.city, mode: 'insensitive' } },
        ],
      },
    });
    if (duplicate) throw conflict('A registration request for this institution is already under review.');

    const request = await prisma.organizationRegistrationRequest.create({
      data: { ...data, submittedIp: clientIp(req) },
    });
    await audit({
      action: 'organization_request.submitted',
      entityType: 'OrganizationRegistrationRequest',
      entityId: request.id,
      actorType: 'SYSTEM',
      metadata: { institutionName: request.institutionName },
      req,
    });
    await sendEmailSafe({
      to: request.contactEmail,
      subject: 'We received your organization registration request',
      text: `Hello ${request.contactName},\n\nThank you for registering ${request.institutionName}. Our platform team will review the details and contact you at this address. Reference: ${request.id}`,
    });
    res.status(201).json({ id: request.id, status: request.status });
  }),
);

publicRouter.post(
  '/contact',
  publicFormLimiter,
  validate({ body: contactBody }),
  asyncHandler(async (req, res) => {
    const { companyFax: _hp, ...data } = req.body as z.infer<typeof contactBody>;
    const inquiry = await prisma.contactInquiry.create({ data: { ...data, submittedIp: clientIp(req) } });
    res.status(201).json({ id: inquiry.id });
  }),
);

/**
 * Minimal directory of active organizations, used by the "join an organization" flow.
 * Exposes only public identity fields.
 */
publicRouter.get(
  '/organizations',
  validate({ query: z.object({ q: z.string().trim().min(2).max(100) }) }),
  asyncHandler(async (req, res) => {
    const { q } = req.query as unknown as { q: string };
    const orgs = await prisma.organization.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        OR: [{ name: { contains: q, mode: 'insensitive' } }, { shortName: { contains: q, mode: 'insensitive' } }, { city: { contains: q, mode: 'insensitive' } }],
      },
      select: { id: true, name: true, shortName: true, city: true, state: true, slug: true },
      take: 20,
      orderBy: { name: 'asc' },
    });
    res.json({ items: orgs });
  }),
);

/** Student-shared profile (opt-in, revocable, token-gated). No contact details or documents. */
publicRouter.get(
  '/profiles/:token',
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.json(await publicProfile(String(req.params.token)));
  }),
);

/** Lets anyone holding a student's link check that the offer is on the college's record. */
publicRouter.get(
  '/offers/verify/:code',
  lookupLimiter,
  validate({ params: z.object({ code: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/) }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.json(await verifyOffer(req.params.code!));
  }),
);

/** Crashes in the browser. Personal details are stripped before anything is stored. */
publicRouter.post(
  '/client-errors',
  reportLimiter,
  validate({ body: z.object({ message: z.string().min(1).max(1000), stack: z.string().max(6000).optional(), route: z.string().max(300).optional() }) }),
  asyncHandler(async (req, res) => {
    await recordError({ source: 'WEB', ...req.body });
    res.status(204).end();
  }),
);

/** Operator identity for the legal pages. Empty values are shown as "not yet published" rather than invented. */
publicRouter.get('/legal', (_req, res) => {
  res.json({
    version: LEGAL_VERSION,
    entityName: env.LEGAL_ENTITY_NAME || null,
    entityAddress: env.LEGAL_ENTITY_ADDRESS || null,
    grievanceOfficer: env.GRIEVANCE_OFFICER_NAME || null,
    grievanceEmail: env.GRIEVANCE_OFFICER_EMAIL || null,
  });
});
