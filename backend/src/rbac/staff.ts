/** Finds the staff whose permission covers one student, so the right people are told and nobody else. */
import { prisma } from '../lib/prisma.js';
import { computeEffectivePermissions, scopeAllows } from './engine.js';
import { membershipAttrs } from './context.js';

export async function staffCovering(organizationId: string, permission: string, studentMembershipId: string) {
  const student = await membershipAttrs(organizationId, studentMembershipId);
  const has = { some: { permission: { key: permission } } };
  const rows = await prisma.organizationMembership.findMany({
    where: { organizationId, status: 'ACTIVE', deletedAt: null, userType: 'ORGANIZATION_STAFF', OR: [{ roles: { some: { revokedAt: null, role: { deletedAt: null, permissions: has } } } }, { overrides: { some: { permission: { key: permission } } } }] },
    select: {
      id: true, userId: true,
      roles: { where: { revokedAt: null, role: { deletedAt: null, permissions: has } }, select: { scopeType: true, departmentIds: true, batchIds: true, role: { select: { key: true } } } },
      overrides: { where: { permission: { key: permission } }, select: { effect: true, scopeType: true, departmentIds: true, batchIds: true, expiresAt: true } },
    },
  });
  return rows
    .filter((m) => {
      const scope = computeEffectivePermissions(m.roles.map((r) => ({ ...r, roleKey: r.role.key, permissions: [permission] })), m.overrides.map((o) => ({ ...o, permission }))).get(permission);
      return Boolean(scope && scopeAllows(scope, { userId: m.userId, membershipId: m.id }, student));
    })
    .map((m) => m.userId);
}
