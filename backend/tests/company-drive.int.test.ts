import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('company drive add-on', () => {
  let orgId: string, driveId: string, otherDriveId: string, stage1: string, stage2: string;
  let admin: string, outsider: string, company: string, rival: string;
  let rid: string, rivalRid: string;
  const S: Record<string, { token: string; membershipId: string; applicationId: string }> = {};
  const office = () => `/api/orgs/${orgId}/company-drive`;
  const portal = (r = rid) => `/api/recruiter/${r}/company-drive`;
  const update = (title: string) => ({ kind: 'VENUE', title, body: 'Report to the seminar hall at 9:30.' });
  const journey = async (k: string) => (await api().get(`${office()}/journey/${driveId}`).set(bearer(S[k]!.token))).body as { status: string; steps: { key: string; state: string }[]; updates: { title: string }[] };

  beforeAll(async () => {
    await resetDb();
    orgId = (await createOrg('Add-on College')).id;
    const other = await createOrg('Unrelated College');
    const a = await createUser(); await addMember(orgId, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const o = await createUser(); await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]); outsider = await login(o.email);

    const makeCompany = async (name: string) => {
      const c = await prisma.company.create({ data: { organizationId: orgId, name, normalizedName: name.toLowerCase() } });
      const u = await createUser({ fullName: `${name} HR` });
      const r = await prisma.recruiter.create({ data: { organizationId: orgId, companyId: c.id, userId: u.id } });
      return { companyId: c.id, rid: r.id, token: await login(u.email) };
    };
    const acme = await makeCompany('Acme'); const beta = await makeCompany('Beta');
    company = acme.token; rid = acme.rid; rival = beta.token; rivalRid = beta.rid;

    const d = await prisma.placementDrive.create({
      data: { organizationId: orgId, companyId: acme.companyId, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED', stages: { create: [{ name: 'Test', position: 0 }, { name: 'Interview', position: 1 }] } },
      include: { stages: { orderBy: { position: 'asc' } } },
    });
    driveId = d.id; stage1 = d.stages[0]!.id; stage2 = d.stages[1]!.id;
    otherDriveId = (await prisma.placementDrive.create({ data: { organizationId: orgId, companyId: beta.companyId, title: 'Analyst', description: 'Another company’s drive entirely.', status: 'PUBLISHED' } })).id;

    for (const k of ['released', 'held', 'bystander']) {
      const u = await createUser({ fullName: `Student ${k}` });
      const m = await addMember(orgId, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      let applicationId = '';
      if (k !== 'bystander') {
        applicationId = (await prisma.driveApplication.create({ data: { organizationId: orgId, driveId, membershipId: m.id, currentStageId: stage1, eligibilitySnapshot: {}, releasedToRecruiterAt: k === 'released' ? new Date() : null } })).id;
      }
      S[k] = { token: await login(u.email), membershipId: m.id, applicationId };
    }
  });

  it('is off by default: nothing answers until the college turns it on', async () => {
    expect((await api().get(`${office()}/settings`).set(bearer(admin))).body).toEqual({ enabled: false });
    expect((await api().get(`${office()}/drives/${driveId}`).set(bearer(admin))).status).toBe(404);
    expect((await api().get(portal()).set(bearer(company))).status).toBe(404);
    expect((await api().get(`${portal()}/status`).set(bearer(company))).body).toEqual({ enabled: false });
    expect((await api().get(`${office()}/journey/${driveId}`).set(bearer(S.released!.token))).status).toBe(404);
  });

  it('can only be switched by someone who manages the college settings', async () => {
    expect((await api().put(`${office()}/settings`).set(bearer(S.released!.token)).send({ enabled: true })).status).toBe(403);
    expect((await api().put(`${office()}/settings`).set(bearer(outsider)).send({ enabled: true })).status).toBe(404);
    expect((await api().put(`${office()}/settings`).set(bearer(company)).send({ enabled: true })).status).toBe(404);
    expect((await api().put(`${office()}/settings`).set(bearer(admin)).send({ enabled: true })).status).toBe(200);
  });

  it('lets a company post only after the office grants the drive', async () => {
    expect((await api().post(`${portal()}/drives/${driveId}/updates`).set(bearer(company)).send(update('Too early'))).status).toBe(403);
    expect((await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true })).status).toBe(200);
    expect((await api().get(portal()).set(bearer(company))).body.drives[0]).toMatchObject({ granted: true, candidates: 1 });
  });

  it('keeps one company away from another, and from another company’s account', async () => {
    expect((await api().get(`${portal(rivalRid)}/drives/${driveId}`).set(bearer(rival))).status).toBe(404);
    expect((await api().post(`${portal(rivalRid)}/drives/${driveId}/updates`).set(bearer(rival)).send(update('Intrusion'))).status).toBe(404);
    expect((await api().get(portal()).set(bearer(rival))).status).toBe(404);
    expect((await api().get(`${portal()}/drives/${otherDriveId}`).set(bearer(company))).status).toBe(404);
    expect((await api().get(portal()).set(bearer(S.released!.token))).status).toBe(404);
  });

  it('holds a company update until the office approves, then reaches released applicants only', async () => {
    const posted = await api().post(`${portal()}/drives/${driveId}/updates`).set(bearer(company)).send(update('Venue for round 1'));
    expect(posted.body).toMatchObject({ status: 'PENDING', recipients: 0 });
    expect((await journey('released')).updates).toEqual([]);

    expect((await api().post(`${office()}/updates/${posted.body.id}/approve`).set(bearer(company))).status).toBe(404);
    expect((await api().post(`${office()}/updates/${posted.body.id}/approve`).set(bearer(outsider))).status).toBe(404);
    const ok = await api().post(`${office()}/updates/${posted.body.id}/approve`).set(bearer(admin));
    expect(ok.body).toEqual({ recipients: 1 });
    expect((await api().post(`${office()}/updates/${posted.body.id}/approve`).set(bearer(admin))).status).toBe(409);

    expect((await journey('released')).updates.map((u) => u.title)).toEqual(['Venue for round 1']);
    expect((await journey('held')).updates).toEqual([]);
    const userId = (await prisma.organizationMembership.findUniqueOrThrow({ where: { id: S.released!.membershipId } })).userId;
    expect(await prisma.notification.count({ where: { userId, type: 'drive.update' } })).toBe(1);
  });

  it('sends office updates to every applicant, and to nobody else', async () => {
    const r = await api().post(`${office()}/drives/${driveId}/updates`).set(bearer(admin)).send(update('Carry two resumes'));
    expect(r.body).toMatchObject({ status: 'PUBLISHED', recipients: 2 });
    expect((await journey('held')).updates.map((u) => u.title)).toEqual(['Carry two resumes']);
    expect((await api().get(`${office()}/journey/${driveId}`).set(bearer(S.bystander!.token))).status).toBe(404);
  });

  it('never shows a student an unpublished result, a score or a remark', async () => {
    await prisma.stageResult.create({ data: { applicationId: S.released!.applicationId, stageId: stage1, outcome: 'PASSED', score: 91, remarks: 'SECRET-REMARK' } });
    let j = await journey('released');
    expect(j.steps.find((s) => s.key === stage1)!.state).toBe('CURRENT');
    expect(j.steps.find((s) => s.key === stage2)!.state).toBe('UPCOMING');
    expect(JSON.stringify(j)).not.toMatch(/SECRET-REMARK|"score"|"outcome"|PASSED/);

    await prisma.recruitmentStage.update({ where: { id: stage1 }, data: { resultsPublishedAt: new Date() } });
    await prisma.driveApplication.update({ where: { id: S.released!.applicationId }, data: { currentStageId: stage2, status: 'IN_PROCESS' } });
    j = await journey('released');
    expect(j.steps.find((s) => s.key === stage1)!.state).toBe('DONE');
    expect(j.steps.find((s) => s.key === stage2)!.state).toBe('CURRENT');
    expect(JSON.stringify(j)).not.toContain('SECRET-REMARK');
  });

  it('allows direct posting when the office says so, and revoking stops anything queued', async () => {
    const queued = await api().post(`${portal()}/drives/${driveId}/updates`).set(bearer(company)).send(update('Queued note'));
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: false });
    expect((await prisma.driveUpdate.findUniqueOrThrow({ where: { id: queued.body.id } })).status).toBe('REJECTED');
    expect((await api().post(`${portal()}/drives/${driveId}/updates`).set(bearer(company)).send(update('After revoke'))).status).toBe(403);

    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true, allowDirectUpdates: true });
    const direct = await api().post(`${portal()}/drives/${driveId}/updates`).set(bearer(company)).send(update('Slot moved'));
    expect(direct.body).toMatchObject({ status: 'PUBLISHED', recipients: 1 });
  });

  it('caps the number of updates per drive per day', async () => {
    const have = await prisma.driveUpdate.count({ where: { driveId } });
    for (let i = have; i < 20; i++) await api().post(`${office()}/drives/${driveId}/updates`).set(bearer(admin)).send(update(`Note ${i}`));
    expect((await api().post(`${office()}/drives/${driveId}/updates`).set(bearer(admin)).send(update('One too many'))).status).toBe(409);
  });

  it('goes quiet again when switched off, keeping the data', async () => {
    await api().put(`${office()}/settings`).set(bearer(admin)).send({ enabled: false });
    expect((await api().get(portal()).set(bearer(company))).status).toBe(404);
    expect((await api().get(`${office()}/journey/${driveId}`).set(bearer(S.released!.token))).status).toBe(404);
    expect(await prisma.driveUpdate.count({ where: { driveId } })).toBe(20);
  });

  it('shortlists only released candidates, after a preview, and shows students nothing until published', async () => {
    await api().put(`${office()}/settings`).set(bearer(admin)).send({ enabled: true });
    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true });
    await prisma.stageResult.deleteMany({});
    await prisma.driveApplication.updateMany({ where: { driveId }, data: { currentStageId: stage2, status: 'IN_PROCESS' } });
    const second = await createUser({ fullName: 'Student second' });
    const sm = await addMember(orgId, second.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    const secondApp = (await prisma.driveApplication.create({ data: { organizationId: orgId, driveId, membershipId: sm.id, currentStageId: stage2, status: 'IN_PROCESS', eligibilitySnapshot: {}, releasedToRecruiterAt: new Date() } })).id;

    const base = `${portal()}/drives/${driveId}/shortlist`;
    const body = { stageId: stage2, applicationIds: [S.released!.applicationId], others: 'FAILED' };
    const pre = await api().post(`${base}/preview`).set(bearer(company)).send(body);
    expect(pre.body).toMatchObject({ shortlisted: 1, others: 1, unknown: 0, names: ['Student released'] });
    expect(await prisma.stageResult.count()).toBe(0);

    // A candidate the office has not released can be neither shortlisted nor rejected.
    const sneaky = { ...body, applicationIds: [S.held!.applicationId] };
    expect((await api().post(`${base}/preview`).set(bearer(company)).send(sneaky)).body).toMatchObject({ shortlisted: 0, unknown: 1, others: 2 });
    expect((await api().post(base).set(bearer(company)).send({ ...sneaky, expected: { shortlisted: 0, others: 2 } })).status).toBe(409);
    expect((await api().post(base).set(bearer(company)).send({ ...body, expected: { shortlisted: 1, others: 0 } })).status).toBe(409);
    expect((await api().post(base).set(bearer(rival)).send({ ...body, expected: { shortlisted: 1, others: 1 } })).status).toBe(404);

    const done = await api().post(base).set(bearer(company)).send({ ...body, expected: { shortlisted: 1, others: 1 } });
    expect(done.body).toEqual({ shortlisted: 1, others: 1 });
    const outcomes = await prisma.stageResult.findMany({ where: { stageId: stage2 } });
    expect(Object.fromEntries(outcomes.map((r) => [r.applicationId, r.outcome]))).toEqual({ [S.released!.applicationId]: 'PASSED', [secondApp]: 'FAILED' });
    expect((await journey('released')).steps.find((x) => x.key === stage2)!.state).toBe('CURRENT');
  });

  it('keeps saved filters to the granted company, and closes shortlisting when access is withdrawn', async () => {
    const base = `${portal()}/drives/${driveId}`;
    expect((await api().put(`${base}/criteria`).set(bearer(company)).send({ name: 'Strong CGPA', filters: { minCgpa: 8 } })).status).toBe(200);
    expect((await api().put(`${base}/criteria`).set(bearer(company)).send({ name: 'Bad', filters: { gender: 'x' } })).status).toBe(400);
    expect((await api().get(`${base}/criteria`).set(bearer(company))).body.items.map((c: { name: string }) => c.name)).toEqual(['Strong CGPA']);
    expect((await api().get(`${portal(rivalRid)}/drives/${driveId}/criteria`).set(bearer(rival))).status).toBe(404);
    expect((await api().get(`${base}/criteria`).set(bearer(S.released!.token))).status).toBe(404);

    await api().put(`${office()}/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: false });
    expect((await api().get(`${base}/criteria`).set(bearer(company))).status).toBe(403);
    expect((await api().post(`${base}/shortlist/preview`).set(bearer(company)).send({ stageId: stage2, applicationIds: [S.released!.applicationId] })).status).toBe(403);
  });
});
