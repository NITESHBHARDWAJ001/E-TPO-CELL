import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';

export const isStaff = (ctx: OrgContext) => ctx.userType === 'ORGANIZATION_STAFF';
export const isStudent = (ctx: OrgContext) => ctx.userType === 'STUDENT_ALUMNI';

export function assertStaff(ctx: OrgContext) {
  if (!isStaff(ctx)) throw forbidden();
}

/** Has `key` with organization-wide scope (sees and manages everything, not only own/assigned). */
export const orgWide = (ctx: OrgContext, key: string) => Boolean(ctx.permissions.get(key)?.organization);

/** Department/batch audience lists: empty = everyone. */
export function inAudience(a: { departmentIds: string[]; batchIds: string[] }, m: { departmentId: string | null; batchId: string | null }) {
  if (a.departmentIds.length && (!m.departmentId || !a.departmentIds.includes(m.departmentId))) return false;
  if (a.batchIds.length && (!m.batchId || !a.batchIds.includes(m.batchId))) return false;
  return true;
}

/** Prisma filter for content whose audience includes the caller. */
export function audienceWhere(ctx: OrgContext) {
  return {
    AND: [
      { OR: [{ departmentIds: { isEmpty: true } }, ...(ctx.departmentId ? [{ departmentIds: { has: ctx.departmentId } }] : [])] },
      { OR: [{ batchIds: { isEmpty: true } }, ...(ctx.batchId ? [{ batchIds: { has: ctx.batchId } }] : [])] },
    ],
  };
}

export type TargetType = 'INDIVIDUAL' | 'DEPARTMENT' | 'BATCH' | 'GROUP' | 'PATH';

/**
 * Resolve an assignment target to active student memberships, restricted to what the caller's
 * `permissionKey` scope covers. A coordinator scoped to CSE assigning "all of batch 2026" only
 * reaches the CSE students in that batch.
 */
export async function resolveTargets(ctx: OrgContext, permissionKey: string, type: TargetType, refIds: string[]) {
  const scope = membershipScopeWhere(ctx, permissionKey);
  if (!scope) throw forbidden();
  let target: Prisma.OrganizationMembershipWhereInput;
  const labels: string[] = [];
  switch (type) {
    case 'INDIVIDUAL':
      target = { id: { in: refIds } };
      break;
    case 'DEPARTMENT': {
      const d = await prisma.department.findMany({ where: { id: { in: refIds }, organizationId: ctx.organizationId }, select: { id: true, name: true } });
      if (d.length !== refIds.length) throw notFound('Department');
      labels.push(...d.map((x) => x.name));
      target = { departmentId: { in: refIds } };
      break;
    }
    case 'BATCH': {
      const b = await prisma.batch.findMany({ where: { id: { in: refIds }, organizationId: ctx.organizationId }, select: { id: true, name: true } });
      if (b.length !== refIds.length) throw notFound('Batch');
      labels.push(...b.map((x) => x.name));
      target = { batchId: { in: refIds } };
      break;
    }
    case 'GROUP': {
      const g = await prisma.studentGroup.findMany({ where: { id: { in: refIds }, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true } });
      if (g.length !== refIds.length) throw notFound('Group');
      labels.push(...g.map((x) => x.name));
      target = { groupMemberships: { some: { groupId: { in: refIds } } } };
      break;
    }
    case 'PATH': {
      const p = await prisma.learningPath.findMany({ where: { id: { in: refIds }, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, title: true } });
      if (p.length !== refIds.length) throw notFound('Learning path');
      labels.push(...p.map((x) => x.title));
      target = { pathEnrollments: { some: { pathId: { in: refIds } } } };
      break;
    }
  }
  const members = await prisma.organizationMembership.findMany({
    where: { AND: [scope, target, { userType: 'STUDENT_ALUMNI', status: 'ACTIVE', roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } }] },
    select: { id: true, userId: true, user: { select: { fullName: true } } },
  });
  if (type === 'INDIVIDUAL') {
    if (members.length !== new Set(refIds).size) throw forbidden('Some of these students are outside your scope or are not active students');
    labels.push(...members.map((m) => m.user.fullName));
  }
  return { members, label: labels.slice(0, 5).join(', ') + (labels.length > 5 ? ` +${labels.length - 5}` : '') };
}

/** Does the caller's scope for `key` include this student? */
export async function studentInScope(ctx: OrgContext, key: string, membershipId: string) {
  const scope = membershipScopeWhere(ctx, key);
  if (!scope) return false;
  return Boolean(await prisma.organizationMembership.findFirst({ where: { AND: [scope, { id: membershipId }] }, select: { id: true } }));
}

export const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);
