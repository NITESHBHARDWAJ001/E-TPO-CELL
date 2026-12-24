import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { forbidden } from '../lib/errors.js';
import { safeEqual } from '../lib/crypto.js';
import { verifyAccessToken } from './auth.js';

export const CSRF_COOKIE = 'etpo_csrf';
export const REFRESH_COOKIE = 'etpo_rt';

/**
 * Double-submit CSRF check for cookie-authenticated endpoints (refresh / logout).
 * Requires X-CSRF-Token header equal to the etpo_csrf cookie and an allowed Origin.
 */
export function requireCsrf(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && !env.corsOrigins.includes(origin)) return next(forbidden('Origin not allowed'));
  const header = req.headers['x-csrf-token'];
  const cookie = req.cookies?.[CSRF_COOKIE];
  if (typeof header !== 'string' || typeof cookie !== 'string' || !header || !safeEqual(header, cookie)) {
    return next(forbidden('CSRF validation failed'));
  }
  next();
}

/**
 * Who a request is counted against. A signed-in person is counted on their own, so a whole campus
 * behind one Wi-Fi address does not share a single allowance. The token is verified, so a forged one
 * falls back to the address.
 */
export function rateKey(req: Request): string {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      return `u:${verifyAccessToken(header.slice(7)).sub}`;
    } catch {
      /* not a valid token: count the address */
    }
  }
  return `ip:${req.ip}`;
}

const limiter = (windowMs: number, limit: number, keyPrefix: string, key: (req: Request) => string = (req) => `ip:${req.ip}`) =>
  rateLimit({
    windowMs,
    limit: env.isTest ? 10_000 : limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `${keyPrefix}:${key(req)}`,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' } }),
  });

// In-memory stores (no Redis in this version). Behind a load balancer, replace with a shared store.
export const globalLimiter = limiter(60_000, 300, 'global', rateKey);
/** A backstop per address, high enough for a campus, low enough to stop one machine flooding the server. */
export const networkLimiter = limiter(60_000, 6000, 'network');
/** Sign-in and similar. Per address, so it must allow a lab or hostel full of students logging in together; accounts lock separately after repeated wrong passwords. */
export const authLimiter = limiter(15 * 60_000, 600, 'auth');
/** Checking shared offer links. */
export const lookupLimiter = limiter(15 * 60_000, 60, 'lookup');
/** Browser crash reports. */
export const reportLimiter = limiter(60 * 60_000, 60, 'client-error');
export const publicFormLimiter = limiter(60 * 60_000, 10, 'public-form');
