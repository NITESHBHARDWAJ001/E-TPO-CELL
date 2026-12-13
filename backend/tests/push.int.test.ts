import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as webpush from 'web-push';
import { prisma } from '../src/lib/prisma.js';
import { notify, PUSH_JOB } from '../src/services/notify.js';
import { pushToUsers } from '../src/services/push.js';
import { api, bearer, createUser, hasDb, login, resetDb } from './helpers.js';

vi.mock('web-push', () => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn(), generateVAPIDKeys: vi.fn() }));

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123';
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe.skipIf(!hasDb)('web push', () => {
  let token: string, userId: string, otherToken: string;
  const send = vi.mocked(webpush.sendNotification);

  beforeAll(async () => {
    await resetDb();
    const u = await createUser(); userId = u.id; token = await login(u.email);
    otherToken = await login((await createUser()).email);
  });
  beforeEach(async () => { send.mockReset(); send.mockResolvedValue({ statusCode: 201, body: '', headers: {} }); await prisma.pushSubscription.deleteMany(); await prisma.notificationPreference.deleteMany(); await prisma.backgroundJob.deleteMany(); });

  it('exposes only the public key', async () => {
    const r = await api().get('/api/notifications/push/config').set(bearer(token));
    expect(r.body.enabled).toBe(true);
    expect(r.body.publicKey).toMatch(/^B/);
    expect(JSON.stringify(r.body)).not.toContain(process.env.VAPID_PRIVATE_KEY!);
  });

  it('subscribes, is idempotent, and unsubscribes only your own', async () => {
    expect((await api().post('/api/notifications/push/subscribe').set(bearer(token)).send({ endpoint: ENDPOINT, keys })).status).toBe(201);
    expect((await api().post('/api/notifications/push/subscribe').set(bearer(token)).send({ endpoint: ENDPOINT, keys })).status).toBe(201);
    expect(await prisma.pushSubscription.count()).toBe(1);
    await api().post('/api/notifications/push/unsubscribe').set(bearer(otherToken)).send({ endpoint: ENDPOINT });
    expect(await prisma.pushSubscription.count()).toBe(1);
    await api().post('/api/notifications/push/unsubscribe').set(bearer(token)).send({ endpoint: ENDPOINT });
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it('refuses non-push endpoints (no server-side requests to arbitrary hosts)', async () => {
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://169.254.169.254/latest', 'https://evil.example.com/push', 'https://fcm.googleapis.com.evil.test/x']) {
      expect((await api().post('/api/notifications/push/subscribe').set(bearer(token)).send({ endpoint, keys })).status).toBe(400);
    }
    expect((await api().post('/api/notifications/push/subscribe').send({ endpoint: ENDPOINT, keys })).status).toBe(401);
  });

  it('notify() queues a push job and delivers a short payload to the right user', async () => {
    await prisma.pushSubscription.create({ data: { userId, endpoint: ENDPOINT, ...keys } });
    await notify({ userIds: [userId], type: 'drive.published', title: 'New drive: Acme', body: 'Apply by Friday', link: '/app/x' });
    const job = await prisma.backgroundJob.findFirstOrThrow({ where: { type: PUSH_JOB } });
    const p = job.payload as { userIds: string[]; type: string; title: string; body: string; link: string };
    expect(await pushToUsers(p.userIds, { type: p.type, title: p.title, body: p.body, link: p.link })).toMatchObject({ sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ endpoint: ENDPOINT });
    expect(JSON.parse(send.mock.calls[0]![1] as string)).toMatchObject({ title: 'New drive: Acme', link: '/app/x' });
  });

  it('respects a muted category, and the preference round-trips', async () => {
    await prisma.pushSubscription.create({ data: { userId, endpoint: ENDPOINT, ...keys } });
    await api().put('/api/notifications/preferences').set(bearer(token)).send({ label: 'Offers', push: false }).expect(200);
    const prefs = await api().get('/api/notifications/preferences').set(bearer(token));
    expect(prefs.body.items.find((i: { label: string }) => i.label === 'Offers').push).toBe(false);
    expect(prefs.body.items.find((i: { label: string }) => i.label === 'Placement drives and interviews').push).toBe(true);
    expect((await pushToUsers([userId], { type: 'offer.extended', title: 'Offer' })).sent).toBe(0);
    expect((await pushToUsers([userId], { type: 'drive.published', title: 'Drive' })).sent).toBe(1);
    expect((await api().put('/api/notifications/preferences').set(bearer(token)).send({ label: 'Nope', push: false })).status).toBe(400);
  });

  it('removes subscriptions the push service says are gone, and prunes after repeated failures', async () => {
    await prisma.pushSubscription.create({ data: { userId, endpoint: ENDPOINT, ...keys } });
    send.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    expect(await pushToUsers([userId], { type: 'drive.published', title: 'x' })).toMatchObject({ removed: 1 });
    expect(await prisma.pushSubscription.count()).toBe(0);
    await prisma.pushSubscription.create({ data: { userId, endpoint: ENDPOINT, ...keys } });
    send.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }));
    await pushToUsers([userId], { type: 'drive.published', title: 'x' });
    expect((await prisma.pushSubscription.findFirstOrThrow()).failures).toBe(1);
    for (let i = 0; i < 4; i++) await pushToUsers([userId], { type: 'drive.published', title: 'x' });
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it('moves a shared browser subscription to the latest login', async () => {
    await api().post('/api/notifications/push/subscribe').set(bearer(token)).send({ endpoint: ENDPOINT, keys });
    await api().post('/api/notifications/push/subscribe').set(bearer(otherToken)).send({ endpoint: ENDPOINT, keys });
    const sub = await prisma.pushSubscription.findFirstOrThrow();
    expect(sub.userId).not.toBe(userId);
  });
});
