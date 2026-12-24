import request from 'supertest';
import { vi } from 'vitest';
import type { MembershipUserType, ScopeType } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword } from '../src/lib/crypto.js';
import { seedRbac } from '../prisma/seed.js';
import { DOCUMENTS, LEGAL_VERSION } from '../src/modules/privacy/consent.js';
import { emailProvider } from '../src/services/email/index.js';

export const hasDb = Boolean(process.env.TEST_DATABASE_URL);
export const app = createApp();
export const api = () => request(app);
export const PASSWORD = 'CorrectHorse42';

/** Captures outgoing emails so tests can follow links (invitations, verification). */
export const sentEmails: { to: string; subject: string; text: string }[] = [];
vi.spyOn(emailProvider, 'send').mockImplementation(async (m) => {
  sentEmails.push(m);
  return { id: 'test' };
});
export const lastTokenFor = (email: string, path: string) => {
  const mail = [...sentEmails].reverse().find((m) => m.to === email && m.text.includes(path));
  const match = mail?.text.match(new RegExp(`${path.replace(/[/?]/g, '\\$&')}([A-Za-z0-9_-]+)`));
  return match?.[1];
};

export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
  await seedRbac(prisma);
  sentEmails.length = 0;
}

let seq = 0;
export async function createUser(opts: { email?: string; fullName?: string; platformAdmin?: boolean; verified?: boolean; accepted?: boolean } = {}) {
  seq++;
  const user = await prisma.user.create({
    data: {
      email: opts.email ?? `user${seq}_${Date.now()}@example.test`,
      fullName: opts.fullName ?? `Test User ${seq}`,
      passwordHash: await hashPassword(PASSWORD),
      emailVerifiedAt: opts.verified === false ? null : new Date(),
      ...(opts.accepted !== false && { consents: { create: DOCUMENTS.map((document) => ({ document, version: LEGAL_VERSION })) } }),
    },
  });
  if (opts.platformAdmin) await prisma.platformAdmin.create({ data: { userId: user.id } });
  return user;
}

export async function login(email: string) {
  const res = await api().post('/api/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.accessToken as string;
}

export async function createOrg(name: string) {
  return prisma.organization.create({
    data: { name, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}`, contactEmail: 'org@example.test', status: 'ACTIVE' },
  });
}

export async function systemRole(key: string) {
  return prisma.role.findFirstOrThrow({ where: { organizationId: null, key } });
}

export async function addMember(
  orgId: string,
  userId: string,
  roles: { key: string; scopeType?: ScopeType; departmentIds?: string[]; batchIds?: string[] }[],
  opts: { userType?: MembershipUserType; departmentId?: string; status?: 'ACTIVE' | 'PENDING_VERIFICATION' } = {},
) {
  const m = await prisma.organizationMembership.create({
    data: {
      organizationId: orgId,
      userId,
      userType: opts.userType ?? 'ORGANIZATION_STAFF',
      status: opts.status ?? 'ACTIVE',
      departmentId: opts.departmentId,
    },
  });
  for (const r of roles) {
    const role = await systemRole(r.key);
    await prisma.membershipRole.create({
      data: { membershipId: m.id, roleId: role.id, scopeType: r.scopeType ?? 'ORGANIZATION', departmentIds: r.departmentIds ?? [], batchIds: r.batchIds ?? [] },
    });
  }
  return m;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
