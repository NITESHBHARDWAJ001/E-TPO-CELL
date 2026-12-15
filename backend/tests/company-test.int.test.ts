import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('company drive add-on: online test', () => {
  let orgId: string, driveId: string, stageId: string, testId: string;
  let admin: string, company: string, rival: string, rid: string, rivalRid: string;
  const S: Record<string, { token: string; applicationId: string }> = {};
  const office = () => `/api/orgs/${orgId}/company-drive`;
  const mine = () => `${office()}/my-tests/${testId}`;
  const paper = (r = rid) => `/api/recruiter/${r}/company-drive/drives/${driveId}/stages/${stageId}/test`;
  const hour = 3_600_000;
  const body = () => ({
    title: 'Aptitude round', durationMinutes: 30, opensAt: new Date(Date.now() - hour), closesAt: new Date(Date.now() + hour),
    questions: [
      { type: 'MCQ_SINGLE', prompt: 'Two plus two?', options: [{ text: 'Four', correct: true }, { text: 'Five', correct: false }], marks: 2 },
      { type: 'SHORT_TEXT', prompt: 'Name the capital of India', accepted: ['SECRET-ANSWER New Delhi'], marks: 1 },
    ],
  });
  const as = (k: string) => bearer(S[k]!.token);
  const start = (k: string) => api().post(`${mine()}/start`).set(as(k)).send({ acknowledge: true });

  beforeAll(async () => {
    await resetDb();
    orgId = (await createOrg('Test College')).id;
    const a = await createUser(); await addMember(orgId, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const makeCompany = async (name: string) => {
      const c = await prisma.company.create({ data: { organizationId: orgId, name, normalizedName: name.toLowerCase() } });
      const u = await createUser();
      const r = await prisma.recruiter.create({ data: { organizationId: orgId, companyId: c.id, userId: u.id } });
      return { companyId: c.id, rid: r.id, token: await login(u.email) };
    };
    const acme = await makeCompany('Acme'); const beta = await makeCompany('Beta');
    company = acme.token; rid = acme.rid; rival = beta.token; rivalRid = beta.rid;
    const d = await prisma.placementDrive.create({ data: { organizationId: orgId, companyId: acme.companyId, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED', stages: { create: [{ name: 'Test', position: 0 }] } }, include: { stages: true } });
    driveId = d.id; stageId = d.stages[0]!.id;
    for (const k of ['one', 'two', 'held']) {
      const u = await createUser({ fullName: `Student ${k}` });
      const m = await addMember(orgId, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      const app = await prisma.driveApplication.create({ data: { organizationId: orgId, driveId, membershipId: m.id, currentStageId: stageId, eligibilitySnapshot: {}, releasedToRecruiterAt: k === 'held' ? null : new Date() } });
      S[k] = { token: await login(u.email), applicationId: app.id };
    }
    await prisma.companyDriveSetting.create({ data: { organizationId: orgId, enabled: true } });
  });

  it('can only be written by the company the office granted', async () => {
    expect((await api().put(paper()).set(bearer(company)).send(body())).status).toBe(403);
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true });
    expect((await api().put(paper(rivalRid)).set(bearer(rival)).send(body())).status).toBe(404);
    const saved = await api().put(paper()).set(bearer(company)).send(body());
    expect(saved.body.status).toBe('DRAFT');
    testId = saved.body.id;
    // It never enters the college's own assessments or question bank.
    expect(await prisma.assessment.count()).toBe(0);
    expect(await prisma.question.count()).toBe(0);
  });

  it('stays invisible to students until the office approves it', async () => {
    expect((await api().get(mine()).set(as('one'))).status).toBe(404);
    await api().post(`${paper()}/submit`).set(bearer(company));
    expect((await api().post(`${office()}/tests/${testId}/decision`).set(as('one')).send({ approve: true })).status).toBe(403);
    expect((await api().post(`${office()}/tests/${testId}/decision`).set(bearer(admin)).send({ approve: true })).status).toBe(200);
    expect((await api().get(mine()).set(as('one'))).body).toMatchObject({ state: 'OPEN', questionCount: 2 });
    expect((await api().get(`${office()}/journey/${driveId}/tests`).set(as('one'))).body.items).toHaveLength(1);
    expect((await api().get(mine()).set(as('held'))).status).toBe(404);
    expect((await start('held')).status).toBe(404);
  });

  it('never sends answers or scores to the student, and lets only the newest window answer', async () => {
    expect((await api().post(`${mine()}/start`).set(as('one')).send({})).status).toBe(400);
    const first = await start('one');
    expect(first.status).toBe(200);
    expect(JSON.stringify(first.body)).not.toMatch(/SECRET-ANSWER|"correct"|"answer"|optionIds/);
    const second = await start('one');
    const mcq = second.body.questions.find((q: { type: string }) => q.type === 'MCQ_SINGLE');
    const short = second.body.questions.find((q: { type: string }) => q.type === 'SHORT_TEXT');
    const right = mcq.options.find((o: { text: string }) => o.text === 'Four').id;
    const answer = (key: string, questionId: string, response: unknown) => api().put(`${mine()}/answer`).set(as('one')).send({ sessionKey: key, questionId, response });

    expect((await answer(first.body.sessionKey, mcq.id, { optionIds: [right] })).status).toBe(409);
    expect((await answer(second.body.sessionKey, mcq.id, { optionIds: [right] })).status).toBe(200);
    expect((await answer(second.body.sessionKey, short.id, { text: 'Mumbai' })).status).toBe(200);
    expect((await api().post(`${mine()}/event`).set(as('one')).send({ sessionKey: second.body.sessionKey, kind: 'TAB_HIDDEN' })).status).toBe(200);

    const done = await api().post(`${mine()}/submit`).set(as('one')).send({ sessionKey: second.body.sessionKey });
    expect(done.body).toEqual({ submitted: true });
    expect((await start('one')).status).toBe(409);
    expect(JSON.stringify((await api().get(mine()).set(as('one'))).body)).not.toMatch(/score|percent/);

    const seen = (await api().get(paper()).set(bearer(company))).body.results;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: 'Student one', score: 2, maxScore: 3, flags: { TAB_HIDDEN: 1, REOPENED: 1 } });
    // Flags inform a person; they record no outcome.
    expect(await prisma.stageResult.count()).toBe(0);
  });

  it('closes on the server clock even if the page never submits', async () => {
    const s = (await start('two')).body;
    await prisma.companyTestAttempt.updateMany({ where: { applicationId: S.two!.applicationId }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    expect((await api().put(`${mine()}/answer`).set(as('two')).send({ sessionKey: s.sessionKey, questionId: s.questions[0].id, response: { text: 'late' } })).status).toBe(409);
    expect((await prisma.companyTestAttempt.findFirstOrThrow({ where: { applicationId: S.two!.applicationId } })).status).toBe('AUTO_SUBMITTED');
  });

  it('cannot be edited once started, and only the office can allow another attempt', async () => {
    expect((await api().put(paper()).set(bearer(company)).send(body())).status).toBe(409);
    const attempt = await prisma.companyTestAttempt.findFirstOrThrow({ where: { applicationId: S.two!.applicationId } });
    const url = `${office()}/tests/${testId}/attempts/${attempt.id}`;
    expect((await api().delete(url).set(bearer(company))).status).toBe(404);
    expect((await api().delete(url).set(bearer(admin))).status).toBe(200);
    expect((await start('two')).status).toBe(200);
  });

  it('records the score with the outcome when the company shortlists', async () => {
    const base = `/api/recruiter/${rid}/company-drive/drives/${driveId}/shortlist`;
    await api().post(base).set(bearer(company)).send({ stageId, applicationIds: [S.one!.applicationId], expected: { shortlisted: 1, others: 0 } });
    expect(await prisma.stageResult.findFirstOrThrow({ where: { applicationId: S.one!.applicationId } })).toMatchObject({ outcome: 'PASSED', score: 2 });
  });

  it('disappears for students when the company loses access', async () => {
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: false });
    expect((await api().get(mine()).set(as('two'))).status).toBe(404);
  });
});
