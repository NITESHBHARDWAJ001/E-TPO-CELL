/**
 * Every route here runs behind authenticate → orgContext (tenant + RBAC resolution).
 * Mounted at /api/orgs/:orgId.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler, cuidParam, paged, paginationQuery, toSkipTake } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { authenticate, ctxOf, orgContext, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { serialise } from '../../rbac/engine.js';
import { emailSchema } from '../auth/auth.schemas.js';
import { parseSettings, updateOrgBody } from './organizations.schemas.js';
import * as members from '../memberships/memberships.service.js';
import * as roles from '../roles/roles.service.js';
import * as academics from '../academics/academics.service.js';
import { studentsRouter } from '../students/students.routes.js';
import { alumniRouter } from '../alumni/alumni.routes.js';
import { companiesRouter } from '../companies/companies.routes.js';
import { announcementsRouter } from '../announcements/announcements.routes.js';
import { analyticsRouter } from '../analytics/analytics.routes.js';
import { integrationsRouter } from '../integrations/integrations.routes.js';
import { discoveryRouter } from '../discovery/discovery.routes.js';
import { placementsRouter } from '../placements/placements.routes.js';
import { companyDriveRouter } from '../company-drive/company-drive.routes.js';
import { recruitersStaffRouter } from '../recruiters/recruiters.routes.js';
import { experiencesRouter } from '../experiences/experiences.routes.js';
import { officeQuestionsRouter } from '../office-questions/office-questions.routes.js';
import { learningRouter } from '../learning/learning.routes.js';
import { assessmentsRouter } from '../assessments/assessments.routes.js';
import { aiRouter } from '../ai/ai.routes.js';
import { interviewsRouter } from '../interviews/interviews.routes.js';

export const orgRouter = Router({ mergeParams: true });
orgRouter.use(authenticate, orgContext);
orgRouter.use(studentsRouter);
orgRouter.use(alumniRouter);
orgRouter.use(companiesRouter);
orgRouter.use(discoveryRouter);
orgRouter.use(integrationsRouter);
orgRouter.use(analyticsRouter);
orgRouter.use(announcementsRouter);
orgRouter.use(placementsRouter);
orgRouter.use(recruitersStaffRouter);
orgRouter.use(companyDriveRouter);
orgRouter.use(experiencesRouter);
orgRouter.use(officeQuestionsRouter);
orgRouter.use(learningRouter);
orgRouter.use(assessmentsRouter);
orgRouter.use('/ai', aiRouter);
orgRouter.use('/interviews', interviewsRouter);

const id = z.object({ orgId: cuidParam, id: cuidParam });
const memberParams = z.object({ orgId: cuidParam, membershipId: cuidParam });
const scopeType = z.enum(['ORGANIZATION', 'DEPARTMENT', 'BATCH', 'ASSIGNED', 'OWN']);
const scopeBody = z.object({
  scopeType,
  departmentIds: z.array(cuidParam).max(50).default([]),
  batchIds: z.array(cuidParam).max(100).default([]),
});
const userType = z.enum(['ORGANIZATION_STAFF', 'STUDENT_ALUMNI']);

// ───────────── Context: who am I here, what can I do ─────────────
orgRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: ctx.organizationId },
      select: { id: true, name: true, shortName: true, slug: true, city: true, state: true, status: true, logoFileId: true },
    });
    res.json({
      organization: org,
      membershipId: ctx.membershipId,
      userType: ctx.userType,
      departmentId: ctx.departmentId,
      batchId: ctx.batchId,
      roles: ctx.roleKeys,
      permissions: serialise(ctx.permissions),
    });
  }),
);

/** Dashboard counts — real data only; zero when empty. */
orgRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const canMembers = ctx.permissions.has('membership.read');
    const [byType, pending, departments, batches, invites, recent] = await Promise.all([
      canMembers
        ? prisma.organizationMembership.groupBy({ by: ['userType'], where: { organizationId: ctx.organizationId, status: 'ACTIVE', deletedAt: null }, _count: true })
        : Promise.resolve([]),
      ctx.permissions.has('membership.verify')
        ? prisma.organizationMembership.count({ where: { organizationId: ctx.organizationId, status: 'PENDING_VERIFICATION' } })
        : Promise.resolve(null),
      prisma.department.count({ where: { organizationId: ctx.organizationId, isActive: true } }),
      prisma.batch.count({ where: { organizationId: ctx.organizationId, isActive: true } }),
      ctx.permissions.has('membership.invite')
        ? prisma.invitation.count({ where: { organizationId: ctx.organizationId, status: 'PENDING', expiresAt: { gt: new Date() } } })
        : Promise.resolve(null),
      ctx.permissions.has('audit.read')
        ? prisma.auditLog.findMany({
            where: { organizationId: ctx.organizationId },
            orderBy: { createdAt: 'desc' },
            take: 8,
            select: { id: true, action: true, createdAt: true, actor: { select: { fullName: true } } },
          })
        : Promise.resolve(null),
    ]);
    res.json({
      members: canMembers
        ? {
            staff: byType.find((b) => b.userType === 'ORGANIZATION_STAFF')?._count ?? 0,
            studentAlumni: byType.find((b) => b.userType === 'STUDENT_ALUMNI')?._count ?? 0,
          }
        : null,
      pendingVerifications: pending,
      departments,
      batches,
      pendingInvitations: invites,
      recentActivity: recent,
    });
  }),
);

// ───────────── Organization settings ─────────────
orgRouter.get(
  '/settings',
  requirePermission('organization.settings.read', 'organization.settings.manage'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctxOf(req).organizationId } });
    res.json({ ...org, settings: parseSettings(org.settings) });
  }),
);
orgRouter.patch(
  '/settings',
  requirePermission('organization.settings.manage'),
  validate({ body: updateOrgBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const body = req.body as z.infer<typeof updateOrgBody>;
    const org = await prisma.organization.update({
      where: { id: ctx.organizationId },
      data: { ...body, settings: body.settings as Prisma.InputJsonValue | undefined },
    });
    await audit({ action: 'organization.settings_updated', entityType: 'Organization', entityId: org.id, organizationId: org.id, metadata: { fields: Object.keys(body) }, req });
    res.json({ ...org, settings: parseSettings(org.settings) });
  }),
);

// ───────────── Academics ─────────────
orgRouter.get('/departments', requirePermission('academics.read', 'academics.manage'), asyncHandler(async (req, res) => res.json({ items: await academics.listDepartments(ctxOf(req)) })));
orgRouter.post('/departments', requirePermission('academics.manage'), validate({ body: academics.departmentBody }), asyncHandler(async (req, res) => res.status(201).json(await academics.createDepartment(ctxOf(req), req.body, req))));
orgRouter.patch('/departments/:id', requirePermission('academics.manage'), validate({ params: id, body: academics.departmentBody.partial() }), asyncHandler(async (req, res) => res.json(await academics.updateDepartment(ctxOf(req), req.params.id!, req.body, req))));
orgRouter.delete('/departments/:id', requirePermission('academics.manage'), validate({ params: id }), asyncHandler(async (req, res) => { await academics.deleteDepartment(ctxOf(req), req.params.id!, req); res.status(204).end(); }));

orgRouter.get('/batches', requirePermission('academics.read', 'academics.manage'), asyncHandler(async (req, res) => res.json({ items: await academics.listBatches(ctxOf(req)) })));
orgRouter.post('/batches', requirePermission('academics.manage'), validate({ body: academics.batchBody }), asyncHandler(async (req, res) => res.status(201).json(await academics.createBatch(ctxOf(req), req.body, req))));
orgRouter.patch('/batches/:id', requirePermission('academics.manage'), validate({ params: id, body: academics.batchBody.innerType().partial() }), asyncHandler(async (req, res) => res.json(await academics.updateBatch(ctxOf(req), req.params.id!, req.body, req))));
orgRouter.delete('/batches/:id', requirePermission('academics.manage'), validate({ params: id }), asyncHandler(async (req, res) => { await academics.deleteBatch(ctxOf(req), req.params.id!, req); res.status(204).end(); }));

orgRouter.get('/academic-sessions', requirePermission('academics.read', 'academics.manage'), asyncHandler(async (req, res) => res.json({ items: await academics.listSessions(ctxOf(req)) })));
orgRouter.post('/academic-sessions', requirePermission('academics.manage'), validate({ body: academics.sessionBody }), asyncHandler(async (req, res) => res.status(201).json(await academics.createSession(ctxOf(req), req.body, req))));
orgRouter.post('/academic-sessions/:id/current', requirePermission('academics.manage'), validate({ params: id }), asyncHandler(async (req, res) => { await academics.setCurrentSession(ctxOf(req), req.params.id!, req); res.json({ ok: true }); }));
orgRouter.delete('/academic-sessions/:id', requirePermission('academics.manage'), validate({ params: id }), asyncHandler(async (req, res) => { await academics.deleteSession(ctxOf(req), req.params.id!, req); res.status(204).end(); }));

// ───────────── Members ─────────────
orgRouter.get(
  '/members',
  requirePermission('membership.read'),
  validate({
    query: paginationQuery.extend({
      status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED', 'LEFT']).optional(),
      userType: userType.optional(),
      departmentId: cuidParam.optional(),
      batchId: cuidParam.optional(),
      roleId: cuidParam.optional(),
    }),
  }),
  asyncHandler(async (req, res) => res.json(await members.listMembers(ctxOf(req), req.query as never))),
);
orgRouter.get('/members/:membershipId', requirePermission('membership.read'), validate({ params: memberParams }), asyncHandler(async (req, res) => res.json(await members.getMember(ctxOf(req), req.params.membershipId!))));
orgRouter.post(
  '/members/:membershipId/verify',
  requirePermission('membership.verify'),
  validate({ params: memberParams, body: z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(1000).optional() }) }),
  asyncHandler(async (req, res) => {
    await members.verifyMember(ctxOf(req), req.params.membershipId!, req.body.decision, req.body.note, req);
    res.json({ ok: true });
  }),
);
orgRouter.post(
  '/members/:membershipId/status',
  requirePermission('membership.manage'),
  validate({ params: memberParams, body: z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(5).max(1000) }) }),
  asyncHandler(async (req, res) => {
    await members.setMemberStatus(ctxOf(req), req.params.membershipId!, req.body.status, req.body.reason, req);
    res.json({ ok: true });
  }),
);
orgRouter.patch(
  '/members/:membershipId',
  requirePermission('membership.manage'),
  validate({
    params: memberParams,
    body: z.object({
      departmentId: cuidParam.nullable().optional(),
      batchId: cuidParam.nullable().optional(),
      title: z.string().trim().max(120).nullable().optional(),
      studentId: z.string().trim().max(40).nullable().optional(),
      employeeId: z.string().trim().max(40).nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    await members.updateMemberAcademic(ctxOf(req), req.params.membershipId!, req.body, req);
    res.json({ ok: true });
  }),
);

// Roles on a member
orgRouter.get('/members/:membershipId/effective-permissions', requirePermission('role.read'), validate({ params: memberParams }), asyncHandler(async (req, res) => res.json(await roles.effectivePermissionsOf(ctxOf(req), req.params.membershipId!))));
orgRouter.post(
  '/members/:membershipId/roles',
  requirePermission('role.assign'),
  validate({ params: memberParams, body: scopeBody.extend({ roleId: cuidParam }) }),
  asyncHandler(async (req, res) => res.status(201).json(await roles.assignRole(ctxOf(req), req.params.membershipId!, req.body, req))),
);
orgRouter.patch(
  '/members/:membershipId/roles/:assignmentId',
  requirePermission('role.assign'),
  validate({ params: memberParams.extend({ assignmentId: cuidParam }), body: scopeBody }),
  asyncHandler(async (req, res) => {
    await roles.updateAssignmentScope(ctxOf(req), req.params.membershipId!, req.params.assignmentId!, req.body, req);
    res.json({ ok: true });
  }),
);
orgRouter.delete(
  '/members/:membershipId/roles/:assignmentId',
  requirePermission('role.assign'),
  validate({ params: memberParams.extend({ assignmentId: cuidParam }), body: z.object({ reason: z.string().trim().max(500).optional() }).default({}) }),
  asyncHandler(async (req, res) => {
    await roles.revokeAssignment(ctxOf(req), req.params.membershipId!, req.params.assignmentId!, req.body?.reason, req);
    res.status(204).end();
  }),
);
orgRouter.put(
  '/members/:membershipId/overrides',
  requirePermission('role.assign'),
  validate({
    params: memberParams,
    body: scopeBody.extend({
      permissionKey: z.string().min(3).max(80),
      effect: z.enum(['GRANT', 'DENY']),
      reason: z.string().trim().min(5).max(500),
      expiresAt: z.coerce.date().min(new Date(), 'Expiry must be in the future').nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => res.json(await roles.setOverride(ctxOf(req), req.params.membershipId!, req.body, req))),
);
orgRouter.delete(
  '/members/:membershipId/overrides/:overrideId',
  requirePermission('role.assign'),
  validate({ params: memberParams.extend({ overrideId: cuidParam }) }),
  asyncHandler(async (req, res) => {
    await roles.removeOverride(ctxOf(req), req.params.membershipId!, req.params.overrideId!, req);
    res.status(204).end();
  }),
);

// ───────────── Invitations ─────────────
orgRouter.get(
  '/invitations',
  requirePermission('membership.invite'),
  validate({ query: paginationQuery.extend({ status: z.enum(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']).optional() }) }),
  asyncHandler(async (req, res) => res.json(await members.listInvitations(ctxOf(req), req.query as never))),
);
orgRouter.post(
  '/invitations',
  requirePermission('membership.invite'),
  validate({
    body: z.object({
      email: emailSchema,
      userType,
      departmentId: cuidParam.nullable().optional(),
      batchId: cuidParam.nullable().optional(),
      roleGrants: z.array(scopeBody.extend({ roleId: cuidParam })).max(10).default([]),
    }),
  }),
  asyncHandler(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: ctxOf(req).userId }, select: { fullName: true } });
    res.status(201).json(await members.inviteMember(ctxOf(req), req.body, me.fullName, req));
  }),
);
orgRouter.delete('/invitations/:id', requirePermission('membership.invite'), validate({ params: id }), asyncHandler(async (req, res) => { await members.revokeInvitation(ctxOf(req), req.params.id!, req); res.status(204).end(); }));

// ───────────── Roles & permissions ─────────────
orgRouter.get('/permissions', requirePermission('role.read'), asyncHandler(async (_req, res) => res.json({ items: await roles.listPermissions() })));
orgRouter.get('/roles', requirePermission('role.read', 'role.assign', 'membership.invite'), asyncHandler(async (req, res) => res.json({ items: await roles.listRoles(ctxOf(req)) })));
orgRouter.get('/roles/:id', requirePermission('role.read'), validate({ params: id }), asyncHandler(async (req, res) => res.json(await roles.getRole(ctxOf(req), req.params.id!))));
const roleBody = z.object({
  name: z.string().trim().min(3).max(80),
  key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{2,49}$/, 'Use SCREAMING_SNAKE_CASE').optional(),
  description: z.string().trim().max(500).optional(),
  userType,
  defaultScope: scopeType.default('ORGANIZATION'),
  permissions: z.array(z.string().min(3).max(80)).min(1, 'Select at least one permission').max(200),
});
orgRouter.post('/roles', requirePermission('role.create'), validate({ body: roleBody }), asyncHandler(async (req, res) => res.status(201).json(await roles.createRole(ctxOf(req), req.body, req))));
orgRouter.patch(
  '/roles/:id',
  requirePermission('role.update'),
  validate({ params: id, body: roleBody.omit({ key: true, userType: true }).partial().extend({ description: z.string().trim().max(500).nullable().optional() }) }),
  asyncHandler(async (req, res) => res.json(await roles.updateRole(ctxOf(req), req.params.id!, req.body, req))),
);
orgRouter.delete('/roles/:id', requirePermission('role.update'), validate({ params: id }), asyncHandler(async (req, res) => { await roles.deleteRole(ctxOf(req), req.params.id!, req); res.status(204).end(); }));
orgRouter.get(
  '/role-history',
  requirePermission('role.read'),
  validate({ query: paginationQuery.extend({ membershipId: cuidParam.optional(), roleId: cuidParam.optional() }) }),
  asyncHandler(async (req, res) => res.json(await roles.roleHistory(ctxOf(req), req.query as never))),
);

// ───────────── Audit ─────────────
orgRouter.get(
  '/audit-logs',
  requirePermission('audit.read'),
  validate({ query: paginationQuery.extend({ action: z.string().max(80).optional() }) }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const q = req.query as unknown as z.infer<typeof paginationQuery> & { action?: string };
    const where: Prisma.AuditLogWhereInput = { organizationId: ctx.organizationId, ...(q.action ? { action: { startsWith: q.action } } : {}) };
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(q), include: { actor: { select: { fullName: true, email: true } } } }),
      prisma.auditLog.count({ where }),
    ]);
    res.json(paged(items, total, q));
  }),
);

orgRouter.use((_req, _res, next) => next(notFound('Route')));
