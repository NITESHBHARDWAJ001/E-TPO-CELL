/**
 * Controlled Platform Super Admin bootstrap. This is the ONLY way to create a platform admin.
 *
 *   npm run bootstrap:super-admin                      # interactive prompts
 *   BOOTSTRAP_ADMIN_EMAIL=… BOOTSTRAP_ADMIN_NAME=… BOOTSTRAP_ADMIN_PASSWORD=… npm run bootstrap:super-admin
 *
 * Safety:
 *  - Refuses to run if a platform admin already exists, unless --add is passed explicitly
 *    (for adding a second operator, e.g. during handover).
 *  - Must be run with shell access to the server/DB — there is no HTTP path.
 *  - Writes an AuditLog entry.
 */
import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/lib/crypto.js';
import { emailSchema, passwordSchema } from '../src/modules/auth/auth.schemas.js';

const prisma = new PrismaClient();

async function ask(rl: readline.Interface, q: string, fallback?: string) {
  if (fallback) return fallback;
  return (await rl.question(q)).trim();
}

async function main() {
  const allowAdd = process.argv.includes('--add');
  const existing = await prisma.platformAdmin.count();
  if (existing > 0 && !allowAdd) {
    console.error('A platform administrator already exists. Re-run with --add to create another (this is audited).');
    process.exitCode = 1;
    return;
  }

  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const email = emailSchema.parse(await ask(rl, 'Admin email: ', process.env.BOOTSTRAP_ADMIN_EMAIL));
    const fullName = (await ask(rl, 'Full name: ', process.env.BOOTSTRAP_ADMIN_NAME)) || 'Platform Administrator';
    const password = passwordSchema.parse(await ask(rl, 'Password (min 10 chars, letters + numbers): ', process.env.BOOTSTRAP_ADMIN_PASSWORD));

    const result = await prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({ where: { email } });
      if (user) {
        console.log('An account with this email exists; promoting it to platform administrator (password unchanged).');
      } else {
        user = await tx.user.create({
          data: { email, fullName, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
        });
      }
      const admin = await tx.platformAdmin.upsert({
        where: { userId: user.id },
        create: { userId: user.id, createdVia: allowAdd ? 'bootstrap-cli --add' : 'bootstrap-cli' },
        update: {},
      });
      await tx.auditLog.create({
        data: { action: 'platform_admin.bootstrapped', entityType: 'PlatformAdmin', entityId: admin.id, actorType: 'SYSTEM', metadata: { email } },
      });
      return { user, admin };
    });
    console.log(`✔ Platform Super Admin ready: ${result.user.email}`);
  } finally {
    rl.close();
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
