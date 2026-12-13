import { beforeAll, describe, expect, it } from 'vitest';
import { api, createUser, hasDb, lastTokenFor, PASSWORD, resetDb, sentEmails } from './helpers.js';

const cookieValue = (cookies: string[] | string | undefined, name: string) => {
  const list = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
  const c = list.find((x) => x.startsWith(`${name}=`));
  return c?.split(';')[0]?.slice(name.length + 1);
};

describe.skipIf(!hasDb)('auth', () => {
  beforeAll(resetDb);

  it('registers, sends a verification email and verifies it', async () => {
    const res = await api().post('/api/auth/register').send({ fullName: 'Asha Rao', email: 'Asha@Example.test', password: PASSWORD, acceptTerms: true, isAdult: true });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('asha@example.test');
    expect(res.body.user.emailVerified).toBe(false);
    const token = lastTokenFor('asha@example.test', '/verify-email?token=');
    expect(token).toBeTruthy();
    expect((await api().post('/api/auth/verify-email').send({ token })).status).toBe(200);
    // Single use
    expect((await api().post('/api/auth/verify-email').send({ token })).status).toBe(400);
  });

  it('rejects duplicate registration and weak passwords', async () => {
    expect((await api().post('/api/auth/register').send({ fullName: 'Asha', email: 'asha@example.test', password: PASSWORD, acceptTerms: true, isAdult: true })).status).toBe(409);
    expect((await api().post('/api/auth/register').send({ fullName: 'Bob', email: 'bob@example.test', password: 'short', acceptTerms: true, isAdult: true })).status).toBe(400);
  });

  it('gives the same error for unknown email and wrong password', async () => {
    const a = await api().post('/api/auth/login').send({ email: 'nobody@example.test', password: PASSWORD });
    const b = await api().post('/api/auth/login').send({ email: 'asha@example.test', password: 'WrongPassword1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const login = await api().post('/api/auth/login').send({ email: 'asha@example.test', password: PASSWORD });
    const setCookie = login.headers['set-cookie'] as unknown as string[];
    const rt1 = cookieValue(setCookie, 'etpo_rt')!;
    const csrf = cookieValue(setCookie, 'etpo_csrf')!;
    expect(rt1).toBeTruthy();

    // CSRF header required
    const noCsrf = await api().post('/api/auth/refresh').set('Cookie', [`etpo_rt=${rt1}`, `etpo_csrf=${csrf}`]);
    expect(noCsrf.status).toBe(403);

    const r1 = await api().post('/api/auth/refresh').set('Cookie', [`etpo_rt=${rt1}`, `etpo_csrf=${csrf}`]).set('X-CSRF-Token', csrf);
    expect(r1.status).toBe(200);
    const cookies2 = r1.headers['set-cookie'] as unknown as string[];
    const rt2 = cookieValue(cookies2, 'etpo_rt')!;
    const csrf2 = cookieValue(cookies2, 'etpo_csrf')!;
    expect(rt2).not.toBe(rt1);

    // Replaying the old token = theft signal → whole family revoked
    const replay = await api().post('/api/auth/refresh').set('Cookie', [`etpo_rt=${rt1}`, `etpo_csrf=${csrf}`]).set('X-CSRF-Token', csrf);
    expect(replay.status).toBe(401);
    const afterReuse = await api().post('/api/auth/refresh').set('Cookie', [`etpo_rt=${rt2}`, `etpo_csrf=${csrf2}`]).set('X-CSRF-Token', csrf2);
    expect(afterReuse.status).toBe(401);

    // Access tokens tied to revoked sessions stop working immediately
    const me = await api().get('/api/auth/me').set('Authorization', `Bearer ${r1.body.accessToken}`);
    expect(me.status).toBe(401);
  });

  it('resets password via emailed token and signs out other sessions', async () => {
    const u = await createUser({ email: 'reset@example.test' });
    const access = (await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD })).body.accessToken;
    sentEmails.length = 0;
    await api().post('/api/auth/forgot-password').send({ email: u.email }).expect(200);
    // Unknown email: identical response, no email
    await api().post('/api/auth/forgot-password').send({ email: 'ghost@example.test' }).expect(200);
    expect(sentEmails.filter((m) => m.to === 'ghost@example.test')).toHaveLength(0);
    const token = lastTokenFor(u.email, '/reset-password?token=');
    await api().post('/api/auth/reset-password').send({ token, password: 'BrandNewPass99' }).expect(200);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${access}`)).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: u.email, password: 'BrandNewPass99' })).status).toBe(200);
  });

  it('has no public endpoint that creates platform admins', async () => {
    const res = await api().post('/api/platform/admins').send({ email: 'x@example.test' });
    expect([401, 404]).toContain(res.status);
  });
});
