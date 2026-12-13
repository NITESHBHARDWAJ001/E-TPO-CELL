import type { Request } from 'express';
import type { MembershipUserType, Prisma, ScopeType } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged, toSkipTake, type PaginationQuery } from '../../lib/http.js';
import { audit, roleAudit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { assertCan, type OrgContext } from '../../rbac/context.js';
import { assertCanDefineRole, assertCanGrant, assertNotSelf } from '../../rbac/delegation.js';
import { PROTECTED_ROLE_KEY, SYSTEM_ROLE_KEYS } from '../../rbac/catalogue.js';
import { serialise } from '../../rbac/engine.js';
import { assertNotLastAdmin } from '../memberships/memberships.service.js';

export interface ScopeBody {
  scopeType: ScopeType;
  departmentIds: string[];
  batchIds: string[];
}

const roleInclude = {
  permissions: { include: { permission: { select: { key: true, module: true, description: true, isCritical: true } } } },
  _count: { select: { assignments: { where: { revokedAt: null } } } },
} satisfies Prisma.RoleInclude;

type RoleWithPerms = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

const shapeRole = (r: RoleWithPerms) => ({
  id: r.id,
  key: r.key,
  name: r.name,
  description: r.description,
  userType: r.userType,
  isSystem: r.isSystem,
  isProtected: r.isProtected,
  defaultScope: r.defaultScope,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  activeAssignments: r._count.assignments,
  permissions: r.permissions.map((p) => p.permission.key).sort(),
});

// ───────────────────────── Catalogue & roles ─────────────────────────

export async function listPermissions() {
  const perms = await prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] });
  return perms.map((p) => ({
    key: p.key,
    module: p.module,
    description: p.description,
    isCritical: p.isCritical,
    scopable: p.scopable,
    allowedUserTypes: p.allowedUserTypes,
  }));
}

export async function listRoles(ctx: OrgContext) {
  const roles = await prisma.role.findMany({
    where: { deletedAt: null, OR: [{ organizationId: null }, { organizationId: ctx.organizationId }] },
    include: {
      ...roleInclude,
      _count: { select: { assignments: { where: { revokedAt: null, membership: { organizationId: ctx.organizationId } } } } },
    },
    orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
  });
  return roles.map(shapeRole);
}

async function loadRole(ctx: OrgContext, roleId: string) {
  const role = await prisma.role.findFirst({
    where: { id: roleId, deletedAt: null, OR: [{ organizationId: null }, { organizationId: ctx.organizationId }] },
    include: {
      ...roleInclude,
      _count: { select: { assignments: { where: { revokedAt: null, membership: { organizationId: ctx.organizationId } } } } },
    },
  });
  if (!role) throw notFound('Role');
  return role;
}

export async function getRole(ctx: OrgContext, roleId: string) {
  const role = await loadRole(ctx, roleId);
  const holders = await prisma.membershipRole.findMany({
    where: { roleId, revokedAt: null, membership: { organizationId: ctx.organizationId } },
    select: {
      id: true,
      scopeType: true,
      departmentIds: true,
      batchIds: true,
      assignedAt: true,
      membership: { select: { id: true, status: true, user: { select: { fullName: true, email: true } } } },
    },
    take: 200,
  });
  return { ...shapeRole(role), holders };
}

async function resolvePermissions(keys: string[], userType: MembershipUserType) {
  const unique = [...new Set(keys)];
  const perms = await prisma.permission.findMany({ where: { key: { in: unique } } });
  const missing = unique.filter((k) => !perms.some((p) => p.key === k));
  if (missing.length) throw badRequest(`Unknown permissions: ${missing.join(', ')}`);
  const incompatible = perms.filter((p) => !p.allowedUserTypes.includes(userType));
  if (incompatible.length) {
    throw badRequest(`These permissions do not apply to ${userType === 'ORGANIZATION_STAFF' ? 'staff' : 'student/alumni'} roles: ${incompatible.map((p) => p.key).join(', ')}`);
  }
  return perms;
}

const toKey = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);

export async function createRole(
  ctx: OrgContext,
  input: { name: string; key?: string; description?: string; userType: MembershipUserType; defaultScope: ScopeType; permissions: string[] },
  req: Request,
) {
  const key = input.key ?? toKey(input.name);
  if (!key) throw badRequest('Role name must contain letters or numbers');
  if (SYSTEM_ROLE_KEYS.has(key)) throw conflict('That key is reserved for a system role');
  const perms = await resolvePermissions(input.permissions, input.userType);
  assertCanDefineRole(ctx.permissions, perms);

  return prisma.$transaction(async (tx) => {
    const dup = await tx.role.findFirst({ where: { organizationId: ctx.organizationId, key, deletedAt: null } });
    if (dup) throw conflict('A role with this name already exists');
    const role = await tx.role.create({
      data: {
        organizationId: ctx.organizationId,
        key,
        name: input.name,
        description: input.description,
        userType: input.userType,
        defaultScope: input.defaultScope,
        createdById: ctx.userId,
        permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
      },
    });
    await roleAudit(tx, {
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'ROLE_CREATED',
      roleId: role.id,
      roleKey: key,
      after: { name: input.name, userType: input.userType, permissions: perms.map((p) => p.key) },
    });
    await audit({ action: 'role.created', entityType: 'Role', entityId: role.id, organizationId: ctx.organizationId, metadata: { key }, req }, tx);
    return role;
  });
}

export async function updateRole(
  ctx: OrgContext,
  roleId: string,
  input: { name?: string; description?: string | null; defaultScope?: ScopeType; permissions?: string[] },
  req: Request,
) {
  const role = await loadRole(ctx, roleId);
  if (role.isSystem || role.organizationId !== ctx.organizationId) throw forbidden('System roles cannot be modified. Create a custom role instead.');
  const before = role.permissions.map((p) => p.permission);

  let nextPerms = before.map((p) => ({ key: p.key, isCritical: p.isCritical }));
  let permIds: string[] | undefined;
  if (input.permissions) {
    const resolved = await resolvePermissions(input.permissions, role.userType);
    nextPerms = resolved;
    permIds = resolved.map((p) => p.id);
  }
  // You must hold everything the role has now AND will have — otherwise a lower admin could
  // tamper with (strip or extend) a role more powerful than their own.
  const union = new Map([...before, ...nextPerms].map((p) => [p.key, p]));
  assertCanDefineRole(ctx.permissions, [...union.values()]);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.role.update({
      where: { id: roleId },
      data: { name: input.name, description: input.description, defaultScope: input.defaultScope },
    });
    if (permIds) {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({ data: permIds.map((permissionId) => ({ roleId, permissionId })) });
      await roleAudit(tx, {
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        action: 'ROLE_PERMISSIONS_CHANGED',
        roleId,
        roleKey: role.key,
        before: { permissions: before.map((p) => p.key).sort() },
        after: { permissions: nextPerms.map((p) => p.key).sort() },
      });
    }
    if (input.name || input.description !== undefined || input.defaultScope) {
      await roleAudit(tx, {
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        action: 'ROLE_UPDATED',
        roleId,
        roleKey: role.key,
        before: { name: role.name, description: role.description, defaultScope: role.defaultScope },
        after: { name: updated.name, description: updated.description, defaultScope: updated.defaultScope },
      });
    }
    await audit({ action: 'role.updated', entityType: 'Role', entityId: roleId, organizationId: ctx.organizationId, req }, tx);
    return updated;
  });
}

export async function deleteRole(ctx: OrgContext, roleId: string, req: Request) {
  const role = await loadRole(ctx, roleId);
  if (role.isSystem || role.organizationId !== ctx.organizationId) throw forbidden('System roles cannot be deleted');
  if (role._count.assignments > 0) throw conflict(`Revoke this role from its ${role._count.assignments} holder(s) before deleting it`);
  assertCanDefineRole(ctx.permissions, role.permissions.map((p) => p.permission));
  await prisma.$transaction(async (tx) => {
    await tx.role.update({ where: { id: roleId }, data: { deletedAt: new Date(), key: `${role.key}__deleted_${Date.now()}` } });
    await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'ROLE_DELETED', roleId, roleKey: role.key, before: { permissions: role.permissions.map((p) => p.permission.key) } });
    await audit({ action: 'role.deleted', entityType: 'Role', entityId: roleId, organizationId: ctx.organizationId, req }, tx);
  });
}

// ───────────────────────── Scope validation ─────────────────────────

async function validateScope(ctx: OrgContext, scope: ScopeBody) {
  if (scope.scopeType === 'DEPARTMENT') {
    if (!scope.departmentIds.length) throw badRequest('Select at least one department for a department scope');
    const n = await prisma.department.count({ where: { organizationId: ctx.organizationId, id: { in: scope.departmentIds } } });
    if (n !== new Set(scope.departmentIds).size) throw badRequest('One or more departments do not belong to this organization');
  }
  if (scope.scopeType === 'BATCH') {
    if (!scope.batchIds.length) throw badRequest('Select at least one batch for a batch scope');
    const n = await prisma.batch.count({ where: { organizationId: ctx.organizationId, id: { in: scope.batchIds } } });
    if (n !== new Set(scope.batchIds).size) throw badRequest('One or more batches do not belong to this organization');
  }
  return {
    scopeType: scope.scopeType,
    departmentIds: scope.scopeType === 'DEPARTMENT' ? [...new Set(scope.departmentIds)] : [],
    batchIds: scope.scopeType === 'BATCH' ? [...new Set(scope.batchIds)] : [],
  };
}

/** Shared by direct assignment and invitations. */
export async function assertGrantable(ctx: OrgContext, grant: { roleId: string } & ScopeBody, userType: MembershipUserType) {
  const role = await loadRole(ctx, grant.roleId);
  if (role.userType !== userType) throw badRequest(`${role.name} cannot be assigned to ${userType === 'ORGANIZATION_STAFF' ? 'staff' : 'student/alumni'} members`);
  if (role.isProtected && !ctx.roleKeys.includes(PROTECTED_ROLE_KEY)) throw forbidden(`Only an Organization Admin can assign ${role.name}`);
  if (role.isProtected && grant.scopeType !== 'ORGANIZATION') throw badRequest(`${role.name} must be assigned organization-wide`);
  const scope = await validateScope(ctx, grant);
  assertCanGrant(ctx.permissions, role.permissions.map((p) => p.permission), scope);
  return { role, scope };
}

// ───────────────────────── Assignments ─────────────────────────

async function loadTarget(ctx: OrgContext, membershipId: string) {
  const m = await prisma.organizationMembership.findFirst({
    where: { id: membershipId, organizationId: ctx.organizationId, deletedAt: null },
    include: { user: { select: { id: true, fullName: true } } },
  });
  if (!m) throw notFound('Member');
  assertCan(ctx, 'role.assign', { departmentId: m.departmentId, batchId: m.batchId, ownerUserId: m.userId });
  assertNotSelf(ctx.membershipId, m.id);
  return m;
}

export async function assignRole(ctx: OrgContext, membershipId: string, input: { roleId: string } & ScopeBody, req: Request) {
  const m = await loadTarget(ctx, membershipId);
  if (m.status !== 'ACTIVE') throw badRequest('Roles can only be assigned to active members');
  const { role, scope } = await assertGrantable(ctx, input, m.userType);

  return prisma.$transaction(async (tx) => {
    const active = await tx.membershipRole.findFirst({ where: { membershipId, roleId: role.id, revokedAt: null } });
    if (active) throw conflict(`${m.user.fullName} already has ${role.name}. Edit its scope instead.`);
    const a = await tx.membershipRole.create({ data: { membershipId, roleId: role.id, ...scope, assignedById: ctx.userId } });
    await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'ROLE_ASSIGNED', targetMembershipId: membershipId, roleId: role.id, roleKey: role.key, after: scope });
    await audit({ action: 'role.assigned', entityType: 'MembershipRole', entityId: a.id, organizationId: ctx.organizationId, metadata: { roleKey: role.key, membershipId, ...scope }, req }, tx);
    await notify({ userIds: [m.userId], organizationId: ctx.organizationId, type: 'role.assigned', title: `You were given the ${role.name} role`, link: `/app/org/${ctx.organizationId}` }, tx);
    return a;
  });
}

async function loadAssignment(ctx: OrgContext, membershipId: string, assignmentId: string) {
  const a = await prisma.membershipRole.findFirst({
    where: { id: assignmentId, membershipId, revokedAt: null, membership: { organizationId: ctx.organizationId } },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  if (!a) throw notFound('Role assignment');
  return a;
}

export async function updateAssignmentScope(ctx: OrgContext, membershipId: string, assignmentId: string, input: ScopeBody, req: Request) {
  const m = await loadTarget(ctx, membershipId);
  const a = await loadAssignment(ctx, membershipId, assignmentId);
  if (a.role.isProtected) throw badRequest(`${a.role.name} is always organization-wide`);
  const { scope } = await assertGrantable(ctx, { roleId: a.roleId, ...input }, m.userType);
  const before = { scopeType: a.scopeType, departmentIds: a.departmentIds, batchIds: a.batchIds };
  // Narrowing someone else's broad scope also requires covering their current scope.
  assertCanGrant(ctx.permissions, a.role.permissions.map((p) => p.permission), before);
  await prisma.$transaction(async (tx) => {
    await tx.membershipRole.update({ where: { id: a.id }, data: scope });
    await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'ROLE_SCOPE_CHANGED', targetMembershipId: membershipId, roleId: a.roleId, roleKey: a.role.key, before, after: scope });
    await audit({ action: 'role.scope_changed', entityType: 'MembershipRole', entityId: a.id, organizationId: ctx.organizationId, req }, tx);
  });
}

export async function revokeAssignment(ctx: OrgContext, membershipId: string, assignmentId: string, reason: string | undefined, req: Request) {
  const m = await loadTarget(ctx, membershipId);
  const a = await loadAssignment(ctx, membershipId, assignmentId);
  if (a.role.isProtected) {
    if (!ctx.roleKeys.includes(PROTECTED_ROLE_KEY)) throw forbidden(`Only an Organization Admin can revoke ${a.role.name}`);
    await assertNotLastAdmin(ctx.organizationId, membershipId);
  }
  // You can only take away what you could have given.
  assertCanGrant(ctx.permissions, a.role.permissions.map((p) => p.permission), { scopeType: a.scopeType, departmentIds: a.departmentIds, batchIds: a.batchIds });
  await prisma.$transaction(async (tx) => {
    await tx.membershipRole.update({ where: { id: a.id }, data: { revokedAt: new Date(), revokedById: ctx.userId, revokeReason: reason } });
    await roleAudit(tx, {
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'ROLE_REVOKED',
      targetMembershipId: membershipId,
      roleId: a.roleId,
      roleKey: a.role.key,
      before: { scopeType: a.scopeType, departmentIds: a.departmentIds, batchIds: a.batchIds },
      after: { reason: reason ?? null },
    });
    await audit({ action: 'role.revoked', entityType: 'MembershipRole', entityId: a.id, organizationId: ctx.organizationId, metadata: { roleKey: a.role.key, membershipId }, req }, tx);
    await notify({ userIds: [m.userId], organizationId: ctx.organizationId, type: 'role.revoked', title: `Your ${a.role.name} role was removed`, body: reason, severity: 'WARNING' }, tx);
  });
}

// ───────────────────────── Overrides ─────────────────────────

export async function setOverride(
  ctx: OrgContext,
  membershipId: string,
  input: { permissionKey: string; effect: 'GRANT' | 'DENY'; reason: string; expiresAt?: Date | null } & ScopeBody,
  req: Request,
) {
  const m = await loadTarget(ctx, membershipId);
  const [perm] = await resolvePermissions([input.permissionKey], m.userType);
  const scope = input.effect === 'DENY' ? { scopeType: 'ORGANIZATION' as const, departmentIds: [], batchIds: [] } : await validateScope(ctx, input);
  if (!perm!.scopable && scope.scopeType !== 'ORGANIZATION') throw badRequest(`${perm!.key} cannot be scoped`);
  // GRANT: delegation ceiling at the requested scope. DENY: you must hold it org-wide to strip it.
  assertCanGrant(ctx.permissions, [perm!], input.effect === 'DENY' ? { scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] } : scope);

  const existing = await prisma.membershipPermissionOverride.findUnique({ where: { membershipId_permissionId: { membershipId, permissionId: perm!.id } } });
  return prisma.$transaction(async (tx) => {
    const o = await tx.membershipPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId, permissionId: perm!.id } },
      create: { membershipId, permissionId: perm!.id, effect: input.effect, ...scope, reason: input.reason, expiresAt: input.expiresAt ?? null, createdById: ctx.userId },
      update: { effect: input.effect, ...scope, reason: input.reason, expiresAt: input.expiresAt ?? null, createdById: ctx.userId },
    });
    await roleAudit(tx, {
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'OVERRIDE_GRANTED',
      targetMembershipId: membershipId,
      permissionKey: perm!.key,
      before: existing ? { effect: existing.effect, scopeType: existing.scopeType } : undefined,
      after: { effect: input.effect, ...scope, reason: input.reason, expiresAt: input.expiresAt?.toISOString() ?? null },
    });
    await audit({ action: 'permission.override_set', entityType: 'MembershipPermissionOverride', entityId: o.id, organizationId: ctx.organizationId, metadata: { permission: perm!.key, effect: input.effect, membershipId }, req }, tx);
    return o;
  });
}

export async function removeOverride(ctx: OrgContext, membershipId: string, overrideId: string, req: Request) {
  await loadTarget(ctx, membershipId);
  const o = await prisma.membershipPermissionOverride.findFirst({ where: { id: overrideId, membershipId }, include: { permission: true } });
  if (!o) throw notFound('Override');
  // Removing a DENY effectively grants back; removing a GRANT takes away. Either way: ceiling applies.
  assertCanGrant(ctx.permissions, [o.permission], { scopeType: o.scopeType, departmentIds: o.departmentIds, batchIds: o.batchIds });
  await prisma.$transaction(async (tx) => {
    await tx.membershipPermissionOverride.delete({ where: { id: o.id } });
    await roleAudit(tx, { organizationId: ctx.organizationId, actorUserId: ctx.userId, action: 'OVERRIDE_REMOVED', targetMembershipId: membershipId, permissionKey: o.permission.key, before: { effect: o.effect, scopeType: o.scopeType } });
    await audit({ action: 'permission.override_removed', entityType: 'MembershipPermissionOverride', entityId: o.id, organizationId: ctx.organizationId, req }, tx);
  });
}

// ───────────────────────── Effective permissions & history ─────────────────────────

export async function effectivePermissionsOf(ctx: OrgContext, membershipId: string) {
  const m = await prisma.organizationMembership.findFirst({ where: { id: membershipId, organizationId: ctx.organizationId }, select: { userId: true, departmentId: true, batchId: true } });
  if (!m) throw notFound('Member');
  assertCan(ctx, 'role.read');
  assertCan(ctx, 'membership.read', { departmentId: m.departmentId, batchId: m.batchId, ownerUserId: m.userId });
  const { loadOrgContext } = await import('../../rbac/context.js');
  try {
    const target = await loadOrgContext(m.userId, ctx.organizationId);
    return serialise(target.permissions);
  } catch {
    return {}; // inactive membership ⇒ no effective permissions
  }
}

export async function roleHistory(ctx: OrgContext, q: PaginationQuery & { membershipId?: string; roleId?: string }) {
  const where: Prisma.RoleAssignmentAuditLogWhereInput = {
    organizationId: ctx.organizationId,
    ...(q.membershipId ? { targetMembershipId: q.membershipId } : {}),
    ...(q.roleId ? { roleId: q.roleId } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.roleAssignmentAuditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(q),
      include: {
        actor: { select: { fullName: true } },
        targetMembership: { select: { id: true, user: { select: { fullName: true } } } },
      },
    }),
    prisma.roleAssignmentAuditLog.count({ where }),
  ]);
  return paged(items, total, q);
}
