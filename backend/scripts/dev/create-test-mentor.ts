/**
 * Dev-only: creates (or resets) a local test staff mentor (ASSIGNED scope) and assigns one student to them,
 * so task delegation and scope intersection can be exercised by hand. Refuses production and non-*.localhost emails.
 *
 *   DEV_TEST_MENTOR_EMAIL=... DEV_TEST_MENTOR_PASSWORD=... npx tsx scripts/dev/create-test-mentor.ts <orgId> <menteeEmail>
 */
import 'dotenv/config';
import { prisma } from '../../src/lib/prisma.js';
import { hashPassword } from '../../src/lib/crypto.js';

const [orgId, menteeEmail] = process.argv.slice(2);
const email = process.env.DEV_TEST_MENTOR_EMAIL;
const password = process.env.DEV_TEST_MENTOR_PASSWORD;
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run in production');
if (!orgId || !menteeEmail || !email || !password) throw new Error('Usage: set DEV_TEST_MENTOR_EMAIL/PASSWORD and pass <orgId> <menteeEmail>');
if (!email.endsWith('.localhost') || !menteeEmail.endsWith('.localhost')) throw new Error('Test accounts must use a .localhost email');

const role = await prisma.role.findFirstOrThrow({ where: { organizationId: null, key: 'MENTOR' } });
const user = await prisma.user.upsert({
  where: { email },
  create: { email, fullName: 'Test Mentor', passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
  update: { passwordHash: await hashPassword(password) },
});
const mentor =
  (await prisma.organizationMembership.findFirst({ where: { organizationId: orgId, userId: user.id, deletedAt: null } })) ??
  (await prisma.organizationMembership.create({ data: { organizationId: orgId, userId: user.id, userType: 'ORGANIZATION_STAFF', status: 'ACTIVE' } }));
if (!(await prisma.membershipRole.findFirst({ where: { membershipId: mentor.id, roleId: role.id, revokedAt: null } }))) {
  await prisma.membershipRole.create({ data: { membershipId: mentor.id, roleId: role.id, scopeType: 'ASSIGNED' } });
}
const mentee = await prisma.organizationMembership.findFirstOrThrow({ where: { organizationId: orgId, deletedAt: null, user: { email: menteeEmail } } });
if (!(await prisma.mentorAssignment.findFirst({ where: { mentorMembershipId: mentor.id, menteeMembershipId: mentee.id, endedAt: null } }))) {
  await prisma.mentorAssignment.create({ data: { organizationId: orgId, mentorMembershipId: mentor.id, menteeMembershipId: mentee.id } });
}
console.log('ok: test mentor created and assigned to one student');
await prisma.$disconnect();
