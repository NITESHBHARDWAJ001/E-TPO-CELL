import type { Request } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { conflict, unauthorized, badRequest } from '../../lib/errors.js';
import { dummyVerify, hashPassword, randomToken, sha256, verifyPassword } from '../../lib/crypto.js';
import { clientIp } from '../../lib/http.js';
import { signAccessToken } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { consentRequired, recordConsent } from '../privacy/consent.js';
import { requireSecondStep } from './two-factor.service.js';
import { listMyRecruiterAccounts } from '../recruiters/recruiters.service.js';
import { appLink, sendEmailSafe } from '../../services/email/index.js';

const MAX_FAILED_LOGINS = 8;
const LOCK_MINUTES = 15;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

async function issueSession(userId: string, req: Request, familyId?: string): Promise<IssuedTokens> {
  const refreshToken = randomToken(32);
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const session = await prisma.session.create({
    data: {
      userId,
      familyId: familyId ?? randomToken(12),
      tokenHash: sha256(refreshToken),
      userAgent: req.headers['user-agent']?.slice(0, 300),
      ipAddress: clientIp(req),
      expiresAt: refreshExpiresAt,
    },
  });
  return { accessToken: signAccessToken(userId, session.id), refreshToken, refreshExpiresAt };
}

async function createVerificationToken(userId: string, purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET', ttlMinutes: number) {
  const token = randomToken(32);
  // Invalidate earlier unused tokens of the same purpose.
  await prisma.verificationToken.updateMany({
    where: { userId, purpose, usedAt: null },
    data: { usedAt: new Date() },
  });
  await prisma.verificationToken.create({
    data: { userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMinutes * 60_000) },
  });
  return token;
}

export async function sendVerificationEmail(userId: string, email: string, fullName: string) {
  const token = await createVerificationToken(userId, 'EMAIL_VERIFICATION', 60 * 24);
  await sendEmailSafe({
    to: email,
    subject: 'Verify your email address',
    text: `Hello ${fullName},\n\nConfirm your email address to finish setting up your account:\n${appLink(`/verify-email?token=${token}`)}\n\nThis link expires in 24 hours.`,
  });
}

export async function register(input: { fullName: string; email: string; password: string }, req: Request) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict('An account with this email already exists. Try signing in instead.');
  const user = await prisma.user.create({
    data: { email: input.email, fullName: input.fullName, passwordHash: await hashPassword(input.password) },
  });
  await recordConsent(user.id, req);
  await audit({ action: 'user.registered', entityType: 'User', entityId: user.id, actorUserId: user.id, req });
  await sendVerificationEmail(user.id, user.email, user.fullName);
  return { user, tokens: await issueSession(user.id, req) };
}

export async function login(input: { email: string; password: string; code?: string }, req: Request) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const generic = unauthorized('Incorrect email or password');
  if (!user || user.deletedAt) {
    await dummyVerify(input.password);
    throw generic;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw unauthorized('Too many failed attempts. Try again in a few minutes or reset your password.');
  }
  if (user.status !== 'ACTIVE') throw unauthorized('This account is disabled. Contact your administrator.');

  const ok = await verifyPassword(user.passwordHash, input.password);
  // A wrong second step counts towards the same lock as a wrong password, so codes can't be guessed either.
  const second = ok ? await requireSecondStep(user, input.code) : 'NOT_NEEDED';
  if (!ok || second === 'WRONG') {
    const failed = user.failedLogins + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLogins: failed >= MAX_FAILED_LOGINS ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : undefined,
      },
    });
    await audit({ action: 'auth.login_failed', entityType: 'User', entityId: user.id, actorUserId: user.id, req });
    if (second === 'WRONG') throw unauthorized('That code is not right or was already used. Wait for the next one.');
    throw generic;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  await audit({ action: 'auth.login', entityType: 'User', entityId: user.id, actorUserId: user.id, req });
  return { user, tokens: await issueSession(user.id, req) };
}

/**
 * Refresh-token rotation with reuse detection. Presenting an already-rotated token means
 * the token was copied: revoke the whole family and force re-authentication.
 */
export async function refresh(refreshToken: string | undefined, req: Request) {
  if (!refreshToken) throw unauthorized('No session');
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
  if (!session) throw unauthorized('Session expired');

  if (session.rotatedAt || session.revokedAt) {
    await prisma.session.updateMany({
      where: { familyId: session.familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'refresh_token_reuse' },
    });
    await audit({ action: 'auth.refresh_reuse_detected', entityType: 'Session', entityId: session.id, actorUserId: session.userId, req });
    throw unauthorized('Session expired');
  }
  if (session.expiresAt < new Date() || session.user.status !== 'ACTIVE' || session.user.deletedAt) {
    throw unauthorized('Session expired');
  }

  // Atomic claim: only one concurrent refresh can rotate a given token.
  const claimed = await prisma.session.updateMany({
    where: { id: session.id, rotatedAt: null, revokedAt: null },
    data: { rotatedAt: new Date(), revokedAt: new Date(), revokeReason: 'rotated' },
  });
  if (claimed.count !== 1) throw unauthorized('Session expired');

  return { user: session.user, tokens: await issueSession(session.userId, req, session.familyId) };
}

export async function logout(refreshToken: string | undefined) {
  if (!refreshToken) return;
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(refreshToken) } });
  if (!session) return;
  await prisma.session.updateMany({
    where: { familyId: session.familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: 'logout' },
  });
}

export async function verifyEmail(token: string) {
  const vt = await prisma.verificationToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!vt || vt.purpose !== 'EMAIL_VERIFICATION' || vt.usedAt || vt.expiresAt < new Date()) {
    throw badRequest('This verification link is invalid or has expired');
  }
  await prisma.$transaction([
    prisma.verificationToken.update({ where: { id: vt.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: vt.userId }, data: { emailVerifiedAt: new Date() } }),
  ]);
}

export async function forgotPassword(email: string, req: Request) {
  const user = await prisma.user.findUnique({ where: { email } });
  // Always respond identically — no account enumeration.
  if (!user || user.deletedAt || user.status === 'DISABLED') return;
  const token = await createVerificationToken(user.id, 'PASSWORD_RESET', 30);
  await audit({ action: 'auth.password_reset_requested', entityType: 'User', entityId: user.id, actorUserId: user.id, req });
  await sendEmailSafe({
    to: user.email,
    subject: 'Reset your password',
    text: `Hello ${user.fullName},\n\nUse this link to set a new password (valid for 30 minutes):\n${appLink(`/reset-password?token=${token}`)}\n\nIf you did not request this, you can ignore this email.`,
  });
}

export async function resetPassword(token: string, password: string, req: Request) {
  const vt = await prisma.verificationToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!vt || vt.purpose !== 'PASSWORD_RESET' || vt.usedAt || vt.expiresAt < new Date()) {
    throw badRequest('This reset link is invalid or has expired');
  }
  const passwordHash = await hashPassword(password);
  await prisma.$transaction([
    prisma.verificationToken.update({ where: { id: vt.id }, data: { usedAt: new Date() } }),
    // Proving inbox control also verifies the email.
    prisma.user.update({
      where: { id: vt.userId },
      data: { passwordHash, failedLogins: 0, lockedUntil: null, emailVerifiedAt: new Date() },
    }),
    prisma.session.updateMany({ where: { userId: vt.userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'password_reset' } }),
  ]);
  await audit({ action: 'auth.password_reset', entityType: 'User', entityId: vt.userId, actorUserId: vt.userId, req });
}

export async function changePassword(userId: string, sessionId: string, current: string, next: string, req: Request) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(user.passwordHash, current))) throw badRequest('Current password is incorrect');
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next) } }),
    // Sign out every other device.
    prisma.session.updateMany({
      where: { userId, revokedAt: null, NOT: { id: sessionId } },
      data: { revokedAt: new Date(), revokeReason: 'password_changed' },
    }),
  ]);
  await audit({ action: 'auth.password_changed', entityType: 'User', entityId: userId, actorUserId: userId, req });
}

/** Everything the web app needs after sign-in: profile, platform flag, memberships. */
export async function getMe(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      phone: true,
      emailVerifiedAt: true,
      totpEnabledAt: true,
      recoveryCodes: true,
      createdAt: true,
      platformAdmin: { select: { role: true } },
      memberships: {
        where: { deletedAt: null, organization: { deletedAt: null } },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          status: true,
          userType: true,
          organization: { select: { id: true, name: true, slug: true, shortName: true, status: true } },
          roles: { where: { revokedAt: null }, select: { role: { select: { key: true, name: true } } } },
        },
      },
    },
  });
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    emailVerified: Boolean(user.emailVerifiedAt),
    createdAt: user.createdAt,
    twoFactor: { on: Boolean(user.totpEnabledAt), recoveryCodesLeft: user.recoveryCodes.length },
    isPlatformAdmin: Boolean(user.platformAdmin),
    consentRequired: await consentRequired(user.id),
    memberships: user.memberships.map((m) => ({
      id: m.id,
      status: m.status,
      userType: m.userType,
      organization: m.organization,
      roles: m.roles.map((r) => r.role),
    })),
    recruiterAccounts: await listMyRecruiterAccounts(user.id),
  };
}
