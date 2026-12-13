/**
 * Idempotent seed: permission catalogue + platform system role templates.
 * Safe to re-run after adding permissions. Never creates users or organizations
 * (the Super Admin is created by scripts/bootstrap-super-admin.ts).
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PERMISSIONS, ROLE_TEMPLATES } from '../src/rbac/catalogue.js';

const prisma = new PrismaClient();

export async function seedRbac(client: PrismaClient = prisma) {
  for (const p of PERMISSIONS) {
    const data = {
      module: p.module,
      description: p.description,
      isCritical: p.critical ?? false,
      scopable: p.scopable ?? true,
      allowedUserTypes: p.userTypes ?? ['ORGANIZATION_STAFF' as const],
    };
    await client.permission.upsert({ where: { key: p.key }, create: { key: p.key, ...data }, update: data });
  }
  const allPerms = await client.permission.findMany();
  const idOf = new Map(allPerms.map((p) => [p.key, p.id]));

  for (const t of ROLE_TEMPLATES) {
    const keys = t.permissions === '*' ? [...idOf.keys()] : t.permissions;
    const unknown = keys.filter((k) => !idOf.has(k));
    if (unknown.length) throw new Error(`Role ${t.key} references unknown permissions: ${unknown.join(', ')}`);

    const existing = await client.role.findFirst({ where: { organizationId: null, key: t.key } });
    const data = {
      name: t.name,
      description: t.description,
      userType: t.userType,
      isSystem: true,
      isProtected: t.protected ?? false,
      defaultScope: t.defaultScope ?? ('ORGANIZATION' as const),
    };
    const role = existing
      ? await client.role.update({ where: { id: existing.id }, data })
      : await client.role.create({ data: { ...data, key: t.key, organizationId: null } });

    await client.$transaction([
      client.rolePermission.deleteMany({ where: { roleId: role.id } }),
      client.rolePermission.createMany({ data: keys.map((k) => ({ roleId: role.id, permissionId: idOf.get(k)! })) }),
    ]);
  }
  return { permissions: PERMISSIONS.length, roles: ROLE_TEMPLATES.length };
}

const isMain = process.argv[1]?.replace(/\\/g, '/').match(/prisma\/seed\.(ts|js)$/) != null;
if (isMain) {
  seedRbac()
    .then((r) => console.log(`✔ Seeded ${r.permissions} permissions and ${r.roles} system roles`))
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
