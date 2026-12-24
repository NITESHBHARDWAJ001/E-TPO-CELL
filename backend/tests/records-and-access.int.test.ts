/** Marks from the college, the student's plan, at-risk list, experiences, offer links, two-step sign-in, errors, alumni checks. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { writeXlsx } from '../src/lib/xlsx.js';
import { currentStep, totpAt } from '../src/lib/totp.js';
import { exportData } from '../src/modules/privacy/privacy.service.js';
import { recordError } from '../src/services/errors-log.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, PASSWORD, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('student records, preparation and account safety', () => {
  let org: string, admin: string, hod: string, rival: string, superAdmin: string, alum: string, cse: string, me: string, company: string;
  type S = { token: string; id: string; userId: string; email: string };
  const s: Record<string, S> = {};
  const url = (p: string) => `/api/orgs/${org}${p}`;
  const get = (p: string, t = admin) => api().get(url(p)).set(bearer(t));
  const post = (p: string, body: object = {}, t = admin) => api().post(url(p)).set(bearer(t)).send(body);
  const put = (p: string, body: object, t = admin) => api().put(url(p)).set(bearer(t)).send(body);

  beforeAll(async () => {
    await resetDb();
    org = (await createOrg('Records College')).id;
    const other = (await createOrg('Other Records College')).id;
    cse = (await prisma.department.create({ data: { organizationId: org, code: 'CSE', name: 'CS' } })).id;
    me = (await prisma.department.create({ data: { organizationId: org, code: 'ME', name: 'Mech' } })).id;
    company = (await prisma.company.create({ data: { organizationId: org, name: 'Acme', normalizedName: 'acme' } })).id;
    const staff = async (o: string, role: { key: string; scopeType?: 'DEPARTMENT'; departmentIds?: string[] }) => { const u = await createUser(); await addMember(o, u.id, [role]); return login(u.email); };
    admin = await staff(org, { key: 'ORGANIZATION_ADMIN' });
    hod = await staff(org, { key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [me] });
    rival = await staff(other, { key: 'ORGANIZATION_ADMIN' });
    superAdmin = await login((await createUser({ platformAdmin: true })).email);
    for (const [n, dept] of [['Asha', cse], ['Bala', cse], ['Mani', me]] as const) {
      const u = await createUser({ fullName: n });
      const m = await addMember(org, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: dept });
      await prisma.organizationMembership.update({ where: { id: m.id }, data: { studentId: `21${n.toUpperCase()}` } });
      await prisma.studentProfile.create({ data: { organizationId: org, membershipId: m.id, userId: u.id, cgpa: 9.9 } });
      s[n] = { token: await login(u.email), id: m.id, userId: u.id, email: u.email };
    }
    const a = await createUser({ fullName: 'Old Student' });
    const am = await addMember(org, a.id, [{ key: 'ALUMNI', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    await prisma.alumniProfile.create({ data: { organizationId: org, membershipId: am.id, userId: a.id, graduationYear: 2020, currentCompany: 'Acme' } });
    alum = await login(a.email);
  });

  it('marks import: preview first, bad rows named, saved marks lock the student’s own edits', async () => {
    const xlsx = writeXlsx([{ name: 'Marks', columns: ['Roll No', 'CGPA', 'Active Backlogs', 'Total Backlogs'], rows: [['21asha', 7.2, 1, 2], ['21BALA', 11, 0, 0], ['NOBODY', 8, 0, 0], ['21MANI', 6.5, 3, 1]] }]);
    const conv = await api().post(url('/students/sheet-to-csv')).set(bearer(admin)).set('Content-Type', 'application/octet-stream').send(xlsx);
    expect(conv.status, JSON.stringify(conv.body)).toBe(200);
    const csv = conv.body.csv as string;
    const dry = await post('/students/marks-import', { csv, dryRun: true });
    expect(dry.body).toMatchObject({ totalRows: 4, errors: 3, changed: 1 });
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { membershipId: s.Asha!.id } })).cgpa).toBe(9.9);
    expect((await post('/students/marks-import', { csv, dryRun: false }, s.Asha!.token)).status).toBe(403);
    expect((await post('/students/marks-import', { csv, dryRun: false })).status).toBe(200);
    const p = await prisma.studentProfile.findUniqueOrThrow({ where: { membershipId: s.Asha!.id } });
    expect(p).toMatchObject({ cgpa: 7.2, officialActiveBacklogs: 1 });
    const edit = (body: object, t = s.Asha!.token, who = 'me') => api().patch(url(`/students/${who}/academics`)).set(bearer(t)).send(body);
    expect((await edit({ cgpa: 9.5 })).status).toBe(409);
    expect((await edit({ tenthPercent: 88 })).status).toBe(200); // the college left it blank
    expect((await post('/students/me/sections/backlogs', { subjectName: 'Maths', semester: 1 }, s.Asha!.token)).status).toBe(409);
    expect((await put(`/students/${s.Asha!.id}/marks-lock`, { locked: false }, s.Asha!.token)).status).toBe(403);
    expect((await put(`/students/${s.Asha!.id}/marks-lock`, { locked: false })).status).toBe(204);
    expect((await edit({ cgpa: 7.3 })).status).toBe(200);
  });

  it('a broken Excel file is refused politely', async () => {
    const r = await api().post(url('/students/sheet-to-csv')).set(bearer(admin)).set('Content-Type', 'application/octet-stream').send(Buffer.from('not a zip'));
    expect(r.status).toBe(400);
  });

  it('planner: says which single change opens which drives', async () => {
    await prisma.studentProfile.update({ where: { membershipId: s.Asha!.id }, data: { cgpa: 7 } });
    const mk = (title: string, rules: object[], skills: string[] = []) => prisma.placementDrive.create({ data: { organizationId: org, companyId: company, title, description: 'x', status: 'PUBLISHED', publishedAt: new Date(), eligibilityRules: rules as never, requiredSkills: skills, stages: { create: [{ name: 'Test', position: 0 }] } } });
    await mk('Open', []); await mk('Needs 7.5', [{ type: 'MIN_CGPA', value: 7.5 }], ['Python']); await mk('Needs 8', [{ type: 'MIN_CGPA', value: 8 }], ['Python']);
    await mk('Mech only', [{ type: 'DEPARTMENTS', departmentIds: [me] }]);
    const r = await get('/my-plan', s.Asha!.token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ drives: 4, forMe: 3, eligible: 1, applyNowCount: 1 });
    expect(r.body.steps.map((x: { title: string; opens: number }) => [x.title, x.opens])).toEqual([['Bring your CGPA to 8', 2], ['Bring your CGPA to 7.5', 1]]);
    expect(r.body.skills[0]).toMatchObject({ name: 'Python', drives: 2 });
    expect((await get('/my-plan')).status).toBe(403);
  });

  it('at-risk list: reasons shown, limited to the caller’s students, notes stay in scope', async () => {
    const all = await get('/placements/at-risk');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.body.items[0].signals).toContain('NEVER_APPLIED');
    const mech = await get('/placements/at-risk', hod);
    expect(mech.body.items.map((x: { fullName: string }) => x.fullName)).toEqual(['Mani']);
    expect((await get('/placements/at-risk', s.Asha!.token)).status).toBe(403);
    expect((await post('/placements/at-risk/note', { membershipIds: [s.Asha!.id], message: 'Come and see us on Monday.' })).body.sent).toBe(1);
    expect([403, 404]).toContain((await post('/placements/at-risk/note', { membershipIds: [s.Asha!.id], message: 'Come and see us on Monday.' }, hod)).status);
  });

  it('experiences: hidden until checked, edits go back for checking, anonymous stays anonymous to students', async () => {
    const body = { companyId: company, role: 'SDE', year: 2026, rounds: [{ name: 'Technical', questions: ['Reverse a linked list'] }], outcome: 'SELECTED', difficulty: 3, anonymous: true };
    const e = await post('/experiences', body, s.Asha!.token);
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect((await get('/experiences', s.Bala!.token)).body.total).toBe(0);
    expect((await post(`/experiences/${e.body.id}/review`, { decision: 'PUBLISH' }, s.Asha!.token)).status).toBe(403);
    expect((await post(`/experiences/${e.body.id}/review`, { decision: 'PUBLISH' })).status).toBe(204);
    const seen = await get('/experiences', s.Bala!.token);
    expect(seen.body.items[0].author).toBeNull();
    expect(JSON.stringify(seen.body)).not.toContain(s.Asha!.id);
    expect((await get('/experiences')).body.items[0].author.name).toBe('Asha');
    expect((await get(`/experiences/companies/${company}`, s.Bala!.token)).body.questions[0].question).toBe('Reverse a linked list');
    expect((await get(`/experiences/companies/${company}`, alum)).status).toBe(200);
    expect((await put(`/experiences/${e.body.id}`, body, s.Bala!.token)).status).toBe(404);
    expect((await put(`/experiences/${e.body.id}`, { ...body, role: 'SDE 2' }, s.Asha!.token)).status).toBe(200);
    expect((await get('/experiences', s.Bala!.token)).body.total).toBe(0);
    expect((await get('/experiences', rival)).status).toBe(404);
  });

  it('offer link: only while the student shares it, and shows no pay or contact details', async () => {
    const o = await prisma.offer.create({ data: { organizationId: org, membershipId: s.Asha!.id, companyId: company, title: 'SDE', ctcLpa: 17, status: 'ACCEPTED' } });
    expect((await post(`/my-offers/${o.id}/share`, { on: true }, s.Bala!.token)).status).toBe(404);
    const code = (await post(`/my-offers/${o.id}/share`, { on: true }, s.Asha!.token)).body.verifyCode as string;
    const r = await api().get(`/api/public/offers/verify/${code}`);
    expect(r.body).toMatchObject({ student: 'Asha', company: 'Acme', live: true });
    expect(JSON.stringify(r.body)).not.toMatch(/ctc|stipend|salary|email|phone|@example/i);
    await prisma.offer.update({ where: { id: o.id }, data: { status: 'REVOKED' } });
    expect((await api().get(`/api/public/offers/verify/${code}`)).body.live).toBe(false);
    await post(`/my-offers/${o.id}/share`, { on: false }, s.Asha!.token);
    expect((await api().get(`/api/public/offers/verify/${code}`)).status).toBe(404);
  });

  it('two-step sign-in: needs the code, each code works once, recovery codes too', async () => {
    const auth = (p: string, body: object, t?: string) => { const r = api().post(`/api/auth${p}`); return (t ? r.set(bearer(t)) : r).send(body); };
    const { email, token } = s.Bala!;
    expect((await auth('/two-factor/setup', { password: 'wrong-password-1' }, token)).status).toBe(400);
    const { secret } = (await auth('/two-factor/setup', { password: PASSWORD }, token)).body as { secret: string };
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).totpSecretEnc).not.toContain(secret);
    expect((await auth('/login', { email, password: PASSWORD })).status).toBe(200); // not on until a code proves the app works
    const step = currentStep();
    const on = await auth('/two-factor/enable', { code: totpAt(secret, step) }, token);
    expect(on.body.recoveryCodes).toHaveLength(10);
    const ask = await auth('/login', { email, password: PASSWORD });
    expect([ask.status, ask.body.error.code]).toEqual([401, 'TWO_FACTOR_REQUIRED']);
    expect((await auth('/login', { email, password: 'wrong-password-1' })).body.error.code).not.toBe('TWO_FACTOR_REQUIRED');
    expect((await auth('/login', { email, password: PASSWORD, code: totpAt(secret, step) })).status).toBe(401); // used to switch it on
    const nextCode = totpAt(secret, step + 1);
    const both = await Promise.all([1, 2].map(() => auth('/login', { email, password: PASSWORD, code: nextCode })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    const rc = on.body.recoveryCodes[0] as string;
    expect((await auth('/login', { email, password: PASSWORD, code: rc })).status).toBe(200);
    expect((await auth('/login', { email, password: PASSWORD, code: rc })).status).toBe(401);
    const me2 = await api().get('/api/auth/me').set(bearer(token));
    expect(me2.body.twoFactor).toEqual({ on: true, recoveryCodesLeft: 9 });
    expect(JSON.stringify(me2.body)).not.toContain(secret);
    // guessing codes locks the account like guessing passwords
    for (let i = 0; i < 8; i++) await auth('/login', { email, password: PASSWORD, code: '000000' });
    expect((await auth('/login', { email, password: PASSWORD, code: on.body.recoveryCodes[1] })).body.error.message).toMatch(/Too many/);
    // lost phone: a platform admin can clear it, others cannot
    expect((await api().post(`/api/platform/users/${s.Bala!.userId}/two-factor/reset`).set(bearer(admin)).send({ note: 'Lost phone' })).status).toBe(403);
    expect((await api().post(`/api/platform/users/${s.Bala!.userId}/two-factor/reset`).set(bearer(superAdmin)).send({ note: 'Lost phone' })).status).toBe(200);
    await prisma.user.update({ where: { email }, data: { lockedUntil: null } });
    s.Bala!.token = await login(email);
  });

  it('errors are grouped, cleaned of personal data, and only a platform admin sees them', async () => {
    await recordError({ source: 'API', message: 'Bad row for asha@example.test', route: '/x?token=abc' });
    await recordError({ source: 'API', message: 'Bad row for bala@example.test', route: '/x' });
    expect((await api().post('/api/public/client-errors').send({ message: 'x is undefined', route: '/app' })).status).toBe(204);
    const r = await api().get('/api/platform/errors').set(bearer(superAdmin));
    expect(r.body.total).toBe(2);
    expect(r.body.items.find((e: { source: string }) => e.source === 'API')).toMatchObject({ count: 2, message: 'Bad row for [email]' });
    expect((await api().get('/api/platform/errors').set(bearer(admin))).status).toBe(403);
    expect((await api().post(`/api/platform/errors/${r.body.items[0].id}/resolve`).set(bearer(superAdmin))).status).toBe(200);
  });

  it('alumni details: confirm in one tap; the office sees how fresh the list is and asks once', async () => {
    expect((await get('/alumni/details-health')).body).toMatchObject({ total: 1, confirmed: 0 });
    expect((await post('/alumni/ask-to-confirm')).body).toEqual({ sent: 1, recentlyAsked: 0 });
    expect((await post('/alumni/ask-to-confirm')).body).toEqual({ sent: 0, recentlyAsked: 1 });
    expect((await post('/alumni/me/confirm', {}, alum)).status).toBe(204);
    expect((await get('/alumni/details-health')).body).toMatchObject({ confirmed: 1 });
    for (const t of [alum, s.Asha!.token]) expect((await get('/alumni/details-health', t)).status).toBe(403);
  });

  it('a person’s data download includes the new records and no secrets', async () => {
    const d = await exportData(s.Asha!.userId);
    expect(d.interviewExperiences).toHaveLength(1);
    expect(JSON.stringify(d)).not.toMatch(/totpSecret|passwordHash|recoveryCodes/);
  });
});
