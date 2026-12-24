import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, PASSWORD, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('consent and data rights', () => {
  let admin: string, adminUserId: string, student: string, studentId: string, other: string;
  const reg = { fullName: 'Ravi Iyer', email: 'ravi@example.test', password: PASSWORD };

  beforeAll(async () => {
    await resetDb();
    const org = await createOrg('Privacy College');
    const a = await createUser(); adminUserId = a.id;
    await prisma.platformAdmin.create({ data: { userId: a.id, createdVia: 'test' } });
    admin = await login(a.email);
    const s = await createUser({ accepted: false }); studentId = s.id;
    const m = await addMember(org.id, s.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    const p = await prisma.studentProfile.create({ data: { organizationId: org.id, membershipId: m.id, userId: s.id } });
    await prisma.studentSkill.create({ data: { profileId: p.id, name: 'Python' } });
    student = await login(s.email);
    other = await login((await createUser({ accepted: false })).email);
  });

  it('will not create an account without accepting the terms and confirming adulthood', async () => {
    expect((await api().post('/api/auth/register').send(reg)).status).toBe(400);
    expect((await api().post('/api/auth/register').send({ ...reg, acceptTerms: true, isAdult: false })).status).toBe(400);
    expect(await prisma.user.count({ where: { email: reg.email } })).toBe(0);
    const ok = await api().post('/api/auth/register').send({ ...reg, acceptTerms: true, isAdult: true });
    expect(ok.status).toBe(201);
    expect(ok.body.user.consentRequired).toBe(false);
    const u = await prisma.user.findUniqueOrThrow({ where: { email: reg.email }, include: { consents: true } });
    expect(u.consents.map((c) => c.document).sort()).toEqual(['adult', 'privacy', 'terms']);
  });

  it('asks existing accounts to accept, and records it', async () => {
    expect((await api().get('/api/auth/me').set(bearer(student))).body.consentRequired).toBe(true);
    expect((await api().post('/api/privacy/consent').set(bearer(student)).send({ acceptTerms: true })).status).toBe(400);
    expect((await api().post('/api/privacy/consent').set(bearer(student)).send({ acceptTerms: true, isAdult: true })).status).toBe(201);
    expect((await api().get('/api/auth/me').set(bearer(student))).body.consentRequired).toBe(false);
  });

  it('exports only the signed-in person’s data, without secrets', async () => {
    const r = await api().get('/api/privacy/export').set(bearer(student));
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('my-data.json');
    expect(r.body.account.id).toBe(studentId);
    expect(r.body.profiles[0].skills[0].name).toBe('Python');
    expect(JSON.stringify(r.body)).not.toMatch(/passwordHash|tokenHash|argon2/);
    expect((await api().get('/api/privacy/export').set(bearer(other))).body.profiles).toEqual([]);
    expect((await api().get('/api/privacy/export')).status).toBe(401);
  });

  it('runs a request with a deadline; only platform admins handle it', async () => {
    const c = await api().post('/api/privacy/requests').set(bearer(student)).send({ type: 'GRIEVANCE', details: 'My marks are shown incorrectly.' });
    expect(c.status).toBe(201);
    const days = (new Date(c.body.dueAt).getTime() - new Date(c.body.createdAt).getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    expect(await prisma.notification.count({ where: { userId: adminUserId, type: 'privacy.request' } })).toBe(1);
    expect((await api().get('/api/platform/privacy-requests').set(bearer(student))).status).toBe(403);
    expect((await api().get('/api/privacy/requests').set(bearer(other))).body.items).toHaveLength(0);
    expect((await api().patch(`/api/platform/privacy-requests/${c.body.id}`).set(bearer(admin)).send({ status: 'RESOLVED', response: 'Corrected, please check.' })).status).toBe(200);
    expect((await api().patch(`/api/platform/privacy-requests/${c.body.id}`).set(bearer(admin)).send({ status: 'REJECTED', response: 'Changing my mind.' })).status).toBe(409);
    expect((await api().post(`/api/platform/privacy-requests/${c.body.id}/erase`).set(bearer(admin)).send({ confirm: 'ERASE' })).status).toBe(400);
  });

  it('erasure removes personal data, anonymises the account and ends the session', async () => {
    const c = await api().post('/api/privacy/requests').set(bearer(student)).send({ type: 'ERASURE', details: 'Please delete my account and data.' });
    const url = `/api/platform/privacy-requests/${c.body.id}/erase`;
    expect((await api().post(url).set(bearer(admin)).send({})).status).toBe(400);
    expect((await api().post(url).set(bearer(student)).send({ confirm: 'ERASE' })).status).toBe(403);
    expect((await api().post(url).set(bearer(admin)).send({ confirm: 'ERASE' })).status).toBe(200);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: studentId } });
    expect(u.fullName).toBe('Erased user');
    expect(u.email).toContain('@erased.invalid');
    expect(u.phone).toBeNull();
    expect(await prisma.studentProfile.count({ where: { userId: studentId } })).toBe(0);
    expect(await prisma.studentSkill.count()).toBe(0);
    expect((await api().get('/api/auth/me').set(bearer(student))).status).toBe(401);
    expect((await prisma.auditLog.count({ where: { action: 'privacy.user_erased' } }))).toBe(1);
  });

  it('publishes the operator identity without inventing one', async () => {
    const r = await api().get('/api/public/legal');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ entityName: null, grievanceEmail: null });
  });
});
