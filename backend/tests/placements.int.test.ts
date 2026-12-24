import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, lastTokenFor, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('Phase 3: CRM, drives, eligibility, results, recruiters, offers', () => {
  let org: { id: string };
  let cse: { id: string }, me: { id: string };
  let admin: string, coordinator: string, hodMe: string, otherAdmin: string;
  let adminEmail: string;
  const S: Record<string, { token: string; membershipId: string }> = {};
  const base = () => `/api/orgs/${org.id}`;
  let companyId: string, company2Id: string, driveId: string;
  let stage1: string, stage2: string;
  let app1: string;
  let recruiterId: string, recruiterTok: string;

  async function student(key: string, departmentId: string, cgpa: number | null) {
    const u = await createUser({ fullName: `Student ${key}` });
    const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId });
    if (cgpa != null) await prisma.studentProfile.create({ data: { organizationId: org.id, membershipId: m.id, userId: u.id, cgpa } });
    S[key] = { token: await login(u.email), membershipId: m.id };
  }

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Phase Three College');
    const other = await createOrg('Elsewhere College');
    cse = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'Computer Science' } });
    me = await prisma.department.create({ data: { organizationId: org.id, code: 'ME', name: 'Mechanical' } });
    const a = await createUser();
    adminEmail = a.email;
    await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    admin = await login(a.email);
    const c = await createUser();
    await addMember(org.id, c.id, [{ key: 'INTERNSHIP_COORDINATOR' }]);
    coordinator = await login(c.email);
    const h = await createUser();
    await addMember(org.id, h.id, [{ key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [me.id] }]);
    hodMe = await login(h.email);
    const o = await createUser();
    await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    otherAdmin = await login(o.email);
    await student('top', cse.id, 8.6);
    await student('low', cse.id, 6.1);
    await student('mech', me.id, 9.2);
    await student('quitter', cse.id, 7.9);
    await student('noProfile', cse.id, null);
  });

  it('companies: duplicate detection by domain and normalised name; tenant isolation', async () => {
    const r = await api().post(`${base()}/companies`).set(bearer(admin)).send({ name: 'Acme Technologies Pvt. Ltd.', website: 'https://www.acme.test' });
    expect(r.status).toBe(201);
    companyId = r.body.id;

    const sameName = await api().post(`${base()}/companies`).set(bearer(admin)).send({ name: 'ACME TECHNOLOGIES LIMITED' });
    expect(sameName.status).toBe(409);
    expect(sameName.body.error.details.duplicates[0].id).toBe(companyId);
    // Same domain is a hard stop even when confirmed
    const sameDomain = await api().post(`${base()}/companies`).set(bearer(admin)).send({ name: 'Acme Labs', website: 'https://acme.test/careers', confirmDuplicate: true });
    expect(sameDomain.status).toBe(409);
    // A confirmed same-name company with its own domain is allowed (e.g. two different "Acme"s)
    expect((await api().post(`${base()}/companies`).set(bearer(admin)).send({ name: 'Acme Technologies', website: 'https://acme-tech.test', confirmDuplicate: true })).status).toBe(201);

    const r2 = await api().post(`${base()}/companies`).set(bearer(admin)).send({ name: 'Globex Corporation', website: 'https://globex.test' });
    company2Id = r2.body.id;

    expect((await api().get(`/api/orgs/${org.id}/companies/${companyId}`).set(bearer(otherAdmin))).status).toBe(404);
    const list = await api().get(`${base()}/companies?q=acme`).set(bearer(admin));
    expect(list.body.total).toBe(2);
  });

  it('companies: assigned-only editors can edit only what they own', async () => {
    expect((await api().patch(`${base()}/companies/${companyId}`).set(bearer(coordinator)).send({ industry: 'Software' })).status).toBe(403);
    const mine = await api().post(`${base()}/companies`).set(bearer(coordinator)).send({ name: 'Initech', website: 'https://initech.test' });
    expect(mine.status).toBe(201);
    expect((await api().patch(`${base()}/companies/${mine.body.id}`).set(bearer(coordinator)).send({ industry: 'Software' })).status).toBe(204);
  });

  it('drives: eligibility list explains who is in and out; students see only published drives', async () => {
    const d = await api().post(`${base()}/drives`).set(bearer(admin)).send({
      companyId,
      title: 'Software Engineer',
      description: 'Backend and platform engineering roles for the 2026 batch.',
      ctcMinLpa: 8,
      ctcMaxLpa: 12,
      resumeRequired: false,
      releasedFields: ['ACADEMICS'],
      eligibilityRules: [{ type: 'MIN_CGPA', value: 7 }, { type: 'DEPARTMENTS', departmentIds: [cse.id] }],
      stages: [{ name: 'Aptitude test', kind: 'ASSESSMENT' }, { name: 'Technical interview', kind: 'TECHNICAL_INTERVIEW' }],
    });
    expect(d.status).toBe(201);
    driveId = d.body.id;
    const stages = await prisma.recruitmentStage.findMany({ where: { driveId }, orderBy: { position: 'asc' } });
    [stage1, stage2] = stages.map((s) => s.id) as [string, string];

    // A rule pointing at another org's department is rejected
    const bad = await api().post(`${base()}/drives`).set(bearer(admin)).send({ companyId, title: 'X', description: 'Twenty characters at least here.', stages: [{ name: 'Round 1' }], eligibilityRules: [{ type: 'DEPARTMENTS', departmentIds: ['cxxxxxxxxxxxxxxxxxxxxxxxx'] }] });
    expect(bad.status).toBe(400);

    const el = await api().get(`${base()}/drives/${driveId}/eligibility`).set(bearer(admin));
    expect(el.status).toBe(200);
    expect(el.body.items.map((i: { membershipId: string }) => i.membershipId).sort()).toEqual([S.top!.membershipId, S.quitter!.membershipId].sort());
    const out = await api().get(`${base()}/drives/${driveId}/eligibility?filter=ineligible`).set(bearer(admin));
    expect(out.body.total).toBe(3);
    const low = out.body.items.find((i: { membershipId: string }) => i.membershipId === S.low!.membershipId);
    expect(low.failed[0].reason).toMatch(/6\.1/);

    // Draft drives are invisible to students
    expect((await api().get(`${base()}/opportunities/${driveId}`).set(bearer(S.top!.token))).status).toBe(404);
    expect((await api().post(`${base()}/drives/${driveId}/status`).set(bearer(admin)).send({ status: 'PUBLISHED' })).status).toBe(200);
    const opp = await api().get(`${base()}/opportunities/${driveId}`).set(bearer(S.low!.token));
    expect(opp.status).toBe(200);
    expect(opp.body.eligibility.eligible).toBe(false);
    expect(opp.body.canApply).toBe(false);
    // Internal rule config is never sent to students
    expect(opp.body.releasedFields).toBeUndefined();
  });

  it('apply / withdraw are enforced server-side', async () => {
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.low!.token)).send({})).status).toBe(403);
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.mech!.token)).send({})).status).toBe(403);
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.noProfile!.token)).send({})).status).toBe(403);
    const ok = await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.top!.token)).send({});
    expect(ok.status).toBe(201);
    app1 = ok.body.id;
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.top!.token)).send({})).status).toBe(409);
    // Staff cannot use the student apply endpoint
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(admin)).send({})).status).toBe(403);

    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.quitter!.token)).send({})).status).toBe(201);
    expect((await api().post(`${base()}/opportunities/${driveId}/withdraw`).set(bearer(S.quitter!.token))).status).toBe(204);
    expect((await api().post(`${base()}/opportunities/${driveId}/apply`).set(bearer(S.quitter!.token)).send({})).status).toBe(409);
  });

  it('QR attendance: only shortlisted candidates, only while the code is fresh', async () => {
    const c = await api().post(`${base()}/drives/${driveId}/stages/${stage1}/attendance-code`).set(bearer(admin));
    expect(c.status).toBe(200);
    expect(c.body.code.length).toBeGreaterThanOrEqual(16);
    expect((await api().post(`${base()}/attendance`).set(bearer(S.low!.token)).send({ code: c.body.code })).status).toBe(403);
    expect((await api().post(`${base()}/attendance`).set(bearer(S.top!.token)).send({ code: c.body.code })).status).toBe(200);
    // Non-members of the org can't reach it at all
    expect((await api().post(`/api/orgs/${org.id}/attendance`).set(bearer(otherAdmin)).send({ code: c.body.code })).status).toBe(404);
    await prisma.attendanceCode.updateMany({ where: { stageId: stage1 }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api().post(`${base()}/attendance`).set(bearer(S.top!.token)).send({ code: c.body.code })).status).toBe(409);
  });

  it('stage results stay hidden until published; pending outcomes block publishing', async () => {
    expect((await api().post(`${base()}/drives/${driveId}/stages/${stage1}/results`).set(bearer(admin)).send({ results: [{ applicationId: app1, outcome: 'PENDING' }] })).status).toBe(200);
    expect((await api().post(`${base()}/drives/${driveId}/stages/${stage1}/publish`).set(bearer(admin))).status).toBe(409);
    expect((await api().post(`${base()}/drives/${driveId}/stages/${stage1}/results`).set(bearer(admin)).send({ results: [{ applicationId: app1, outcome: 'PASSED', score: 78, remarks: 'Internal: borderline on DP' }] })).status).toBe(200);
    // Results for the wrong stage are refused
    expect((await api().post(`${base()}/drives/${driveId}/stages/${stage2}/results`).set(bearer(admin)).send({ results: [{ applicationId: app1, outcome: 'PASSED' }] })).status).toBe(409);

    let mine = await api().get(`${base()}/opportunities/${driveId}`).set(bearer(S.top!.token));
    expect(mine.body.application.results).toHaveLength(0);
    const pub = await api().post(`${base()}/drives/${driveId}/stages/${stage1}/publish`).set(bearer(admin));
    expect(pub.status).toBe(200);
    expect(pub.body.passed).toBe(1);
    mine = await api().get(`${base()}/opportunities/${driveId}`).set(bearer(S.top!.token));
    expect(mine.body.application.results).toHaveLength(1);
    // Remarks are staff-only: never returned to the student
    expect(mine.body.application.results[0].remarks).toBeUndefined();
    expect(JSON.stringify(mine.body)).not.toContain('borderline');
    expect(mine.body.application.currentStageId).toBe(stage2);
  });

  it('recruiters: invitation, drive-scoped data release, recorded outcomes', async () => {
    // Members of the org cannot be its recruiters
    expect((await api().post(`${base()}/recruiters/invitations`).set(bearer(admin)).send({ companyId, email: adminEmail })).status).toBe(409);

    const email = `hr_${Date.now()}@acme.test`;
    expect((await api().post(`${base()}/recruiters/invitations`).set(bearer(admin)).send({ companyId, email, name: 'Asha HR' })).status).toBe(201);
    const token = lastTokenFor(email, '/recruiter-invite/');
    expect(token).toBeTruthy();
    const preview = await api().get(`/api/recruiter-invitations/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.emailHint).not.toContain(email.split('@')[0]);

    const stranger = await createUser();
    const strangerTok = await login(stranger.email);
    expect((await api().post(`/api/recruiter-invitations/${token}/accept`).set(bearer(strangerTok))).status).toBe(403);
    const hr = await createUser({ email });
    recruiterTok = await login(hr.email);
    const acc = await api().post(`/api/recruiter-invitations/${token}/accept`).set(bearer(recruiterTok));
    expect(acc.status).toBe(200);
    recruiterId = acc.body.recruiterId;
    expect((await api().post(`/api/recruiter-invitations/${token}/accept`).set(bearer(recruiterTok))).status).toBe(400);

    const me = await api().get('/api/auth/me').set(bearer(recruiterTok));
    expect(me.body.recruiterAccounts[0].id).toBe(recruiterId);
    // Recruiters are not members: the org API is closed to them
    expect((await api().get(`${base()}/drives`).set(bearer(recruiterTok))).status).toBe(404);
    // Someone else's recruiter id
    expect((await api().get(`/api/recruiter/${recruiterId}`).set(bearer(strangerTok))).status).toBe(404);

    // Nothing released yet
    let view = await api().get(`/api/recruiter/${recruiterId}/drives/${driveId}`).set(bearer(recruiterTok));
    expect(view.status).toBe(200);
    expect(view.body.candidates).toHaveLength(0);
    expect(view.body.eligibilityRules.find((r: { type: string }) => r.type === 'DEPARTMENTS')).toBeUndefined();
    expect((await api().post(`/api/recruiter/${recruiterId}/drives/${driveId}/stages/${stage2}/results`).set(bearer(recruiterTok)).send({ results: [{ applicationId: app1, outcome: 'PASSED' }] })).status).toBe(403);

    expect((await api().post(`${base()}/drives/${driveId}/release`).set(bearer(admin)).send({ applicationIds: [app1], release: true })).status).toBe(200);
    view = await api().get(`/api/recruiter/${recruiterId}/drives/${driveId}`).set(bearer(recruiterTok));
    expect(view.body.candidates).toHaveLength(1);
    const cand = view.body.candidates[0];
    expect(cand.academics.cgpa).toBe(8.6);
    expect(cand.contact).toBeNull();
    expect(cand.skills).toBeNull();
    expect(cand.resumeAvailable).toBe(false);
    expect((await api().get(`/api/recruiter/${recruiterId}/drives/${driveId}/applications/${app1}/resume`).set(bearer(recruiterTok))).status).toBe(403);

    // Staff notes on round 2 are not shown to the recruiter, and a recruiter outcome doesn't wipe them
    expect((await api().post(`${base()}/drives/${driveId}/stages/${stage2}/results`).set(bearer(admin)).send({ results: [{ applicationId: app1, outcome: 'ON_HOLD', score: 7, remarks: 'Staff note: check references' }] })).status).toBe(200);
    view = await api().get(`/api/recruiter/${recruiterId}/drives/${driveId}`).set(bearer(recruiterTok));
    expect(JSON.stringify(view.body)).not.toContain('Staff note');
    expect(JSON.stringify(view.body)).not.toContain('borderline');
    expect((await api().post(`/api/recruiter/${recruiterId}/drives/${driveId}/stages/${stage2}/results`).set(bearer(recruiterTok)).send({ results: [{ applicationId: app1, outcome: 'PASSED' }] })).status).toBe(200);
    const staffView = await api().get(`${base()}/drives/${driveId}/applications`).query({ stageId: stage2 }).set(bearer(admin));
    const r2 = staffView.body.items[0].results.find((r: { stageId: string }) => r.stageId === stage2);
    expect(r2).toMatchObject({ outcome: 'PASSED', score: 7, remarks: 'Staff note: check references', decidedByKind: 'RECRUITER' });
    // Publishing stays with the placement office
    const pub = await api().post(`${base()}/drives/${driveId}/stages/${stage2}/publish`).set(bearer(admin));
    expect(pub.body.selected).toBe(1);

    // A drive of another company is invisible to this recruiter
    const otherDrive = await api().post(`${base()}/drives`).set(bearer(admin)).send({ companyId: company2Id, title: 'Analyst', description: 'Business analyst role, all branches.', stages: [{ name: 'Interview' }] });
    await api().post(`${base()}/drives/${otherDrive.body.id}/status`).set(bearer(admin)).send({ status: 'PUBLISHED' });
    expect((await api().get(`/api/recruiter/${recruiterId}/drives/${otherDrive.body.id}`).set(bearer(recruiterTok))).status).toBe(404);

    // Proposals: academic requirements are fine; internal references are not
    const badProp = await api().post(`/api/recruiter/${recruiterId}/drives`).set(bearer(recruiterTok)).send({ title: 'SDE Intern', description: 'Summer internship in platform team.', employmentType: 'INTERNSHIP', stages: [{ name: 'Test' }], eligibilityRules: [{ type: 'DEPARTMENTS', departmentIds: [cse.id] }] });
    expect(badProp.status).toBe(400);
    const prop = await api().post(`/api/recruiter/${recruiterId}/drives`).set(bearer(recruiterTok)).send({ title: 'SDE Intern', description: 'Summer internship in platform team.', employmentType: 'INTERNSHIP', stages: [{ name: 'Test' }], eligibilityRules: [{ type: 'MIN_CGPA', value: 7.5 }] });
    expect(prop.status).toBe(201);
    expect((await prisma.placementDrive.findUniqueOrThrow({ where: { id: prop.body.id } })).status).toBe('PROPOSED');

    // Suspension cuts access immediately
    await api().patch(`${base()}/recruiters/${recruiterId}`).set(bearer(admin)).send({ status: 'SUSPENDED' });
    expect((await api().get(`/api/recruiter/${recruiterId}`).set(bearer(recruiterTok))).status).toBe(403);
    await api().patch(`${base()}/recruiters/${recruiterId}`).set(bearer(admin)).send({ status: 'ACTIVE' });
  });

  it('offers: total offers vs unique placed students, scoped lists, student response', async () => {
    // Not selected → no drive offer
    expect((await api().post(`${base()}/offers`).set(bearer(admin)).send({ membershipId: S.low!.membershipId, driveId, title: 'SDE' })).status).toBe(409);
    const o1 = await api().post(`${base()}/offers`).set(bearer(admin)).send({ membershipId: S.top!.membershipId, driveId, title: 'Software Engineer', ctcLpa: 12 });
    expect(o1.status).toBe(201);
    expect((await api().post(`${base()}/offers`).set(bearer(admin)).send({ membershipId: S.top!.membershipId, driveId, title: 'Again' })).status).toBe(409);
    // Without a drive it must be marked off-campus
    expect((await api().post(`${base()}/offers`).set(bearer(admin)).send({ membershipId: S.top!.membershipId, companyId: company2Id, title: 'Analyst' })).status).toBe(400);
    const o2 = await api().post(`${base()}/offers`).set(bearer(admin)).send({ membershipId: S.top!.membershipId, companyId: company2Id, title: 'Analyst', ctcLpa: 7, isOffCampus: true });
    expect(o2.status).toBe(201);

    let stats = await api().get(`${base()}/placements/stats`).set(bearer(admin));
    expect(stats.body.totalOffers).toBe(2);
    expect(stats.body).toMatchObject({ offeredStudents: 1, uniquePlaced: 0 }); // offered is not placed

    // HOD of Mechanical sees none of the CSE offers
    expect((await api().get(`${base()}/offers`).set(bearer(hodMe))).body.total).toBe(0);
    expect((await api().get(`${base()}/offers`).set(bearer(admin))).body.total).toBe(2);

    // Student declines the off-campus offer → it no longer counts
    expect((await api().post(`${base()}/my-offers/${o2.body.id}/respond`).set(bearer(S.top!.token)).send({ decision: 'DECLINE' })).status).toBe(200);
    expect((await api().post(`${base()}/my-offers/${o2.body.id}/respond`).set(bearer(S.top!.token)).send({ decision: 'ACCEPT' })).status).toBe(409);
    // Another student cannot respond to it
    expect((await api().post(`${base()}/my-offers/${o1.body.id}/respond`).set(bearer(S.low!.token)).send({ decision: 'ACCEPT' })).status).toBe(404);
    stats = await api().get(`${base()}/placements/stats`).set(bearer(admin));
    expect(stats.body.totalOffers).toBe(1);
    expect(stats.body).toMatchObject({ offeredStudents: 1, uniquePlaced: 0 });

    const recruiterOffers = await api().get(`/api/recruiter/${recruiterId}/offers`).set(bearer(recruiterTok));
    expect(recruiterOffers.body.items).toHaveLength(1);
    expect(recruiterOffers.body.items[0].candidate).toBe('Student top');
  });

  it('placement policy is applied on top of drive rules', async () => {
    expect((await api().put(`${base()}/placements/policy`).set(bearer(admin)).send({ rules: [{ type: 'NO_ACCEPTED_OFFER' }] })).status).toBe(200);
    const mine = (await prisma.offer.findFirstOrThrow({ where: { membershipId: S.top!.membershipId, status: 'EXTENDED' } })).id;
    await api().post(`${base()}/my-offers/${mine}/respond`).set(bearer(S.top!.token)).send({ decision: 'ACCEPT' });
    const d = await api().post(`${base()}/drives`).set(bearer(admin)).send({ companyId: company2Id, title: 'Data Engineer', description: 'Data platform role for final-year students.', resumeRequired: false, stages: [{ name: 'Interview' }] });
    await api().post(`${base()}/drives/${d.body.id}/status`).set(bearer(admin)).send({ status: 'PUBLISHED' });
    const opp = await api().get(`${base()}/opportunities/${d.body.id}`).set(bearer(S.top!.token));
    expect(opp.body.eligibility.eligible).toBe(false);
    expect(opp.body.eligibility.checks[0].source).toBe('POLICY');
    // A drive may bypass the policy explicitly
    await api().patch(`${base()}/drives/${d.body.id}`).set(bearer(admin)).send({ bypassPolicy: true });
    expect((await api().get(`${base()}/opportunities/${d.body.id}`).set(bearer(S.top!.token))).body.eligibility.eligible).toBe(true);
  });
});
