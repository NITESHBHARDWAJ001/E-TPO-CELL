/** Self-service membership routes for the signed-in user (not org-scoped). */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { authenticate, authOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { parseSettings } from '../organizations/organizations.schemas.js';
import { leaveOrganization, requestToJoin } from './memberships.service.js';

export const membershipsRouter = Router();
membershipsRouter.use(authenticate);

/** Information a prospective member needs to fill the join form (departments, batches, policy). */
membershipsRouter.get(
  '/join-options/:orgId',
  validate({ params: z.object({ orgId: cuidParam }) }),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findFirst({
      where: { id: req.params.orgId, status: 'ACTIVE', deletedAt: null },
      select: {
        id: true,
        name: true,
        city: true,
        settings: true,
        departments: { where: { isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } },
        batches: { where: { isActive: true }, select: { id: true, name: true, departmentId: true, graduationYear: true }, orderBy: { graduationYear: 'desc' } },
      },
    });
    if (!org) throw notFound('Organization');
    const v = parseSettings(org.settings).verification;
    res.json({
      id: org.id,
      name: org.name,
      city: org.city,
      departments: org.departments,
      batches: org.batches,
      policy: { requireStudentId: v.requireStudentId, allowStaffJoinRequests: v.allowStaffJoinRequests, emailDomains: v.allowedEmailDomains },
    });
  }),
);

membershipsRouter.post(
  '/join',
  validate({
    body: z.object({
      organizationId: cuidParam,
      userType: z.enum(['ORGANIZATION_STAFF', 'STUDENT_ALUMNI']),
      studentId: z.string().trim().min(2).max(40).optional(),
      employeeId: z.string().trim().min(2).max(40).optional(),
      title: z.string().trim().max(120).optional(),
      departmentId: cuidParam.optional(),
      batchId: cuidParam.optional(),
      note: z.string().trim().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => res.status(201).json(await requestToJoin(authOf(req).userId, req.body, req))),
);

membershipsRouter.post(
  '/:orgId/leave',
  validate({ params: z.object({ orgId: cuidParam }) }),
  asyncHandler(async (req, res) => {
    await leaveOrganization(authOf(req).userId, req.params.orgId!, req);
    res.json({ ok: true });
  }),
);
