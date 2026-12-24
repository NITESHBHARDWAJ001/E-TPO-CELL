/** The college's rules between drives: one job per student, corrections, clashes, seasons and the drive-day queue. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { expireOffers } from '../src/modules/placements/offer-rules.js';
import { readXlsx } from '../src/lib/xlsx.js';
import { readZip } from '../src/lib/zip.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const binary = (res: unknown, cb: (e: Error | null, b: Buffer) => void) => { const r = res as NodeJS.ReadableStream; const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); };

describe.skipIf(!hasDb)('placement flow rules', () => {
  let org: string, admin: string, hod: string, rival: string, batch: string, cse: string;
  const C: Record<string, string> = {};
  type S = { token: string; id: string; userId: string };
  const s: Record<string, S> = {};
  const url = (p: string) => `/api/orgs/${org}${p}`;
  const get = (p: string, t = admin) => api().get(url(p)).set(bearer(t));
  const post = (p: string, body: object = {}, t = admin) => api().post(url(p)).set(bearer(t)).send(body);
  const put = (p: string, body: object, t = admin) => api().put(url(p)).set(bearer(t)).send(body);

  const student = async (name: string, dept = cse) => {
    const u = await createUser({ fullName: name });
    const m = await addMember(org, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: dept });
    await prisma.organizationMembership.update({ where: { id: m.id }, data: { batchId: batch, studentId: `R-${name}` } });
    await prisma.studentProfile.create({ data: { organizationId: org, membershipId: m.id, userId: u.id, cgpa: 8, completeness: 80 } });
    return (s[name] = { token: await login(u.email), id: m.id, userId: u.id });
  };
  /** A published drive with these students in it. */
  const drive = async (company: string, title: string, ctc: number, who: string[], extra: object = {}, stages = ['Test', 'Interview']) => {
    const d = await post('/drives', { companyId: C[company], title, description: 'A role in the platform team.', ctcMinLpa: ctc, ctcMaxLpa: ctc, resumeRequired: false, stages: stages.map((name) => ({ name })), ...extra });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect((await post(`/drives/${d.body.id}/status`, { status: 'PUBLISHED' })).status).toBeLessThan(300);
    for (const w of who) { const r = await post(`/opportunities/${d.body.id}/apply`, {}, s[w]!.token); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); }
    const st = await prisma.recruitmentStage.findMany({ where: { driveId: d.body.id }, orderBy: { position: 'asc' } });
    return { id: d.body.id as string, stages: st.map((x) => x.id) };
  };
  const appOf = (driveId: string, w: string) => prisma.driveApplication.findUniqueOrThrow({ where: { driveId_membershipId: { driveId, membershipId: s[w]!.id } } });
  const results = async (d: { id: string; stages: string[] }, stage: number, r: Record<string, string>) => {
    const list = await Promise.all(Object.entries(r).map(async ([w, outcome]) => ({ applicationId: (await appOf(d.id, w)).id, outcome })));
    expect((await post(`/drives/${d.id}/stages/${d.stages[stage]}/results`, { results: list })).status).toBeLessThan(300);
    const p = await post(`/drives/${d.id}/stages/${d.stages[stage]}/publish`);
    expect(p.status, JSON.stringify(p.body)).toBeLessThan(300);
  };
  const offer = async (w: string, company: string, ctcLpa: number, extra: object = {}) => {
    const r = await post('/offers', { membershipId: s[w]!.id, companyId: C[company], title: `${company} engineer`, ctcLpa, isOffCampus: true, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const respond = (w: string, id: string, decision = 'ACCEPT') => post(`/my-offers/${id}/respond`, { decision }, s[w]!.token);

  beforeAll(async () => {
    await resetDb();
    org = (await createOrg('Flow College')).id;
    const other = (await createOrg('Rival College')).id;
    cse = (await prisma.department.create({ data: { organizationId: org, code: 'CSE', name: 'Computer Science' } })).id;
    const me = (await prisma.department.create({ data: { organizationId: org, code: 'ME', name: 'Mechanical' } })).id;
    batch = (await prisma.batch.create({ data: { organizationId: org, name: 'B27', programme: 'B.Tech', startYear: 2023, graduationYear: 2027 } })).id;
    const person = async (o: string, role: object) => { const u = await createUser(); await addMember(o, u.id, [role as { key: string }]); return login(u.email); };
    admin = await person(org, { key: 'ORGANIZATION_ADMIN' });
    hod = await person(org, { key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [me] });
    rival = await person(other, { key: 'ORGANIZATION_ADMIN' });
    for (const n of ['Alpha', 'Beta', 'Gamma']) C[n] = (await prisma.company.create({ data: { organizationId: org, name: n, normalizedName: n.toLowerCase() } })).id;
    for (const n of ['Asha', 'Bala', 'Chitra', 'Dev', 'Esha']) await student(n);
  });

  it('seasons: the first becomes current, and another college cannot touch it', async () => {
    const r = await post('/placements/seasons', { name: '2026-27', graduationYears: [2027] });
    expect(r.status).toBe(201);
    const l = await get('/placements/seasons');
    expect(l.body.items[0]).toMatchObject({ name: '2026-27', isCurrent: true });
    expect((await put(`/placements/seasons/${r.body.id}`, { name: 'Taken over', graduationYears: [2027] }, rival)).status).toBe(404);
    expect((await post('/placements/seasons', { name: 'Mine', graduationYears: [2027] }, s.Asha!.token)).status).toBe(403);
  });

  it('one job per student: accepting closes the rest, revoking opens it again', async () => {
    expect((await put('/placements/policy', { rules: [], acceptRule: 'ONE_JOB' })).status).toBeLessThan(300);
    const d = await drive('Alpha', 'Open drive', 9, ['Asha', 'Bala']);
    const first = await offer('Asha', 'Beta', 6);
    const second = await offer('Asha', 'Gamma', 7);
    const mine = await get('/my-offers', s.Asha!.token);
    expect(JSON.stringify(mine.body)).toContain('ifAccepted');

    const yes = await respond('Asha', first);
    expect(yes.status).toBe(200);
    expect(yes.body.closed).toEqual({ offers: 1, applications: 1 });
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: second } })).status).toBe('DECLINED');
    expect(await appOf(d.id, 'Asha')).toMatchObject({ status: 'WITHDRAWN', closedReason: 'OFFER_ACCEPTED' });
    expect((await appOf(d.id, 'Bala')).status).toBe('APPLIED');

    // and no new drive while it stands
    const later = await drive('Gamma', 'Later drive', 30, []);
    expect((await post(`/opportunities/${later.id}/apply`, {}, s.Asha!.token)).status).toBeGreaterThanOrEqual(400);

    const back = await api().patch(url(`/offers/${first}`)).set(bearer(admin)).send({ status: 'REVOKED' });
    expect(back.status).toBe(200);
    expect(back.body.restored).toBe(1);
    expect((await appOf(d.id, 'Asha')).status).toBe('APPLIED');
    expect((await post(`/opportunities/${later.id}/apply`, {}, s.Asha!.token)).status).toBeLessThan(300);
  });

  it('two offers accepted at the same moment: only one goes through', async () => {
    const a = await offer('Esha', 'Alpha', 6), b = await offer('Esha', 'Beta', 6);
    const r = await Promise.all([respond('Esha', a), respond('Esha', b)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await prisma.offer.count({ where: { membershipId: s.Esha!.id, status: 'ACCEPTED' } })).toBe(1);
  });

  it('an upgrade rule keeps clearly better drives open', async () => {
    expect((await put('/placements/policy', { rules: [], acceptRule: 'ONE_JOB_UPGRADE' })).status).toBe(400);
    expect((await put('/placements/policy', { rules: [], acceptRule: 'ONE_JOB_UPGRADE', upgradeMinPercent: 50 })).status).toBeLessThan(300);
    const small = await drive('Alpha', 'Small step', 7, ['Dev']);
    const big = await drive('Beta', 'Big step', 20, ['Dev']);
    expect((await respond('Dev', await offer('Dev', 'Gamma', 6))).body.closed.applications).toBe(1);
    expect((await appOf(small.id, 'Dev')).status).toBe('WITHDRAWN');
    expect((await appOf(big.id, 'Dev')).status).toBe('APPLIED');
    await put('/placements/policy', { rules: [], acceptRule: 'NONE' });
  });

  it('an unanswered offer lapses once and can be reopened', async () => {
    const id = await offer('Chitra', 'Alpha', 5, { replyBy: new Date(Date.now() + 86_400_000).toISOString() });
    await expireOffers();
    expect((await prisma.offer.findUniqueOrThrow({ where: { id } })).status).toBe('EXTENDED');
    await prisma.offer.update({ where: { id }, data: { replyBy: new Date(Date.now() - 1000) } });
    expect((await respond('Chitra', id)).status).toBe(409);
    await Promise.all([expireOffers(), expireOffers()]);
    expect((await prisma.offer.findUniqueOrThrow({ where: { id } })).status).toBe('EXPIRED');
    expect(await prisma.notification.count({ where: { userId: s.Chitra!.userId, type: 'offer.expired' } })).toBe(1);
  });

  it('a published result can be corrected both ways, with a reason, until later results exist', async () => {
    const d = await drive('Beta', 'Correctable', 8, ['Bala', 'Chitra']);
    await results(d, 0, { Bala: 'PASSED', Chitra: 'FAILED' });
    const fix = async (w: string, outcome: string, stage = 0, reason = 'Marks were swapped', t = admin) => post(`/drives/${d.id}/stages/${d.stages[stage]}/correct`, { applicationId: (await appOf(d.id, w)).id, outcome, reason }, t);
    expect((await fix('Chitra', 'PASSED', 0, 'x')).status).toBe(400);
    expect((await fix('Chitra', 'PASSED', 0, 'Marks were swapped', s.Bala!.token)).status).toBe(403);
    expect((await fix('Chitra', 'PASSED')).status).toBe(200);
    expect(await appOf(d.id, 'Chitra')).toMatchObject({ status: 'IN_PROCESS', currentStageId: d.stages[1] });
    expect((await fix('Bala', 'FAILED')).status).toBe(200);
    expect(await appOf(d.id, 'Bala')).toMatchObject({ status: 'REJECTED', currentStageId: d.stages[0] });
    await results(d, 1, { Chitra: 'PASSED' });
    expect((await fix('Chitra', 'FAILED')).status).toBe(409); // the final round has a result now
    expect(await prisma.auditLog.count({ where: { action: 'drive.result_corrected' } })).toBe(2);
  });

  it('staff can take a student out and put them back', async () => {
    const d = await drive('Gamma', 'Reinstate', 8, ['Bala']);
    const id = (await appOf(d.id, 'Bala')).id;
    expect((await post(`/opportunities/${d.id}/withdraw`, {}, s.Bala!.token)).status).toBeLessThan(300);
    expect((await post(`/drives/${d.id}/applications/${id}/reinstate`, { reason: 'Withdrew by mistake' }, s.Bala!.token)).status).toBe(403);
    expect((await post(`/drives/${d.id}/applications/${id}/reinstate`, { reason: 'Withdrew by mistake' })).status).toBe(204);
    expect((await appOf(d.id, 'Bala')).status).toBe('APPLIED');
    expect((await post(`/drives/${d.id}/applications/remove`, { applicationIds: [id], reason: 'Missed the briefing' })).body.removed).toBe(1);
    expect(await appOf(d.id, 'Bala')).toMatchObject({ status: 'WITHDRAWN', closedReason: 'STAFF' });
  });

  it('a barred student cannot apply, and the recheck finds those already inside', async () => {
    const d = await drive('Alpha', 'Recheck', 8, ['Bala']);
    expect((await get(`/drives/${d.id}/recheck`)).body).toMatchObject({ checked: 1, items: [] });
    expect((await put(`/students/${s.Bala!.id}/placement-block`, { blocked: true, reason: 'No-show at two drives' }, hod)).status).toBe(403);
    expect((await put(`/students/${s.Bala!.id}/placement-block`, { blocked: true, reason: 'No-show at two drives' })).status).toBe(204);
    const r = await get(`/drives/${d.id}/recheck`);
    expect(r.body.items).toHaveLength(1);
    const next = await drive('Beta', 'Blocked', 8, []);
    expect((await post(`/opportunities/${next.id}/apply`, {}, s.Bala!.token)).status).toBeGreaterThanOrEqual(400);
    expect((await put(`/students/${s.Bala!.id}/placement-block`, { blocked: false })).status).toBe(204);
    expect((await post(`/opportunities/${next.id}/apply`, {}, s.Bala!.token)).status).toBeLessThan(300);
  });

  it('interviews: no double booking of a student or a panel; a group round is fine', async () => {
    const a = await drive('Alpha', 'Clash A', 8, ['Bala', 'Chitra'], {}, ['Interview']);
    const b = await drive('Beta', 'Clash B', 8, ['Bala', 'Chitra'], {}, ['Interview']);
    const at = new Date(Date.now() + 3 * 86_400_000); at.setMinutes(0, 0, 0);
    const book = async (d: typeof a, who: string[], when: Date, extra: object = {}) => post(`/drives/${d.id}/interviews`, { stageId: d.stages[0], applicationIds: await Promise.all(who.map(async (w) => (await appOf(d.id, w)).id)), startsAt: when.toISOString(), durationMinutes: 30, ...extra });
    const panel = (await post(`/drives/${a.id}/panels`, { name: 'Panel 1', members: [{ name: 'Meera Rao' }] })).body.id;
    expect(panel).toBeTruthy();
    const group = await book(a, ['Bala', 'Chitra'], at, { panelId: panel });
    expect(group.status, JSON.stringify(group.body)).toBeLessThan(300);
    const clash = await book(b, ['Bala'], new Date(at.getTime() + 15 * 60_000));
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toContain('Bala');
    expect((await book(b, ['Bala'], new Date(at.getTime() + 30 * 60_000))).status).toBeLessThan(300);
    // moving that later interview back into the clash is refused too
    const i = await prisma.interview.findFirstOrThrow({ where: { application: { driveId: b.id }, status: 'SCHEDULED' } });
    expect((await api().patch(url(`/drives/${b.id}/interviews/${i.id}`)).set(bearer(admin)).send({ scheduledAt: at.toISOString() })).status).toBe(409);
    const cal = await get('/my-calendar', s.Bala!.token);
    expect(cal.body.count).toBeGreaterThanOrEqual(2);
    expect(cal.body.ics).toMatch(/^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/);
  });

  it('drive day: arrival order, calling once, and a private place in the queue', async () => {
    const d = await drive('Gamma', 'Queue', 8, ['Bala', 'Chitra'], {}, ['Interview']);
    const go = async (w: string, action: string, extra: object = {}, t = admin) => post(`/drives/${d.id}/stages/${d.stages[0]}/day`, { applicationId: (await appOf(d.id, w)).id, action, ...extra }, t);
    expect((await go('Bala', 'ARRIVE', {}, s.Bala!.token)).status).toBe(403);
    expect((await go('Bala', 'CALL')).status).toBe(409); // not here yet
    await go('Bala', 'ARRIVE'); await go('Chitra', 'ARRIVE');
    expect((await get(`/opportunities/${d.id}/place`, s.Chitra!.token)).body).toEqual({ place: { state: 'WAITING', room: null, ahead: 1 } });
    expect((await go('Bala', 'CALL', { room: 'Room 4' })).status).toBe(204);
    expect((await go('Bala', 'START')).status).toBe(204);
    expect((await go('Bala', 'START')).status).toBe(409);
    expect((await go('Bala', 'DONE')).status).toBe(204);
    const b = await get(`/drives/${d.id}/stages/${d.stages[0]}/day`);
    expect(b.body.counts).toMatchObject({ DONE: 1, WAITING: 1 });
    expect((await get(`/opportunities/${d.id}/place`, s.Chitra!.token)).body.place.ahead).toBe(0);
    expect((await get(`/drives/${d.id}/stages/${d.stages[0]}/day`, rival)).status).toBe(404);
  });

  it('figures: an offer is not a placement, an internship never is, and other plans leave the rate', async () => {
    const o = await prisma.offer.findMany({ where: { organizationId: org } });
    await prisma.offer.deleteMany({ where: { id: { in: o.map((x) => x.id) } } });
    const before = (await get('/placements/stats')).body;
    expect(before).toMatchObject({ students: 5, looking: 5, uniquePlaced: 0, placementRate: 0 });
    const job = await offer('Chitra', 'Alpha', 9);
    await respond('Bala', await offer('Bala', 'Beta', 0, { kind: 'INTERNSHIP', ctcLpa: null, stipendMonthly: 20000 }));
    expect((await get('/placements/stats')).body).toMatchObject({ offeredStudents: 1, uniquePlaced: 0, internshipStudents: 1, highestCtcLpa: null });
    await respond('Chitra', job);
    await prisma.driveApplication.deleteMany({ where: { membershipId: s.Dev!.id } });
    expect((await put('/students/me/career-path', { careerPath: 'HIGHER_STUDIES', detail: 'M.Tech' }, s.Dev!.token)).status).toBe(204);
    expect((await get('/placements/stats')).body).toMatchObject({ students: 5, looking: 4, uniquePlaced: 1, placementRate: 25, highestCtcLpa: 9 });
  });

  it('season close refuses open offers, then freezes the figures; the report opens in Excel', async () => {
    const season = (await get('/placements/seasons')).body.items[0].id;
    const open = await offer('Asha', 'Alpha', 8);
    expect((await post(`/placements/seasons/${season}/closed`, { closed: true })).status).toBe(400);
    await respond('Asha', open);
    expect((await post(`/placements/seasons/${season}/closed`, { closed: true })).status).toBe(204);
    await prisma.offer.updateMany({ where: { id: open }, data: { status: 'REVOKED' } });
    expect((await prisma.placementSeason.findUniqueOrThrow({ where: { id: season } })).finalFigures).toMatchObject({ uniquePlaced: 2 });

    const r = await get(`/placements/report.xlsx?seasonId=${season}`).buffer(true).parse(binary);
    expect(r.status).toBe(200);
    expect(readXlsx(r.body as Buffer)[0]).toEqual(['Measure', 'Value']);
    expect((await get(`/placements/report.xlsx?seasonId=${season}`, s.Asha!.token)).status).toBe(403);
    expect((await get(`/placements/report.xlsx?seasonId=${season}`, rival)).status).toBe(404);
  });

  it('applicant export has only the chosen columns, is audited, and is closed to others', async () => {
    const d = await prisma.placementDrive.findFirstOrThrow({ where: { organizationId: org, title: 'Queue' } });
    const csv = await get(`/drives/${d.id}/applicants/export?format=csv&columns=name,studentId`);
    expect(csv.text).toContain('Bala,R-Bala');
    expect(csv.text).not.toContain('@example.test');
    const x = await get(`/drives/${d.id}/applicants/export?columns=name,cgpa&scores=true`).buffer(true).parse(binary);
    expect(readXlsx(x.body as Buffer)[0]).toEqual(['Name', 'CGPA', 'Interview: result', 'Interview: score']);
    expect((await get(`/drives/${d.id}/applicants/export?columns=passwordHash`)).status).toBe(400);
    for (const t of [s.Bala!.token]) expect((await get(`/drives/${d.id}/applicants/export`, t)).status).toBe(403);
    expect((await get(`/drives/${d.id}/applicants/export`, rival)).status).toBe(404);
    expect(await prisma.auditLog.count({ where: { action: 'drive.applicants_exported' } })).toBe(2);
    expect((await get(`/drives/${d.id}/applicants/resumes.zip`)).status).toBe(404); // nobody attached one
  });

  it('résumé built from the profile goes into the drive’s ZIP', async () => {
    const p = await prisma.studentProfile.findUniqueOrThrow({ where: { membershipId: s.Chitra!.id } });
    expect((await post('/students/me/resumes/build', {}, s.Chitra!.token)).status).toBe(400); // nothing to print yet
    await prisma.studentSkill.create({ data: { profileId: p.id, name: 'SQL' } });
    await prisma.project.create({ data: { profileId: p.id, title: 'A very long project '.repeat(8), description: 'x'.repeat(900) + ' “quotes” – dashes • हिंदी', techStack: ['React'] } });
    const r = await post('/students/me/resumes/build', {}, s.Chitra!.token);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.dropped).toBe(true);
    const d = await drive('Alpha', 'With résumé', 8, []);
    expect((await post(`/opportunities/${d.id}/apply`, { resumeId: r.body.id }, s.Chitra!.token)).status).toBeLessThan(300);
    const z = await get(`/drives/${d.id}/applicants/resumes.zip`).buffer(true).parse(binary);
    const files = readZip(z.body as Buffer, () => true, 10_000_000);
    expect([...files.keys()]).toEqual(['R-Chitra Chitra.pdf']);
    expect([...files.values()][0]!.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
