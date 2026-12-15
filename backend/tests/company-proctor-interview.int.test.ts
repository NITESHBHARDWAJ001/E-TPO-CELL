import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { purgeCaptures } from '../src/modules/company-drive/proctor.service.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const hour = 3_600_000;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

describe.skipIf(!hasDb)('company drive add-on: photos and interviews', () => {
  let orgId: string, driveId: string, testStage: string, interviewStage: string, testId: string;
  let admin: string, company: string, rid: string;
  const S: Record<string, { token: string; applicationId: string; userId: string }> = {};
  const office = () => `/api/orgs/${orgId}/company-drive`;
  const portal = () => `/api/recruiter/${rid}/company-drive/drives/${driveId}`;
  const mine = () => `${office()}/my-tests/${testId}`;
  const as = (k: string) => bearer(S[k]!.token);

  beforeAll(async () => {
    await resetDb();
    orgId = (await createOrg('Test College')).id;
    const a = await createUser(); await addMember(orgId, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const c = await prisma.company.create({ data: { organizationId: orgId, name: 'Acme', normalizedName: 'acme' } });
    const ru = await createUser();
    rid = (await prisma.recruiter.create({ data: { organizationId: orgId, companyId: c.id, userId: ru.id } })).id;
    company = await login(ru.email);
    const d = await prisma.placementDrive.create({
      data: { organizationId: orgId, companyId: c.id, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED', releasedFields: ['ACADEMICS'], stages: { create: [{ name: 'Test', position: 0 }, { name: 'Interview', position: 1 }] } },
      include: { stages: { orderBy: { position: 'asc' } } },
    });
    driveId = d.id; testStage = d.stages[0]!.id; interviewStage = d.stages[1]!.id;
    for (const [k, stage] of [['cam', testStage], ['lab', testStage], ['i1', interviewStage], ['i2', interviewStage]] as const) {
      const u = await createUser({ fullName: `Student ${k}` });
      const m = await addMember(orgId, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      const app = await prisma.driveApplication.create({ data: { organizationId: orgId, driveId, membershipId: m.id, currentStageId: stage, eligibilitySnapshot: {}, releasedToRecruiterAt: new Date() } });
      S[k] = { token: await login(u.email), applicationId: app.id, userId: u.id };
    }
    await prisma.companyDriveSetting.create({ data: { organizationId: orgId, enabled: true } });
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true });
    const paper = `${portal()}/stages/${testStage}/test`;
    testId = (await api().put(paper).set(bearer(company)).send({
      title: 'Aptitude', level: 'STANDARD', durationMinutes: 30, opensAt: new Date(Date.now() - hour), closesAt: new Date(Date.now() + hour),
      questions: [{ type: 'NUMERIC', prompt: 'Two plus two?', value: 4 }],
    })).body.id;
    await api().post(`${paper}/submit`).set(bearer(company));
    await api().post(`${office()}/tests/${testId}/decision`).set(bearer(admin)).send({ approve: true });
  });

  // ───────── Photos ─────────
  let key: string, attemptId: string, photos: string, captureId: string;
  const send = (k: string, sessionKey: string, kind = 'CAMERA', body: Buffer = jpeg) =>
    api().post(`${mine()}/capture/${kind}`).set(as(k)).set('x-test-session', sessionKey).set('content-type', 'image/jpeg').send(body);

  it('starts only after the student agrees to photos', async () => {
    expect((await api().get(mine()).set(as('cam'))).body.capture).toBe(true);
    expect((await api().post(`${mine()}/start`).set(as('cam')).send({ acknowledge: true })).status).toBe(400);
    const ok = await api().post(`${mine()}/start`).set(as('cam')).send({ acknowledge: true, captureConsent: true });
    expect(ok.body.capture).toBe(true);
    key = ok.body.sessionKey;
    attemptId = (await prisma.companyTestAttempt.findFirstOrThrow({ where: { applicationId: S.cam!.applicationId } })).id;
    photos = `${office()}/tests/${testId}/attempts/${attemptId}/photos`;
  });

  it('accepts only real photos from the live window, not too often', async () => {
    expect((await send('cam', 'wrong-window')).status).toBe(409);
    expect((await send('cam', key, 'CAMERA', Buffer.from('<svg/>'))).status).toBe(400);
    expect((await send('cam', key)).body).toEqual({ saved: true });
    expect((await send('cam', key)).body).toEqual({ saved: false });
    expect((await send('cam', key, 'SCREEN')).body).toEqual({ saved: true });
    expect((await send('lab', key)).status).not.toBe(200);
  });

  it('shows photos to the placement office only, and logs each look', async () => {
    const seen = (await api().get(`${portal()}/stages/${testStage}/test`).set(bearer(company))).body.results[0];
    expect(seen.photos).toEqual({ camera: 1, screen: 1 });
    expect(JSON.stringify(seen)).not.toContain('storageKey');
    expect((await api().get(photos).set(bearer(company))).status).toBe(404);
    expect((await api().get(photos).set(as('cam'))).status).toBe(403);
    const list = await api().get(photos).set(bearer(admin));
    expect(list.body.items).toHaveLength(2);
    captureId = list.body.items[0].id;
    const file = await api().get(`${photos}/${captureId}`).set(bearer(admin));
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(await prisma.auditLog.count({ where: { action: 'company_drive.evidence_viewed' } })).toBe(1);
  });

  it('keeps held photos past 90 days and deletes the rest', async () => {
    const old = new Date(Date.now() - 91 * 24 * hour);
    await api().put(`${office()}/tests/${testId}/attempts/${attemptId}/hold`).set(bearer(admin)).send({ hold: true });
    await prisma.companyTestCapture.updateMany({ data: { at: old } });
    expect(await purgeCaptures()).toBe(0);
    expect((await api().delete(`${office()}/tests/${testId}/attempts/${attemptId}`).set(bearer(admin))).status).toBe(409);
    await api().put(`${office()}/tests/${testId}/attempts/${attemptId}/hold`).set(bearer(admin)).send({ hold: false });
    expect((await api().get(`${photos}/${captureId}`).set(bearer(admin))).status).toBe(404);
    expect(await purgeCaptures()).toBe(2);
    expect(await prisma.companyTestCapture.count()).toBe(0);
  });

  it('lets the office excuse a student from photos', async () => {
    await api().put(`${office()}/tests/${testId}/exemptions`).set(bearer(admin)).send({ applicationId: S.lab!.applicationId, reason: 'Supervised lab' });
    const started = await api().post(`${mine()}/start`).set(as('lab')).send({ acknowledge: true });
    expect(started.body.capture).toBe(false);
    expect((await send('lab', started.body.sessionKey)).status).toBe(409);
  });

  // ───────── Interviews ─────────
  let people: { id: string; token: string }[], planId: string;
  const tomorrow = () => new Date(Date.now() + 24 * hour);
  const plan = (extra: Record<string, unknown> = {}) => ({ stageId: interviewStage, applicationIds: [S.i1!.applicationId, S.i2!.applicationId], interviewerIds: people.map((p) => p.id), startsAt: tomorrow(), durationMinutes: 30, mode: 'ONLINE', meetingUrl: 'https://meet.example.com/room', ...extra });
  const link = (token: string) => api().get('/api/interviewer/slots').set('x-interviewer-token', token);

  it('keeps only a hash of each interviewer link', async () => {
    people = [];
    for (const name of ['Priya', 'Rahul']) people.push((await api().post(`${portal()}/interviewers`).set(bearer(company)).send({ name })).body);
    const rows = await prisma.companyInterviewer.findMany();
    expect(JSON.stringify(rows)).not.toContain(people[0]!.token);
    expect((await link(people[0]!.token)).body.slots).toEqual([]);
  });

  it('creates slots only when the office approves', async () => {
    expect((await api().post(`${portal()}/interview-plans`).set(bearer(company)).send(plan({ meetingUrl: 'http://meet.example.com' }))).status).toBe(400);
    expect((await api().post(`${portal()}/interview-plans`).set(bearer(company)).send(plan({ applicationIds: [S.cam!.applicationId] }))).status).toBe(409);
    const res = await api().post(`${portal()}/interview-plans`).set(bearer(company)).send(plan());
    expect(res.body).toEqual({ status: 'PENDING', slots: 2 });
    expect(await prisma.interview.count()).toBe(0);
    planId = (await prisma.companyInterviewPlan.findFirstOrThrow()).id;
    const decide = `${office()}/drives/${driveId}/interview-plans/${planId}/decision`;
    expect((await api().post(decide).set(as('i1')).send({ approve: true })).status).toBe(403);
    expect((await api().post(decide).set(bearer(admin)).send({ approve: true })).status).toBe(200);
    expect((await api().post(decide).set(bearer(admin)).send({ approve: true })).status).toBe(409);
    expect(await prisma.interview.count({ where: { status: 'SCHEDULED' } })).toBe(2);
    expect(await prisma.notification.count({ where: { userId: S.i1!.userId, type: 'drive.interview_scheduled' } })).toBe(1);
    const seen = await api().get(`/api/orgs/${orgId}/opportunities/${driveId}`).set(as('i1'));
    expect(JSON.stringify(seen.body)).toContain('https://meet.example.com/room');
  });

  it('shows each interviewer only their own slot, without contact details', async () => {
    const one = (await link(people[0]!.token)).body;
    const two = (await link(people[1]!.token)).body;
    expect(one.slots.map((s: { candidate: { name: string } }) => s.candidate.name)).toEqual(['Student i1']);
    expect(two.slots.map((s: { candidate: { name: string } }) => s.candidate.name)).toEqual(['Student i2']);
    expect(JSON.stringify(one)).not.toMatch(/@|Student i2/);

    const theirs = two.slots[0].id;
    const rate = (token: string, id: string) => api().put(`/api/interviewer/slots/${id}/feedback`).set('x-interviewer-token', token).send({ rating: 4, recommendation: 'YES', comments: 'Clear' });
    expect((await rate(people[0]!.token, theirs)).status).toBe(404);
    expect((await rate(people[0]!.token, one.slots[0].id)).status).toBe(200);
    expect((await link(people[0]!.token)).body.slots[0].myFeedback.rating).toBe(4);
    const early = await api().put(`/api/interviewer/slots/${one.slots[0].id}/attendance`).set('x-interviewer-token', people[0]!.token).send({ status: 'COMPLETED' });
    expect(early.status).toBe(409);
    const console = (await api().get(`${portal()}/interviews`).set(bearer(company))).body;
    expect(console.slots[0].feedback[0]).toMatchObject({ authorName: 'Priya', rating: 4 });
  });

  it('refuses to double-book an interviewer', async () => {
    const booked = (await prisma.interview.findFirstOrThrow({ where: { applicationId: S.i1!.applicationId } })).scheduledAt;
    const res = await api().post(`${portal()}/interview-plans`).set(bearer(company)).send(plan({ applicationIds: [S.i2!.applicationId], interviewerIds: [people[0]!.id], startsAt: booked }));
    expect(res.status).toBe(409);
  });

  it('stops a link once it is removed or the company loses the drive', async () => {
    await api().delete(`${office()}/drives/${driveId}/interviewers/${people[1]!.id}`).set(bearer(admin));
    expect((await link(people[1]!.token)).status).toBe(404);
    expect((await link('x'.repeat(43))).status).toBe(404);
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: false });
    expect((await link(people[0]!.token)).status).toBe(404);
  });
});
