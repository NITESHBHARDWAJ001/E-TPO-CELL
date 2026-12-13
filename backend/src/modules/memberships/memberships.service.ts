import type { Request } from 'express';
import type { MembershipStatus, MembershipUserType, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged, toSkipTake, type PaginationQuery } from '../../lib/http.js';
import { audit, roleAudit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { sendEmailSafe } from '../../services/email/index.js';
import { assertCan, membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { assertNotSelf } from '../../rbac/delegation.js';
import { PROTECTED_ROLE_KEY } from '../../rbac/catalogue.js';
import { parseSettings } from '../organizations/organizations.schemas.js';
import { createInvitation, sendInvitationEmail, type RoleGrant } from '../invitations/invitations.service.js';
import { assertGrantable } from '../roles/roles.service.js';

// ───────────────────────── Self-service join ─────────────────────────

export async function requestToJoin(
  userId: string,
  input: { organizationId: string; userType: MembershipUserType; studentId?: string; employeeId?: string; title?: string; departmentId?: string; batchId?: string; note?: string },
  req: Request,
) {
  const org = await prisma.organization.findUnique({ where: { id: input.organizationId } });
  if (!org || org.deletedAt || org.status !== 'ACTIVE') throw notFound('Organization');
  const policy = parseSettings(org.settings).verification;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

  if (input.userType === 'ORGANIZATION_STAFF' && !policy.allowStaffJoinRequests) {
    throw forbidden('This organization only adds staff by invitation');
  }
  if (input.userType === 'STUDENT_ALUMNI' && policy.requireStudentId && !input.studentId) {
    throw badRequest('Your college student ID / roll number is required');
  }
  // Department/batch must belong to this org.
  if (input.departmentId && !(await prisma.department.findFirst({ where: { id: input.departmentId, organizationId: org.id } }))) {
    throw badRequest('Unknown department');
  }
  if (input.batchId && !(await prisma.batch.findFirst({ where: { id: input.batchId, organizationId: org.id } }))) {
    throw badRequest('Unknown batch');
  }

  const existing = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId: org.id, userId } },
  });
  if (existing && ['ACTIVE', 'PENDING_VERIFICATION', 'SUSPENDED'].includes(existing.status) && !existing.deletedAt) {
    throw conflict(
      existing.status === 'PENDING_VERIFICATION'
        ? 'Your request to join this organization is already awaiting verification'
        : 'You already have a membership in this organization',
    );
  }

  const emailDomain = user.email.split('@')[1] ?? '';
  const domainMatch = policy.allowedEmailDomains.includes(emailDomain);
  const autoApprove =
    input.userType === 'STUDENT_ALUMNI' && policy.autoApproveVerifiedDomainStudents && domainMatch && Boolean(user.emailVerifiedAt);

  const studentRole = await prisma.role.findFirst({ where: { organizationId: null, key: 'STUDENT' } });

  const data = {
    userType: input.userType,
    status: (autoApprove ? 'ACTIVE' : 'PENDING_VERIFICATION') as MembershipStatus,
    studentId: input.studentId ?? null,
    employeeId: input.employeeId ?? null,
    title: input.title ?? null,
    departmentId: input.departmentId ?? null,
    batchId: input.batchId ?? null,
    verificationMethod: autoApprove ? 'EMAIL_DOMAIN' : null,
    verificationNote: input.note ?? null,
    verifiedAt: autoApprove ? new Date() : null,
    requestedAt: new Date(),
    deletedAt: null,
  };

  const membership = await prisma.$transaction(async (tx) => {
    const m = existing
      ? await tx.organizationMembership.update({ where: { id: existing.id }, data })
      : await tx.organizationMembership.create({ data: { ...data, organizationId: org.id, userId } });
    if (autoApprove && studentRole) {
      await tx.membershipRole.create({ data: { membershipId: m.id, roleId: studentRole.id, scopeType: 'OWN' } });
      await roleAudit(tx, {
        organizationId: org.id,
        actorUserId: null,
        action: 'ROLE_ASSIGNED',
        targetMembershipId: m.id,
        roleId: studentRole.id,
        roleKey: 'STUDENT',
        after: { via: 'email_domain_auto_approval' },
      });
    }
    await audit(
      {
        action: autoApprove ? 'membership.auto_approved' : 'membership.requested',
        entityType: 'OrganizationMembership',
        entityId: m.id,
        organizationId: org.id,
        actorUserId: userId,
        metadata: { userType: input.userType, domainMatch },
        req,
      },
      tx,
    );
    return m;
  });

  if (!autoApprove) {
    // Tell verifiers there is work in the queue.
    const verifiers = await prisma.organizationMembership.findMany({
      where: {
        organizationId: org.id,
        status: 'ACTIVE',
        roles: { some: { revokedAt: null, role: { permissions: { some: { permission: { key: 'membership.verify' } } } } } },
      },
      select: { userId: true },
      take: 50,
    });
    await notify({
      userIds: verifiers.map((v) => v.userId),
      organizationId: org.id,
      type: 'membership.requested',
      title: `${user.fullName} requested to join as ${input.userType === 'STUDENT_ALUMNI' ? 'a student' : 'staff'}`,
      link: `/app/org/${org.id}/members?status=PENDING_VERIFICATION`,
    });
  }
  return { membershipId: membership.id, status: membership.status };
}

export async function leaveOrganization(userId: string, organizationId: string, req: Request) {
  const m = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId } }, include: { roles: { where: { revokedAt: null }, include: { role: true } } } });
  if (!m || m.deletedAt) throw notFound('Membership');
  if (m.roles.some((r) => r.role.key === PROTECTED_ROLE_KEY)) await assertNotLastAdmin(organizationId, m.id);
  await prisma.$transaction(async (tx) => {
    await tx.organizationMembership.update({ where: { id: m.id }, data: { status: 'LEFT' } });
    await tx.membershipRole.updateMany({ where: { membershipId: m.id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: userId, revokeReason: 'left_organization' } });
    await audit({ action: 'membership.left', entityType: 'OrganizationMembership', entityId: m.id, organizationId, actorUserId: userId, req }, tx);
  });
}

// ───────────────────────── Org-scoped management ─────────────────────────

export async function assertNotLastAdmin(organizationId: string, membershipId: string) {
  const others = await prisma.membershipRole.count({
    where: {
      revokedAt: null,
      role: { key: PROTECTED_ROLE_KEY, organizationId: null },
      membership: { organizationId, status: 'ACTIVE', deletedAt: null, id: { not: membershipId } },
    },
  });
  if (others === 0) throw badRequest('This is the last active Organization Admin. Assign another admin first.');
}

const memberSelect = {
  id: true,
  status: true,
  userType: true,
  title: true,
  studentId: true,
  employeeId: true,
  requestedAt: true,
  verifiedAt: true,
  verificationMethod: true,
  verificationNote: true,
  createdAt: true,
  department: { select: { id: true, code: true, name: true } },
  batch: { select: { id: true, name: true, graduationYear: true } },
  user: { select: { id: true, fullName: true, email: true, emailVerifiedAt: true, lastLoginAt: true } },
  roles: {
    where: { revokedAt: null },
    select: {
      id: true,
      scopeType: true,
      departmentIds: true,
      batchIds: true,
      assignedAt: true,
      role: { select: { id: true, key: true, name: true, isSystem: true, isProtected: true } },
    },
  },
} satisfies Prisma.OrganizationMembershipSelect;

export async function listMembers(
  ctx: OrgContext,
  q: PaginationQuery & { status?: MembershipStatus; userType?: MembershipUserType; departmentId?: string; batchId?: string; roleId?: string },
) {
  const scope = membershipScopeWhere(ctx, 'membership.read');
  if (!scope) throw forbidden();
  const where: Prisma.OrganizationMembershipWhereInput = {
    AND: [
      scope,
      q.status ? { status: q.status } : { status: { not: 'LEFT' } },
      q.userType ? { userType: q.userType } : {},
      q.departmentId ? { departmentId: q.departmentId } : {},
      q.batchId ? { batchId: q.batchId } : {},
      q.roleId ? { roles: { some: { roleId: q.roleId, revokedAt: null } } } : {},
      q.q
        ? {
            OR: [
              { user: { fullName: { contains: q.q, mode: 'insensitive' } } },
              { user: { email: { contains: q.q, mode: 'insensitive' } } },
              { studentId: { contains: q.q, mode: 'insensitive' } },
              { employeeId: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {},
    ],
  };
  const orderBy: Prisma.OrganizationMembershipOrderByWithRelationInput =
    q.sort === 'name' ? { user: { fullName: q.order } } : q.sort === 'status' ? { status: q.order } : { createdAt: q.order };
  const [items, total, statusCounts] = await Promise.all([
    prisma.organizationMembership.findMany({ where, select: memberSelect, orderBy, ...toSkipTake(q) }),
    prisma.organizationMembership.count({ where }),
    prisma.organizationMembership.groupBy({ by: ['status'], where: scope, _count: true }),
  ]);
  return { ...paged(items, total, q), statusCounts: Object.fromEntries(statusCounts.map((s) => [s.status, s._count])) };
}

async function loadMember(ctx: OrgContext, membershipId: string) {
  const m = await prisma.organizationMembership.findFirst({
    where: { id: membershipId, organizationId: ctx.organizationId, deletedAt: null },
    select: { ...memberSelect, departmentId: true, batchId: true, userId: true },
  });
  if (!m) throw notFound('Member');
  return m;
}

const resourceOf = (m: { departmentId: string | null; batchId: string | null; userId: string }) => ({
  departmentId: m.departmentId,
  batchId: m.batchId,
  ownerUserId: m.userId,
});

export async function getMember(ctx: OrgContext, membershipId: string) {
  const m = await loadMember(ctx, membershipId);
  assertCan(ctx, 'membership.read', resourceOf(m));
  const overrides = await prisma.membershipPermissionOverride.findMany({
    where: { membershipId },
    include: { permission: { select: { key: true, description: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return { ...m, overrides };
}

export async function verifyMember(
  ctx: OrgContext,
  membershipId: string,
  decision: 'APPROVE' | 'REJECT',
  note: string | undefined,
  req: Request,
) {
  const m = await loadMember(ctx, membershipId);
  assertCan(ctx, 'membership.verify', resourceOf(m));
  assertNotSelf(ctx.membershipId, m.id);
  if (m.status !== 'PENDING_VERIFICATION') throw conflict('This membership is not awaiting verification');

  await prisma.$transaction(async (tx) => {
    await tx.organizationMembership.update({
      where: { id: m.id },
      data: {
        status: decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED',
        verifiedAt: new Date(),
        verifiedById: ctx.userId,
        verificationMethod: 'ADMIN_APPROVAL',
        verificationNote: note ?? m.verificationNote,
      },
    });
    // Students get the STUDENT role on approval. Staff roles are assigned explicitly.
    if (decision === 'APPROVE' && m.userType === 'STUDENT_ALUMNI' && m.roles.length === 0) {
      const studentRole = await tx.role.findFirstOrThrow({ where: { organizationId: null, key: 'STUDENT' } });
      await tx.membershipRole.create({ data: { membershipId: m.id, roleId: studentRole.id, scopeType: 'OWN', assignedById: ctx.userId } });
      await roleAudit(tx, {
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        action: 'ROLE_ASSIGNED',
        targetMembershipId: m.id,
        roleId: studentRole.id,
        roleKey: 'STUDENT',
        after: { via: 'verification' },
      });
    }
    await audit(
      { action: decision === 'APPROVE' ? 'membership.approved' : 'membership.rejected', entityType: 'OrganizationMembership', entityId: m.id, organizationId: ctx.organizationId, metadata: { note: note ?? null }, req },
      tx,
    );
    await notify(
      {
        userIds: [m.user.id],
        organizationId: ctx.organizationId,
        type: decision === 'APPROVE' ? 'membership.verified' : 'membership.rejected',
        title: decision === 'APPROVE' ? `Your membership in ${ctx.organizationName} is verified` : `Your request to join ${ctx.organizationName} was declined`,
        body: note,
        link: decision === 'APPROVE' ? `/app/org/${ctx.organizationId}` : '/app',
        severity: decision === 'APPROVE' ? 'SUCCESS' : 'WARNING',
      },
      tx,
    );
  });
  await sendEmailSafe({
    to: m.user.email,
    subject: decision === 'APPROVE' ? `Welcome to ${ctx.organizationName}` : `Update on your request to join ${ctx.organizationName}`,
    text:
      decision === 'APPROVE'
        ? `Hello ${m.user.fullName},\n\nYour membership in ${ctx.organizationName} has been verified. You can now sign in and access your workspace.`
        : `Hello ${m.user.fullName},\n\nYour request to join ${ctx.organizationName} was not approved.${note ? `\n\nNote: ${note}` : ''}`,
  });
}

export async function setMemberStatus(ctx: OrgContext, membershipId: string, status: 'ACTIVE' | 'SUSPENDED', reason: string, req: Request) {
  const m = await loadMember(ctx, membershipId);
  assertCan(ctx, 'membership.manage', resourceOf(m));
  assertNotSelf(ctx.membershipId, m.id);
  if (!['ACTIVE', 'SUSPENDED'].includes(m.status)) throw conflict(`Cannot change a ${m.status.toLowerCase()} membership`);
  const isAdmin = m.roles.some((r) => r.role.key === PROTECTED_ROLE_KEY);
  if (isAdmin) {
    if (!ctx.roleKeys.includes(PROTECTED_ROLE_KEY)) throw forbidden('Only an Organization Admin can suspend another admin');
    if (status === 'SUSPENDED') await assertNotLastAdmin(ctx.organizationId, m.id);
  }
  await prisma.organizationMembership.update({ where: { id: m.id }, data: { status } });
  await audit({ action: status === 'SUSPENDED' ? 'membership.suspended' : 'membership.reactivated', entityType: 'OrganizationMembership', entityId: m.id, organizationId: ctx.organizationId, metadata: { reason }, req });
  await notify({
    userIds: [m.user.id],
    organizationId: ctx.organizationId,
    type: 'membership.status_changed',
    title: status === 'SUSPENDED' ? `Your access to ${ctx.organizationName} has been suspended` : `Your access to ${ctx.organizationName} has been restored`,
    body: reason,
    severity: status === 'SUSPENDED' ? 'WARNING' : 'SUCCESS',
  });
}

export async function updateMemberAcademic(
  ctx: OrgContext,
  membershipId: string,
  input: { departmentId?: string | null; batchId?: string | null; title?: string | null; studentId?: string | null; employeeId?: string | null },
  req: Request,
) {
  const m = await loadMember(ctx, membershipId);
  assertCan(ctx, 'membership.manage', resourceOf(m));
  if (input.departmentId && !(await prisma.department.findFirst({ where: { id: input.departmentId, organizationId: ctx.organizationId } }))) throw badRequest('Unknown department');
  if (input.batchId && !(await prisma.batch.findFirst({ where: { id: input.batchId, organizationId: ctx.organizationId } }))) throw badRequest('Unknown batch');
  // Moving a member into a department you can't manage would escalate your reach.
  if (input.departmentId) assertCan(ctx, 'membership.manage', { departmentId: input.departmentId });
  if (input.batchId) assertCan(ctx, 'membership.manage', { batchId: input.batchId });
  await prisma.organizationMembership.update({ where: { id: m.id }, data: input });
  await audit({ action: 'membership.updated', entityType: 'OrganizationMembership', entityId: m.id, organizationId: ctx.organizationId, metadata: input, req });
}

// ───────────────────────── Invitations (org) ─────────────────────────

export async function inviteMember(
  ctx: OrgContext,
  input: { email: string; userType: MembershipUserType; roleGrants: RoleGrant[]; departmentId?: string | null; batchId?: string | null },
  inviterName: string,
  req: Request,
) {
  // Inviting into a department/batch requires invite scope over it.
  assertCan(ctx, 'membership.invite', input.departmentId || input.batchId ? { departmentId: input.departmentId, batchId: input.batchId } : undefined);
  const existing = await prisma.organizationMembership.findFirst({
    where: { organizationId: ctx.organizationId, user: { email: input.email }, status: 'ACTIVE', deletedAt: null },
  });
  if (existing) throw conflict('This person is already an active member');
  // Invitations that carry roles go through the same delegation checks as direct assignment.
  if (input.roleGrants.length) assertCan(ctx, 'role.assign');
  for (const g of input.roleGrants) await assertGrantable(ctx, g, input.userType);

  const { invitation, token } = await prisma.$transaction(async (tx) => {
    const r = await createInvitation(tx, { organizationId: ctx.organizationId, ...input, invitedById: ctx.userId });
    await audit({ action: 'invitation.created', entityType: 'Invitation', entityId: r.invitation.id, organizationId: ctx.organizationId, metadata: { email: input.email, userType: input.userType }, req }, tx);
    return r;
  });
  await sendInvitationEmail(input.email, ctx.organizationName, token, inviterName);
  return { id: invitation.id, expiresAt: invitation.expiresAt };
}

export async function listInvitations(ctx: OrgContext, q: PaginationQuery & { status?: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED' }) {
  const where: Prisma.InvitationWhereInput = {
    organizationId: ctx.organizationId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.q ? { email: { contains: q.q, mode: 'insensitive' } } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.invitation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(q),
      select: { id: true, email: true, userType: true, status: true, expiresAt: true, createdAt: true, acceptedAt: true, roleGrants: true, invitedBy: { select: { fullName: true } } },
    }),
    prisma.invitation.count({ where }),
  ]);
  const roleIds = [...new Set(items.flatMap((i) => (i.roleGrants as unknown as RoleGrant[]).map((g) => g.roleId)))];
  const roles = await prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } });
  return paged(
    items.map(({ roleGrants, ...i }) => ({
      ...i,
      status: i.status === 'PENDING' && i.expiresAt < new Date() ? 'EXPIRED' : i.status,
      roles: (roleGrants as unknown as RoleGrant[]).map((g) => roles.find((r) => r.id === g.roleId)?.name ?? 'Unknown role'),
    })),
    total,
    q,
  );
}

export async function revokeInvitation(ctx: OrgContext, id: string, req: Request) {
  const inv = await prisma.invitation.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!inv) throw notFound('Invitation');
  if (inv.status !== 'PENDING') throw conflict('Only pending invitations can be revoked');
  await prisma.invitation.update({ where: { id }, data: { status: 'REVOKED' } });
  await audit({ action: 'invitation.revoked', entityType: 'Invitation', entityId: id, organizationId: ctx.organizationId, req });
}
