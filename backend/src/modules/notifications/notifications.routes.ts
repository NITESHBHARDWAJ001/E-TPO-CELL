import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler, cuidParam, paged, paginationQuery, toSkipTake } from '../../lib/http.js';
import { authenticate, authOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { env } from '../../config/env.js';
import { badRequest } from '../../lib/errors.js';
import { CATEGORIES, pushConfigured, pushToUsers } from '../../services/push.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get(
  '/',
  validate({ query: paginationQuery.extend({ unread: z.enum(['true', 'false']).optional() }) }),
  asyncHandler(async (req, res) => {
    const { userId } = authOf(req);
    const q = req.query as unknown as z.infer<typeof paginationQuery> & { unread?: string };
    const where = { userId, ...(q.unread === 'true' ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(q) }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    res.json({ ...paged(items, total, q), unread });
  }),
);

notificationsRouter.post(
  '/:id/read',
  validate({ params: z.object({ id: cuidParam }) }),
  asyncHandler(async (req, res) => {
    // Scoped by userId: a user can only mark their own notifications.
    await prisma.notification.updateMany({ where: { id: req.params.id, userId: authOf(req).userId, readAt: null }, data: { readAt: new Date() } });
    res.json({ ok: true });
  }),
);

notificationsRouter.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    await prisma.notification.updateMany({ where: { userId: authOf(req).userId, readAt: null }, data: { readAt: new Date() } });
    res.json({ ok: true });
  }),
);

// ── Browser push (Web Push) ──────────────────────────────────────────────────────────────────────────
// The server POSTs to the subscription endpoint, so only the real browser push services are accepted (no SSRF).
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const b64url = z.string().min(8).max(200).regex(/^[A-Za-z0-9_-]+={0,2}$/);
const subscribeBody = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: b64url, auth: b64url }),
});

notificationsRouter.get('/push/config', (_req, res) => {
  res.json({ enabled: pushConfigured(), publicKey: pushConfigured() ? env.VAPID_PUBLIC_KEY : null });
});

notificationsRouter.post('/push/subscribe', validate({ body: subscribeBody }), asyncHandler(async (req, res) => {
  if (!pushConfigured()) throw badRequest('Browser notifications are not enabled on this server');
  const { userId } = authOf(req);
  const { endpoint, keys } = req.body as z.infer<typeof subscribeBody>;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some((r) => r.test(url.hostname))) throw badRequest('Unsupported push service');
  const userAgent = req.get('user-agent')?.slice(0, 200);
  // A browser shared by two logins keeps one subscription: re-subscribing moves it to the current user.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent },
    update: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent, failures: 0 },
  });
  res.status(201).json({ ok: true });
}));

notificationsRouter.post('/push/unsubscribe', validate({ body: z.object({ endpoint: z.string().max(1000) }) }), asyncHandler(async (req, res) => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: req.body.endpoint, userId: authOf(req).userId } });
  res.json({ ok: true });
}));

notificationsRouter.get('/push/status', asyncHandler(async (req, res) => {
  const devices = await prisma.pushSubscription.count({ where: { userId: authOf(req).userId } });
  res.json({ enabled: pushConfigured(), devices });
}));

notificationsRouter.post('/push/test', asyncHandler(async (req, res) => {
  if (!pushConfigured()) throw badRequest('Browser notifications are not enabled on this server');
  const r = await pushToUsers([authOf(req).userId], { type: 'push.test', title: 'Browser notifications are on', body: 'You will get alerts like this even when this tab is closed.', link: '/app' });
  res.json(r);
}));

notificationsRouter.get('/preferences', asyncHandler(async (req, res) => {
  const rows = await prisma.notificationPreference.findMany({ where: { userId: authOf(req).userId } });
  const off = new Set(rows.filter((r) => !r.push).map((r) => r.category));
  const labels = [...new Set(Object.values(CATEGORIES))];
  res.json({ items: labels.map((label) => ({ label, push: !Object.entries(CATEGORIES).some(([k, l]) => l === label && off.has(k)) })) });
}));

notificationsRouter.put('/preferences', validate({ body: z.object({ label: z.string().max(80), push: z.boolean() }) }), asyncHandler(async (req, res) => {
  const { userId } = authOf(req);
  const { label, push } = req.body as { label: string; push: boolean };
  const keys = Object.entries(CATEGORIES).filter(([, l]) => l === label).map(([k]) => k);
  if (!keys.length) throw badRequest('Unknown notification category');
  await prisma.$transaction(keys.map((category) => prisma.notificationPreference.upsert({ where: { userId_category: { userId, category } }, create: { userId, category, push }, update: { push } })));
  res.json({ ok: true });
}));
