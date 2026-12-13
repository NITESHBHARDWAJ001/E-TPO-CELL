import type { MembershipUserType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { forbidden, notFound } from '../lib/errors.js';
import {
  computeEffectivePermissions,
  scopeAllows,
  type EffectivePermissions,
  type ResourceAttrs,
} from './engine.js';

export interface OrgContext {
  organizationId: string;
  organizationName: string;
  membershipId: string;
  userId: string;
  userType: MembershipUserType;
  departmentId: string | null;
  batchId: string | null;
  roleKeys: string[];
  permissions: EffectivePermissions;
}

/**
 * Load the caller's membership for `organizationId` from the database and compute effective
 * permissions. The organization id originates from the URL and is treated purely as a selector.
 */
export async function loadOrgContext(userId: string, organizationId: string): Promise<OrgContext> {
  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: {
      organization: { select: { id: true, name: true, status: true, deletedAt: true } },
      roles: {
        where: { revokedAt: null, role: { deletedAt: null } },
        include: { role: { include: { permissions: { include: { permission: { select: { key: true } } } } } } },
      },
      overrides: { include: { permission: { select: { key: true } } } },
    },
  });

  // Same response for "no such org" and "not a member" — avoid leaking org existence.
  if (!membership || membership.deletedAt || membership.organization.deletedAt) throw notFound('Organization');
  if (membership.organization.status !== 'ACTIVE') throw forbidden('This organization is not active');
  if (membership.status !== 'ACTIVE') throw forbidden('Your membership is not active in this organization');

  const permissions = computeEffectivePermissions(
    membership.roles.map((r) => ({
      roleKey: r.role.key,
      permissions: r.role.permissions.map((rp) => rp.permission.key),
      scopeType: r.scopeType,
      departmentIds: r.departmentIds,
      batchIds: r.batchIds,
    })),
    membership.overrides.map((o) => ({
      permission: o.permission.key,
      effect: o.effect,
      scopeType: o.scopeType,
      departmentIds: o.departmentIds,
      batchIds: o.batchIds,
      expiresAt: o.expiresAt,
    })),
  );

  return {
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    membershipId: membership.id,
    userId,
    userType: membership.userType,
    departmentId: membership.departmentId,
    batchId: membership.batchId,
    roleKeys: [...new Set(membership.roles.map((r) => r.role.key))],
    permissions,
  };
}

export const hasPermission = (ctx: OrgContext, key: string) => ctx.permissions.has(key);

export function can(ctx: OrgContext, key: string, res?: ResourceAttrs): boolean {
  const scope = ctx.permissions.get(key);
  if (!scope) return false;
  if (!res) return true;
  return scopeAllows(scope, { userId: ctx.userId, membershipId: ctx.membershipId }, res);
}

export function assertCan(ctx: OrgContext, key: string, res?: ResourceAttrs) {
  if (!can(ctx, key, res)) throw forbidden();
}

/**
 * Prisma `where` fragment restricting OrganizationMembership rows to the caller's scope
 * for `key`. Returns null when the caller has no scope at all (caller should 403 or return empty).
 */
export function membershipScopeWhere(ctx: OrgContext, key: string): Prisma.OrganizationMembershipWhereInput | null {
  const scope = ctx.permissions.get(key);
  if (!scope) return null;
  const base: Prisma.OrganizationMembershipWhereInput = { organizationId: ctx.organizationId, deletedAt: null };
  if (scope.organization) return base;
  const or: Prisma.OrganizationMembershipWhereInput[] = [];
  if (scope.departmentIds.length) or.push({ departmentId: { in: scope.departmentIds } });
  if (scope.batchIds.length) or.push({ batchId: { in: scope.batchIds } });
  if (scope.own) or.push({ userId: ctx.userId });
  // ASSIGNED: students currently assigned to the caller as a staff mentor.
  if (scope.assigned) or.push({ mentors: { some: { mentorMembershipId: ctx.membershipId, endedAt: null } } });
  if (!or.length) return { ...base, id: '__none__' };
  return { ...base, OR: or };
}

/** Resource attributes of a membership for fine-grained `can()` checks (dept, batch, owner, mentors). */
export async function membershipAttrs(organizationId: string, membershipId: string): Promise<ResourceAttrs & { userType: MembershipUserType }> {
  const m = await prisma.organizationMembership.findFirst({
    where: { id: membershipId, organizationId, deletedAt: null },
    select: {
      userId: true,
      userType: true,
      departmentId: true,
      batchId: true,
      mentors: { where: { endedAt: null }, select: { mentorMembershipId: true } },
    },
  });
  if (!m) throw notFound('Member');
  return {
    userType: m.userType,
    departmentId: m.departmentId,
    batchId: m.batchId,
    ownerUserId: m.userId,
    assigneeIds: m.mentors.map((x) => x.mentorMembershipId),
  };
}
