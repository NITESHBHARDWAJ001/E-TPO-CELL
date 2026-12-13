import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { decryptSecret, encryptSecret } from '../src/lib/secrets.js';
import { buildMime } from '../src/modules/integrations/google.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const realFetch = globalThis.fetch;
const calls: { url: string; body: string; auth?: string }[] = [];
let tokenMode: 'ok' | 'invalid_grant' | 'no_refresh' = 'ok';
let sendMode: 'ok' | 'fail' = 'ok';
let accessCounter = 0;

const jwt = (email: string) => `x.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url')}.y`;

function fakeGoogle(input: string | URL | Request, init?: RequestInit) {
  const url = String(input);
  const body = init?.body ? String(init.body instanceof URLSearchParams ? init.body.toString() : init.body) : '';
  const json = (o: object, status = 200) => Promise.resolve(new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } }));
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    calls.push({ url, body });
    const p = new URLSearchParams(body);
    if (p.get('grant_type') === 'refresh_token') return tokenMode === 'invalid_grant' ? json({ error: 'invalid_grant' }, 400) : json({ access_token: `access-${++accessCounter}`, expires_in: 3600 });
    return json({ access_token: 'access-0', refresh_token: tokenMode === 'no_refresh' ? undefined : 'refresh-secret-value', expires_in: 1, scope: 'https://www.googleapis.com/auth/gmail.send openid email', id_token: jwt('Sender@College.edu') });
  }
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) { calls.push({ url, body }); return json({}); }
  if (url.startsWith('https://gmail.googleapis.com/')) {
    calls.push({ url, body, auth: (init?.headers as Record<string, string>)?.authorization });
    return sendMode === 'fail' ? json({ error: { message: 'Daily user sending limit exceeded' } }, 429) : json({ id: `gmsg-${calls.length}` });
  }
  return realFetch(input as never, init);
}

describe('mail helpers', () => {
  it('encrypts secrets reversibly and rejects tampering', () => {
    const blob = encryptSecret('token-123');
    expect(blob).not.toContain('token-123');
    expect(decryptSecret(blob)).toBe('token-123');
    expect(() => decryptSecret(blob.slice(0, -2) + 'AA')).toThrow();
  });
  it('blocks header injection and encodes non-ASCII subjects', () => {
    const m = buildMime({ from: 'a@x.com', fromName: 'Ana\r\nBcc: evil@x.com', to: 'b@y.com', subject: 'Hello\r\nBcc: evil@x.com', text: 'hi' });
    expect(m.split('\r\n').filter((l) => /^Bcc:/i.test(l))).toEqual([]);
    expect(buildMime({ from: 'a@x.com', to: 'b@y.com', subject: 'Campus hiring é', text: 'hi' })).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});

describe.skipIf(!hasDb)('Gmail connection and outreach', () => {
  let org: { id: string }, other: { id: string };
  let admin: string, adminUserId: string, creator: string, stu: string, otherAdmin: string;
  let companyId: string, contactId: string, optedOutId: string, noEmailId: string, bouncedId: string;
  const base = () => `/api/orgs/${org.id}`;

  beforeAll(async () => {
    await resetDb();
    vi.spyOn(globalThis, 'fetch').mockImplementation(fakeGoogle as never);
    org = await createOrg('Mail College');
    other = await createOrg('Other Mail College');
    const a = await createUser(); adminUserId = a.id; await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const c = await createUser(); await addMember(org.id, c.id, [{ key: 'TPO_OFFICER' }]); creator = await login(c.email);
    const s = await createUser(); await addMember(org.id, s.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' }); stu = await login(s.email);
    const o = await createUser(); await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]); otherAdmin = await login(o.email);
    const co = await prisma.company.create({ data: { organizationId: org.id, name: 'Mailco', normalizedName: 'mailco' } });
    companyId = co.id;
    const mk = (data: object) => prisma.companyContact.create({ data: { companyId, name: 'Contact', ...data } as never }).then((x) => x.id);
    contactId = await mk({ name: 'Riya Rao', email: 'riya@mailco.test' });
    optedOutId = await mk({ email: 'no@mailco.test', optedOutAt: new Date() });
    noEmailId = await mk({});
    bouncedId = await mk({ email: 'bounce@mailco.test', verificationStatus: 'BOUNCED' });
  });
  afterAll(() => vi.restoreAllMocks());

  const connect = async (tok: string) => {
    const start = await api().post(`${base()}/integrations/google/start`).set(bearer(tok));
    expect(start.status).toBe(200);
    const u = new URL(start.body.url);
    expect(u.searchParams.get('scope')).toContain('gmail.send');
    expect(u.searchParams.get('scope')).not.toContain('readonly');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    return { state: u.searchParams.get('state')!, url: u };
  };

  it('is unavailable to students and other organisations', async () => {
    expect((await api().get(`${base()}/integrations/google`).set(bearer(stu))).status).toBe(403);
    expect((await api().get(`${base()}/integrations/google`).set(bearer(otherAdmin))).status).toBe(404);
  });

  it('connect flow: state is single-use, tokens are stored encrypted, the callback needs no bearer token', async () => {
    const st = await api().get(`${base()}/integrations/google`).set(bearer(admin));
    expect(st.body).toMatchObject({ configured: true, connected: false });
    const { state } = await connect(admin);
    const bad = await api().get('/api/integrations/google/callback').query({ code: 'c', state: 'forged' });
    expect(bad.status).toBe(302);
    expect(bad.headers.location).toMatch(/gmail=expired|gmail=cancelled/);
    const ok = await api().get('/api/integrations/google/callback').query({ code: 'auth-code', state });
    expect(ok.headers.location).toContain(`/app/org/${org.id}/companies?gmail=connected`);
    const replay = await api().get('/api/integrations/google/callback').query({ code: 'auth-code', state });
    expect(replay.headers.location).toMatch(/gmail=expired/);
    const conn = await prisma.mailConnection.findFirstOrThrow({ where: { userId: adminUserId } });
    expect(conn.email).toBe('sender@college.edu');
    expect(conn.refreshTokenEnc).not.toContain('refresh-secret-value');
    expect(decryptSecret(conn.refreshTokenEnc)).toBe('refresh-secret-value');
    const status = await api().get(`${base()}/integrations/google`).set(bearer(admin));
    expect(status.body).toMatchObject({ connected: true, email: 'sender@college.edu' });
    expect(JSON.stringify(status.body)).not.toContain('refresh');
    const tokenCall = calls.find((c) => c.url.includes('/token'))!;
    expect(tokenCall.body).toContain('code_verifier=');
  });

  it('a grant without a refresh token is refused', async () => {
    tokenMode = 'no_refresh';
    const { state } = await connect(creator);
    const r = await api().get('/api/integrations/google/callback').query({ code: 'x', state });
    tokenMode = 'ok';
    expect(r.headers.location).toMatch(/gmail=no_refresh_token/);
  });

  it('sends one email from the sender\'s own mailbox, refreshes the expired token, logs it and audits without the body', async () => {
    const before = calls.length;
    const r = await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'Campus hiring at Mail College', body: 'Hello Riya, we would love to host you for campus hiring this season.' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'SENT', to: 'riya@mailco.test', from: 'sender@college.edu' });
    const sendCall = calls.slice(before).find((c) => c.url.includes('/messages/send'))!;
    expect(sendCall.auth).toMatch(/^Bearer access-/); // access token had expired (expires_in 1), so it was refreshed
    const raw = Buffer.from(JSON.parse(sendCall.body).raw, 'base64url').toString('utf8');
    expect(raw).toMatch(/^From: .*<sender@college\.edu>/m);
    expect(raw).toMatch(/^To: Contact|^To: Riya Rao <riya@mailco\.test>/m);
    expect(Buffer.from(raw.split('\r\n\r\n')[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8')).toMatch(/reply and say so and we will stop/);
    const act = await prisma.companyActivity.findFirstOrThrow({ where: { companyId, kind: 'EMAIL' } });
    expect(act.summary).toMatch(/Riya Rao/);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'outreach.sent' } });
    expect(JSON.stringify(log.metadata)).toContain('riya@mailco.test');
    expect(JSON.stringify(log.metadata)).not.toContain('we would love to host you');
    const list = await api().get(`${base()}/companies/${companyId}/outreach`).set(bearer(admin));
    expect(list.body.items).toHaveLength(1);
  });

  it('safeguards: only stored contacts who can be emailed, and only approvers may send', async () => {
    const send = (cid: string, tok = admin) => api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(tok)).send({ contactId: cid, subject: 'Hello there', body: 'A perfectly fine message body.' });
    expect((await send(optedOutId)).status).toBe(409);
    expect((await send(noEmailId)).status).toBe(400);
    expect((await send(bouncedId)).status).toBe(409);
    expect((await send('cmxnotarealcontactid000000')).status).toBe(404);
    expect((await send(contactId, creator)).status).toBe(403); // can draft and connect, cannot send
    expect((await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'x', body: 'short' })).status).toBe(400);
    const other = await api().post(`/api/orgs/${org.id}/companies/${companyId}/outreach/send`).set(bearer(otherAdmin)).send({ contactId, subject: 'Hello there', body: 'A perfectly fine message body.' });
    expect(other.status).toBe(404);
    expect(await prisma.outreachMessage.count({ where: { status: 'SENT' } })).toBe(1); // nothing extra went out
  });

  it('daily cap stops further sends', async () => {
    const { env } = await import('../src/config/env.js');
    const orig = env.OUTREACH_DAILY_LIMIT_PER_USER;
    (env as { OUTREACH_DAILY_LIMIT_PER_USER: number }).OUTREACH_DAILY_LIMIT_PER_USER = 1;
    const r = await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'Hello again', body: 'A perfectly fine message body.' });
    (env as { OUTREACH_DAILY_LIMIT_PER_USER: number }).OUTREACH_DAILY_LIMIT_PER_USER = orig;
    expect(r.status).toBe(429);
    expect(r.body.error.message).toMatch(/limit/);
  });

  it('a Gmail failure is recorded as FAILED and reported, not claimed as sent', async () => {
    sendMode = 'fail';
    const r = await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'Hello once more', body: 'A perfectly fine message body.' });
    sendMode = 'ok';
    expect(r.status).toBe(502);
    expect(r.body.error.message).toMatch(/Daily user sending limit/);
    expect(await prisma.outreachMessage.count({ where: { status: 'FAILED' } })).toBe(1);
    expect(await prisma.companyActivity.count({ where: { companyId, kind: 'EMAIL' } })).toBe(1);
  });

  it('a revoked grant asks the user to reconnect', async () => {
    await prisma.mailConnection.updateMany({ data: { accessExpiresAt: new Date(0) } });
    tokenMode = 'invalid_grant';
    const r = await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'After revoke', body: 'A perfectly fine message body.' });
    tokenMode = 'ok';
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('MAIL_RECONNECT');
    expect((await api().get(`${base()}/integrations/google`).set(bearer(admin))).body.connected).toBe(false);
  });

  it('disconnect revokes at Google and deletes the stored tokens', async () => {
    const { state } = await connect(admin);
    await api().get('/api/integrations/google/callback').query({ code: 'again', state });
    const before = calls.length;
    expect((await api().delete(`${base()}/integrations/google`).set(bearer(admin))).status).toBe(204);
    expect(calls.slice(before).some((c) => c.url.includes('/revoke'))).toBe(true);
    expect(await prisma.mailConnection.count({ where: { userId: adminUserId } })).toBe(0);
    const r = await api().post(`${base()}/companies/${companyId}/outreach/send`).set(bearer(admin)).send({ contactId, subject: 'No mailbox', body: 'A perfectly fine message body.' });
    expect(r.body.error.code).toBe('MAIL_NOT_CONNECTED');
  });
});
