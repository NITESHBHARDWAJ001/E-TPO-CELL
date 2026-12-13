import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { forbidden } from '../lib/errors.js';
import { safeEqual } from '../lib/crypto.js';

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

const limiter = (windowMs: number, limit: number, keyPrefix: string) =>
  rateLimit({
    windowMs,
    limit: env.isTest ? 10_000 : limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `${keyPrefix}:${req.ip}`,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' } }),
  });

// In-memory stores (no Redis in this version). Behind a load balancer, replace with a shared store.
export const globalLimiter = limiter(60_000, 300, 'global');
export const authLimiter = limiter(15 * 60_000, 30, 'auth');
export const publicFormLimiter = limiter(60 * 60_000, 10, 'public-form');
