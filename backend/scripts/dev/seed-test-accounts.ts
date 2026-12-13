/**
 * LOCAL TEST ACCOUNTS ONLY: one login per role, so every screen can be checked by hand.
 *
 *   npx tsx scripts/dev/seed-test-accounts.ts
 *
 * - Refuses to run in production or against a non-local database.
 * - Never changes the password of an account that already exists.
 * - Passwords are random, kept in backend/.env (DEV_TEST_*) and listed in backend/TEST_ACCOUNTS.local.md.
 *   Both files are gitignored.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { PrismaClient, type ScopeType } from '@prisma/client';
import { hashPassword } from '../../src/lib/crypto.js';

const prisma = new PrismaClient();
const url = new URL(process.env.DATABASE_URL ?? '');
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
  console.error('Refusing to create test accounts: this is not a local development database.');
  process.exit(1);
}

interface Spec { key: string; label: string; email: string; role: string; scope?: ScopeType; student?: boolean }
const SPECS: Spec[] = [
  { key: 'SUPERADMIN', label: 'Platform Super Admin', email: 'superadmin.test@ltit.localhost', role: 'PLATFORM' },
  { key: 'TPO', label: 'Organization Admin', email: 'tpo@ltit.localhost', role: 'ORGANIZATION_ADMIN' },
  { key: 'TPOHEAD', label: 'TPO Head', email: 'tpohead@ltit.localhost', role: 'TPO_HEAD' },
  { key: 'TPOOFFICER', label: 'TPO Officer', email: 'tpoofficer@ltit.localhost', role: 'TPO_OFFICER' },
  { key: 'PLACEMENTCOORD', label: 'Placement Coordinator (CSE)', email: 'coordinator@ltit.localhost', role: 'PLACEMENT_COORDINATOR', scope: 'DEPARTMENT' },
  { key: 'HOD', label: 'Department HOD (CSE)', email: 'hod@ltit.localhost', role: 'DEPARTMENT_HOD', scope: 'DEPARTMENT' },
  { key: 'FACULTY', label: 'Faculty Coordinator (CSE)', email: 'faculty@ltit.localhost', role: 'FACULTY_COORDINATOR', scope: 'DEPARTMENT' },
  { key: 'MENTOR', label: 'Mentor', email: 'mentor@ltit.localhost', role: 'MENTOR', scope: 'ASSIGNED' },
  { key: 'TRAINING', label: 'Training Coordinator', email: 'training@ltit.localhost', role: 'TRAINING_COORDINATOR' },
  { key: 'INTERNSHIP', label: 'Internship Coordinator', email: 'internship@ltit.localhost', role: 'INTERNSHIP_COORDINATOR' },
  { key: 'STUDENT2', label: 'Student', email: 'student2@ltit.localhost', role: 'STUDENT', scope: 'OWN', student: true },
  { key: 'STUDENT', label: 'Alumni', email: 'student1@ltit.localhost', role: 'ALUMNI', scope: 'OWN', student: true },
  { key: 'RECRUITER', label: 'Recruiter', email: 'hr@acme.localhost', role: 'RECRUITER' },
];

const ENV = '.env';
const envValue = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(ENV, 'utf8'))?.[1]?.trim().replace(/^"|"$/g, '');
const remember = (name: string, value: string) => {
  if (envValue(name) === undefined) appendFileSync(ENV, `\n${name}=${value}`);
};
const newPassword = () => `Dev-${randomBytes(9).toString('base64url')}-1a`;

async function main() {
  const org = await prisma.organization.findFirstOrThrow({ where: { memberships: { some: { user: { email: 'tpo@ltit.localhost' } } } } });
  const dept = await prisma.department.findFirst({ where: { organizationId: org.id, code: 'CSE' } });
  const rows: string[] = [];

  for (const s of SPECS) {
    const emailVar = `DEV_TEST_${s.key}_EMAIL`;
    const passVar = `DEV_TEST_${s.key}_PASSWORD`;
    const email = envValue(emailVar) ?? s.email;
    let user = await prisma.user.findUnique({ where: { email } });
    let password = envValue(passVar);
    if (!user) {
      password ??= newPassword();
      user = await prisma.user.create({ data: { email, fullName: `Test ${s.label}`, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() } });
      if (s.role === 'PLATFORM') {
        await prisma.platformAdmin.create({ data: { userId: user.id, createdVia: 'dev-test-seed' } });
      } else if (s.role !== 'RECRUITER') {
        const role = await prisma.role.findFirstOrThrow({ where: { key: s.role, organizationId: null } });
        const m = await prisma.organizationMembership.create({
          data: { organizationId: org.id, userId: user.id, userType: s.student ? 'STUDENT_ALUMNI' : 'ORGANIZATION_STAFF', status: 'ACTIVE', departmentId: dept?.id },
        });
        await prisma.membershipRole.create({
          data: { membershipId: m.id, roleId: role.id, scopeType: s.scope ?? 'ORGANIZATION', departmentIds: s.scope === 'DEPARTMENT' && dept ? [dept.id] : [] },
        });
      }
    }
    remember(emailVar, email);
    if (password) remember(passVar, password);
    rows.push(`| ${s.label} | ${email} | ${password ? `\`${password}\`` : 'not recorded (account existed before)'} |`);
  }

  const file = 'TEST_ACCOUNTS.local.md';
  writeFileSync(file, `# Local test logins (never commit, never use in production)\n\nApp: ${process.env.APP_URL ?? 'http://localhost:5174'}\n\n| Role | Email | Password |\n|---|---|---|\n${rows.join('\n')}\n`);
  console.log(`${existsSync(file) ? 'Wrote' : 'Failed to write'} ${file} (${rows.length} roles).`);
}

main().catch((e) => { console.error(e.message ?? e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
