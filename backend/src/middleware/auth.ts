import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { consentNeeded, forbidden, unauthorized } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/http.js';
import { consentRequired } from '../modules/privacy/consent.js';
import { loadOrgContext, type OrgContext } from '../rbac/context.js';

interface AccessClaims {
  sub: string;
  sid: string;
  typ: 'access';
}

export function signAccessToken(userId: string, sessionId: string) {
  return jwt.sign({ sid: sessionId, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    algorithm: 'HS256',
    issuer: 'etpo-api',
    audience: 'etpo-web',
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'],
    issuer: 'etpo-api',
    audience: 'etpo-web',
  }) as jwt.JwtPayload;
  if (claims.typ !== 'access' || typeof claims.sub !== 'string' || typeof claims.sid !== 'string') {
    throw unauthorized('Invalid token');
  }
  return { sub: claims.sub, sid: claims.sid, typ: 'access' };
}

/**
 * Verifies the Bearer access token and that its session is still live and the user active.
 * The session lookup makes logout / password change / admin disable take effect immediately.
 *
 * `authenticate` also refuses anyone who has not accepted the current terms. `authenticateBeforeTerms` skips that,
 * and is only for the account and privacy routes: signing out, accepting, and a person's rights over their own data.
 */
const authenticator = (needsTerms: boolean) => asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  let claims: AccessClaims;
  try {
    claims = verifyAccessToken(header.slice(7));
  } catch {
    throw unauthorized('Invalid or expired token');
  }
  const session = await prisma.session.findUnique({
    where: { id: claims.sid },
    select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true, deletedAt: true } } },
  });
  if (
    !session ||
    session.userId !== claims.sub ||
    session.revokedAt ||
    session.expiresAt < new Date() ||
    session.user.status !== 'ACTIVE' ||
    session.user.deletedAt
  ) {
    throw unauthorized('Session is no longer valid');
  }
  if (needsTerms && (await consentRequired(claims.sub))) throw consentNeeded();
  req.auth = { userId: claims.sub, sessionId: claims.sid };
  next();
});
export const authenticate = authenticator(true);
export const authenticateBeforeTerms = authenticator(false);

/** Platform Super Admin gate (UserType 1). Independent of any organization role. */
export const requirePlatformAdmin = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth) throw unauthorized();
  const admin = await prisma.platformAdmin.findUnique({ where: { userId: req.auth.userId } });
  if (!admin) throw forbidden('Platform administrator access required');
  req.platformAdmin = { id: admin.id, userId: admin.userId };
  next();
});

/** Resolves tenant context from :orgId, loading membership + permissions from the DB. */
export const orgContext = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth) throw unauthorized();
  const orgId = req.params.orgId;
  if (!orgId || !/^[a-z0-9]{10,40}$/i.test(orgId)) throw forbidden('Invalid organization');
  req.ctx = await loadOrgContext(req.auth.userId, orgId);
  next();
});

/** Coarse permission gate: caller holds `key` with some scope (any of `keys` if several). */
export const requirePermission =
  (...keys: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const ctx = req.ctx;
    if (!ctx) return next(forbidden());
    if (!keys.some((k) => ctx.permissions.has(k))) return next(forbidden());
    next();
  };

export function ctxOf(req: Request): OrgContext {
  if (!req.ctx) throw forbidden();
  return req.ctx;
}

export function authOf(req: Request) {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
