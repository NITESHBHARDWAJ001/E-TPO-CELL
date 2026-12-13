/**
 * Dev-only: creates (or resets) a local test student in an organization so placement flows can be
 * exercised by hand. Refuses to run when NODE_ENV=production or for emails outside *.localhost.
 *
 *   DEV_TEST_STUDENT2_EMAIL=... DEV_TEST_STUDENT2_PASSWORD=... npx tsx scripts/dev/create-test-student.ts <orgId> [cgpa]
 */
import 'dotenv/config';
import { prisma } from '../../src/lib/prisma.js';
import { hashPassword } from '../../src/lib/crypto.js';

const [orgId, cgpaArg] = process.argv.slice(2);
const email = process.env.DEV_TEST_STUDENT2_EMAIL;
const password = process.env.DEV_TEST_STUDENT2_PASSWORD;
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run in production');
if (!orgId || !email || !password) throw new Error('Usage: set DEV_TEST_STUDENT2_EMAIL/PASSWORD and pass <orgId>');
if (!email.endsWith('.localhost')) throw new Error('Test accounts must use a .localhost email');

const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
const dept = await prisma.department.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { code: 'asc' } });
const batch = dept ? await prisma.batch.findFirst({ where: { organizationId: orgId, departmentId: dept.id } }) : null;
const role = await prisma.role.findFirstOrThrow({ where: { organizationId: null, key: 'STUDENT' } });

const user = await prisma.user.upsert({
  where: { email },
  create: { email, fullName: 'Test Student Two', passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
  update: { passwordHash: await hashPassword(password) },
});
const membership =
  (await prisma.organizationMembership.findFirst({ where: { organizationId: orgId, userId: user.id, deletedAt: null } })) ??
  (await prisma.organizationMembership.create({
    data: { organizationId: orgId, userId: user.id, userType: 'STUDENT_ALUMNI', status: 'ACTIVE', departmentId: dept?.id, batchId: batch?.id, studentId: 'TEST-0002' },
  }));
if (!(await prisma.membershipRole.findFirst({ where: { membershipId: membership.id, roleId: role.id, revokedAt: null } }))) {
  await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id, scopeType: 'OWN' } });
}
await prisma.studentProfile.upsert({
  where: { membershipId: membership.id },
  create: { organizationId: orgId, membershipId: membership.id, userId: user.id, cgpa: Number(cgpaArg ?? 8.1), tenthPercent: 88, twelfthPercent: 84 },
  update: {},
});
console.log(`ok: test student in "${org.name}" (department ${dept?.code ?? 'none'}, batch ${batch?.name ?? 'none'})`);
await prisma.$disconnect();
