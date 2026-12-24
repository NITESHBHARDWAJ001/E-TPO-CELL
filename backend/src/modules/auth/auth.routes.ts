import { Router, type Request, type Response } from 'express';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../lib/http.js';
import { randomToken } from '../../lib/crypto.js';
import { prisma } from '../../lib/prisma.js';
import { authenticateBeforeTerms, authOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { CSRF_COOKIE, REFRESH_COOKIE, authLimiter, requireCsrf } from '../../middleware/security.js';
import * as twoFactor from './two-factor.service.js';
import * as schemas from './auth.schemas.js';
import * as auth from './auth.service.js';

const REFRESH_PATH = '/api/auth';

function setSessionCookies(res: Response, tokens: auth.IssuedTokens) {
  const common = { secure: env.COOKIE_SECURE, sameSite: 'strict' as const, expires: tokens.refreshExpiresAt };
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...common, httpOnly: true, path: REFRESH_PATH });
  // Readable by JS so the SPA can echo it in X-CSRF-Token (double-submit).
  res.cookie(CSRF_COOKIE, randomToken(16), { ...common, httpOnly: false, path: '/' });
}

function clearSessionCookies(res: Response) {
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_PATH });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

export const authRouter = Router();

authRouter.post(
  '/register',
  authLimiter,
  validate({ body: schemas.registerBody }),
  asyncHandler(async (req, res) => {
    const { user, tokens } = await auth.register(req.body, req);
    setSessionCookies(res, tokens);
    res.status(201).json({ accessToken: tokens.accessToken, user: await auth.getMe(user.id) });
  }),
);

authRouter.post(
  '/login',
  authLimiter,
  validate({ body: schemas.loginBody }),
  asyncHandler(async (req, res) => {
    const { user, tokens } = await auth.login(req.body, req);
    setSessionCookies(res, tokens);
    res.json({ accessToken: tokens.accessToken, user: await auth.getMe(user.id) });
  }),
);

authRouter.post(
  '/refresh',
  requireCsrf,
  asyncHandler(async (req: Request, res) => {
    try {
      const { user, tokens } = await auth.refresh(req.cookies?.[REFRESH_COOKIE], req);
      setSessionCookies(res, tokens);
      res.json({ accessToken: tokens.accessToken, user: await auth.getMe(user.id) });
    } catch (err) {
      clearSessionCookies(res);
      throw err;
    }
  }),
);

authRouter.post(
  '/logout',
  requireCsrf,
  asyncHandler(async (req, res) => {
    await auth.logout(req.cookies?.[REFRESH_COOKIE]);
    clearSessionCookies(res);
    res.status(204).end();
  }),
);

authRouter.post(
  '/verify-email',
  authLimiter,
  validate({ body: schemas.tokenBody }),
  asyncHandler(async (req, res) => {
    await auth.verifyEmail(req.body.token);
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/forgot-password',
  authLimiter,
  validate({ body: schemas.forgotBody }),
  asyncHandler(async (req, res) => {
    await auth.forgotPassword(req.body.email, req);
    res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.' });
  }),
);

authRouter.post(
  '/reset-password',
  authLimiter,
  validate({ body: schemas.resetBody }),
  asyncHandler(async (req, res) => {
    await auth.resetPassword(req.body.token, req.body.password, req);
    res.json({ ok: true });
  }),
);

// ── Authenticated ──
authRouter.get(
  '/me',
  authenticateBeforeTerms,
  asyncHandler(async (req, res) => {
    res.json(await auth.getMe(authOf(req).userId));
  }),
);

authRouter.patch(
  '/me',
  authenticateBeforeTerms,
  validate({ body: schemas.updateMeBody }),
  asyncHandler(async (req, res) => {
    const { userId } = authOf(req);
    await prisma.user.update({ where: { id: userId }, data: req.body });
    res.json(await auth.getMe(userId));
  }),
);

authRouter.post(
  '/resend-verification',
  authenticateBeforeTerms,
  authLimiter,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: authOf(req).userId } });
    if (!user.emailVerifiedAt) await auth.sendVerificationEmail(user.id, user.email, user.fullName);
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/two-factor/setup',
  authenticateBeforeTerms,
  authLimiter,
  validate({ body: schemas.passwordOnlyBody }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await twoFactor.setup(authOf(req).userId, req.body.password));
  }),
);

authRouter.post(
  '/two-factor/enable',
  authenticateBeforeTerms,
  authLimiter,
  validate({ body: schemas.codeOnlyBody }),
  asyncHandler(async (req, res) => {
    const { userId, sessionId } = authOf(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json(await twoFactor.enable(userId, sessionId, req.body.code, req));
  }),
);

authRouter.post(
  '/two-factor/disable',
  authenticateBeforeTerms,
  authLimiter,
  validate({ body: schemas.passwordAndCodeBody }),
  asyncHandler(async (req, res) => {
    await twoFactor.disable(authOf(req).userId, req.body.password, req.body.code, req);
    res.status(204).end();
  }),
);

authRouter.post(
  '/change-password',
  authenticateBeforeTerms,
  authLimiter,
  validate({ body: schemas.changePasswordBody }),
  asyncHandler(async (req, res) => {
    const { userId, sessionId } = authOf(req);
    await auth.changePassword(userId, sessionId, req.body.currentPassword, req.body.newPassword, req);
    res.json({ ok: true });
  }),
);
