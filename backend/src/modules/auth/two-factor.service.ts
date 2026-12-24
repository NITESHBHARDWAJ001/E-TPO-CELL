/**
 * Two-step sign-in with an authenticator app. The secret is stored encrypted, recovery codes only as hashes, and each code
 * works once. Losing both the phone and the recovery codes needs a platform admin.
 */
import type { Request } from 'express';
import type { User } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError, badRequest, conflict, unauthorized } from '../../lib/errors.js';
import { randomToken, sha256, verifyPassword } from '../../lib/crypto.js';
import { decryptSecret, encryptSecret } from '../../lib/secrets.js';
import { matchTotp, newTotpSecret } from '../../lib/totp.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';

const normal = (c: string) => c.replace(/[\s-]/g, '').toUpperCase();
const freshCodes = () => Array.from({ length: 10 }, () => sha256(randomToken(16)).slice(0, 10).toUpperCase());
const showCode = (c: string) => `${c.slice(0, 5)}-${c.slice(5)}`;

async function checkPassword(userId: string, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(user.passwordHash, password))) throw badRequest('Your password is not correct');
  return user;
}

export async function setup(userId: string, password: string) {
  const user = await checkPassword(userId, password);
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on');
  const secret = newTotpSecret();
  await prisma.user.update({ where: { id: userId }, data: { totpSecretEnc: encryptSecret(secret), totpLastStep: null } });
  return { secret, uri: `otpauth://totp/${encodeURIComponent(`E-TPO:${user.email}`)}?secret=${secret}&issuer=E-TPO` };
}

export async function enable(userId: string, sessionId: string, code: string, req: Request) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on');
  if (!user.totpSecretEnc) throw badRequest('Start the setup again');
  const step = matchTotp(decryptSecret(user.totpSecretEnc), normal(code), null);
  if (step == null) throw badRequest('That code is not right. Check that the time on your phone is set automatically.');
  const codes = freshCodes();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: codes.map(sha256) } });
    // Sessions opened with only a password end here.
    await tx.session.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit({ action: 'auth.two_factor_enabled', entityType: 'User', entityId: userId, actorUserId: userId, req }, tx);
  });
  return { recoveryCodes: codes.map(showCode) };
}

/** Checks a code from the app, or a recovery code, and uses it up. */
export async function consumeCode(user: Pick<User, 'id' | 'totpSecretEnc' | 'totpLastStep' | 'recoveryCodes'>, raw: string): Promise<boolean> {
  const code = normal(raw);
  if (/^\d{6}$/.test(code)) {
    const step = user.totpSecretEnc ? matchTotp(decryptSecret(user.totpSecretEnc), code, user.totpLastStep) : null;
    if (step == null) return false;
    // The condition makes the same code fail if two requests arrive together.
    return (await prisma.user.updateMany({ where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } })).count === 1;
  }
  const h = sha256(code);
  if (!user.recoveryCodes.includes(h)) return false;
  return (await prisma.user.updateMany({ where: { id: user.id, recoveryCodes: { has: h } }, data: { recoveryCodes: user.recoveryCodes.filter((x) => x !== h) } })).count === 1;
}

/** Called after the password was right. Throws a distinct code so the sign-in page can ask for the second step. */
export async function requireSecondStep(user: User, code: string | undefined): Promise<'NOT_NEEDED' | 'OK' | 'WRONG'> {
  if (!user.totpEnabledAt) return 'NOT_NEEDED';
  if (!code) throw new AppError(401, 'TWO_FACTOR_REQUIRED', 'Enter the 6-digit code from your authenticator app');
  return (await consumeCode(user, code)) ? 'OK' : 'WRONG';
}

export async function disable(userId: string, password: string, code: string, req: Request) {
  const user = await checkPassword(userId, password);
  if (!user.totpEnabledAt) throw conflict('Two-step sign-in is already off');
  if (!(await consumeCode(user, code))) throw unauthorized('That code is not right');
  await clear(userId);
  await audit({ action: 'auth.two_factor_disabled', entityType: 'User', entityId: userId, actorUserId: userId, req });
}

const clear = (userId: string) => prisma.user.update({ where: { id: userId }, data: { totpEnabledAt: null, totpSecretEnc: null, totpLastStep: null, recoveryCodes: [] } });

/** Platform admin, for someone who lost their phone and codes. All their sessions end and they are told. */
export async function resetByAdmin(userId: string, adminId: string, note: string, req: Request) {
  if (userId === adminId) throw badRequest('Turn off your own two-step sign-in from your account page');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } });
  if (!user.totpEnabledAt) throw conflict('Two-step sign-in is not on for this person');
  await clear(userId);
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await notify({ userIds: [userId], type: 'auth.two_factor_reset', title: 'Two-step sign-in was turned off for your account', body: 'A platform admin did this at your request. Turn it on again from your account page.', link: '/app/account', severity: 'WARNING' });
  await audit({ action: 'auth.two_factor_reset', entityType: 'User', entityId: userId, actorUserId: adminId, metadata: { note }, req });
}
