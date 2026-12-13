import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, lastTokenFor, login, PASSWORD, resetDb } from './helpers.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe.skipIf(!hasDb)('Phase 2: students, résumés, verification, import, alumni', () => {
  let org: { id: string };
  let otherOrg: { id: string };
  let cse: { id: string }, mech: { id: string };
  let batch: { id: string };
  let admin: string, hodCse: string, hodMech: string, mentorTok: string, otherAdmin: string;
  let mentorMembershipId: string;
  let stu: { token: string; membershipId: string; email: string };
  let stu2: { token: string; membershipId: string };
  const base = () => `/api/orgs/${org.id}`;

  async function student(departmentId: string, batchId?: string) {
    const u = await createUser();
    const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId });
    if (batchId) await prisma.organizationMembership.update({ where: { id: m.id }, data: { batchId } });
    return { token: await login(u.email), membershipId: m.id, email: u.email };
  }

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Phase Two College');
    otherOrg = await createOrg('Other College');
    cse = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'Computer Science' } });
    mech = await prisma.department.create({ data: { organizationId: org.id, code: 'ME', name: 'Mechanical' } });
    batch = await prisma.batch.create({ data: { organizationId: org.id, departmentId: cse.id, name: 'CSE 2022-2026', startYear: 2022, graduationYear: 2026 } });

    const a = await createUser();
    await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    admin = await login(a.email);
    const h1 = await createUser();
    await addMember(org.id, h1.id, [{ key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [cse.id] }]);
    hodCse = await login(h1.email);
    const h2 = await createUser();
    await addMember(org.id, h2.id, [{ key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [mech.id] }]);
    hodMech = await login(h2.email);
    const mt = await createUser();
    mentorMembershipId = (await addMember(org.id, mt.id, [{ key: 'MENTOR', scopeType: 'ASSIGNED' }])).id;
    mentorTok = await login(mt.email);
    const oa = await createUser();
    await addMember(otherOrg.id, oa.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    otherAdmin = await login(oa.email);

    stu = await student(cse.id, batch.id);
    stu2 = await student(cse.id, batch.id);
  });

  it('student edits their profile; completeness follows', async () => {
    const r0 = await api().get(`${base()}/students/me`).set(bearer(stu.token));
    expect(r0.status).toBe(200);
    expect(r0.body.completeness.score).toBe(0);

    expect((await api().patch(`${base()}/students/me/basics`).set(bearer(stu.token)).send({ headline: 'Aspiring backend engineer', phone: '+91 98765 43210', linkedinUrl: 'https://linkedin.com/in/x' })).status).toBe(200);
    for (const name of ['TypeScript', 'PostgreSQL', 'Docker']) {
      expect((await api().post(`${base()}/students/me/sections/skills`).set(bearer(stu.token)).send({ name })).status).toBe(201);
    }
    // Duplicate skill → 409
    expect((await api().post(`${base()}/students/me/sections/skills`).set(bearer(stu.token)).send({ name: 'Docker' })).status).toBe(409);
    // Invalid date range → 400
    expect((await api().post(`${base()}/students/me/sections/projects`).set(bearer(stu.token)).send({ title: 'Placement portal', startDate: '2025-05-01', endDate: '2025-01-01' })).status).toBe(400);
    const p = await api().post(`${base()}/students/me/sections/projects`).set(bearer(stu.token)).send({ title: 'Placement portal', techStack: ['React'] });
    expect(p.status).toBe(201);
    expect(p.body.completeness).toBe(5 + 5 + 5 + 15 + 15);

    // Staff-only user types cannot use /students/me
    expect((await api().get(`${base()}/students/me`).set(bearer(admin))).status).toBe(403);
  });

  it('verification: submit → scoped review; student academic edits reset it', async () => {
    expect((await api().post(`${base()}/students/me/submit`).set(bearer(stu.token))).status).toBe(400); // needs CGPA
    expect((await api().patch(`${base()}/students/me/academics`).set(bearer(stu.token)).send({ cgpa: 11 })).status).toBe(400);
    expect((await api().patch(`${base()}/students/me/academics`).set(bearer(stu.token)).send({ cgpa: 8.4, tenthPercent: 91, twelfthPercent: 88 })).status).toBe(200);
    expect((await api().post(`${base()}/students/me/submit`).set(bearer(stu.token))).status).toBe(200);
    expect((await api().post(`${base()}/students/me/submit`).set(bearer(stu.token))).status).toBe(409);

    // Out-of-scope HOD cannot even see the student
    expect((await api().get(`${base()}/students/${stu.membershipId}`).set(bearer(hodMech))).status).toBe(404);
    expect((await api().post(`${base()}/students/${stu.membershipId}/verification`).set(bearer(hodMech)).send({ decision: 'VERIFY' })).status).toBe(404);
    // Another org's admin cannot see it either
    expect((await api().get(`/api/orgs/${org.id}/students/${stu.membershipId}`).set(bearer(otherAdmin))).status).toBe(404);
    // Request-changes needs an explanation
    expect((await api().post(`${base()}/students/${stu.membershipId}/verification`).set(bearer(hodCse)).send({ decision: 'REQUEST_CHANGES' })).status).toBe(400);

    const v = await api().post(`${base()}/students/${stu.membershipId}/verification`).set(bearer(hodCse)).send({ decision: 'VERIFY' });
    expect(v.status).toBe(200);
    expect(v.body.verificationStatus).toBe('VERIFIED');

    // Student changes CGPA → back to DRAFT, logged
    await api().patch(`${base()}/students/me/academics`).set(bearer(stu.token)).send({ cgpa: 9.1 });
    const after = await api().get(`${base()}/students/me`).set(bearer(stu.token));
    expect(after.body.profile.verificationStatus).toBe('DRAFT');
    const hist = await api().get(`${base()}/students/${stu.membershipId}/history`).set(bearer(hodCse));
    expect(hist.status).toBe(200);
    const actions = hist.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['RESET_VERIFICATION', 'VERIFY', 'SUBMIT']));
    // Staff edits are attributed to staff and do not reset verification state
    const staffEdit = hist.body.items.find((i: { action: string }) => i.action === 'VERIFY');
    expect(staffEdit.actorKind).toBe('STAFF');
  });

  it('staff list respects scope; ASSIGNED scope follows mentor assignments', async () => {
    const all = await api().get(`${base()}/students`).set(bearer(admin));
    expect(all.body.total).toBe(2);
    expect((await api().get(`${base()}/students`).set(bearer(hodMech))).body.total).toBe(0);

    expect((await api().get(`${base()}/students`).set(bearer(mentorTok))).body.total).toBe(0);
    expect((await api().get(`${base()}/students/${stu.membershipId}`).set(bearer(mentorTok))).status).toBe(404);
    // HOD (CSE) assigns the mentor to one CSE student
    const assign = await api().post(`${base()}/mentor-assignments`).set(bearer(hodCse)).send({ mentorMembershipId, menteeMembershipIds: [stu.membershipId] });
    expect(assign.body.results[0].status).toBe('ASSIGNED');
    // HOD (ME) cannot assign CSE students
    const denied = await api().post(`${base()}/mentor-assignments`).set(bearer(hodMech)).send({ mentorMembershipId, menteeMembershipIds: [stu2.membershipId] });
    expect(denied.body.results[0].status).toBe('SKIPPED');

    const mine = await api().get(`${base()}/students`).set(bearer(mentorTok));
    expect(mine.body.items.map((i: { membershipId: string }) => i.membershipId)).toEqual([stu.membershipId]);
    expect((await api().get(`${base()}/students/${stu.membershipId}`).set(bearer(mentorTok))).status).toBe(200);
    // Mentor can read but not edit (MENTOR lacks student.update)
    expect((await api().patch(`${base()}/students/${stu.membershipId}/basics`).set(bearer(mentorTok)).send({ headline: 'x' })).status).toBe(403);
  });

  let resumeFileId: string;
  it('résumés: PDF only, versioned, authorised downloads', async () => {
    const bad = await api().post(`${base()}/students/me/resumes`).set(bearer(stu.token)).set('Content-Type', 'application/pdf').send(Buffer.from('<html>not a pdf</html>'));
    expect(bad.status).toBe(400);
    const up = await api().post(`${base()}/students/me/resumes?label=SDE`).set(bearer(stu.token)).set('Content-Type', 'application/pdf').set('X-File-Name', encodeURIComponent('My Résumé.pdf')).send(PDF);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ version: 1, isPrimary: true });
    const up2 = await api().post(`${base()}/students/me/resumes`).set(bearer(stu.token)).set('Content-Type', 'application/pdf').send(PDF);
    expect(up2.body).toMatchObject({ version: 2, isPrimary: false });

    const prof = await api().get(`${base()}/students/me`).set(bearer(stu.token));
    const resumes = prof.body.profile.resumes;
    expect(resumes).toHaveLength(2);
    expect(JSON.stringify(prof.body)).not.toContain('storageKey');
    expect(JSON.stringify(prof.body)).not.toContain('shareTokenHash');
    resumeFileId = resumes.find((r: { version: number }) => r.version === 1).file.id;

    const own = await api().get(`${base()}/files/${resumeFileId}/download`).set(bearer(stu.token)).buffer(true);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toContain('application/pdf');
    expect(own.headers['cache-control']).toContain('no-store');
    expect((await api().get(`${base()}/files/${resumeFileId}/download`).set(bearer(hodCse))).status).toBe(200);
    expect((await api().get(`${base()}/files/${resumeFileId}/download`).set(bearer(stu2.token))).status).toBe(404);
    expect((await api().get(`${base()}/files/${resumeFileId}/download`).set(bearer(hodMech))).status).toBe(404);
    expect((await api().get(`/api/orgs/${otherOrg.id}/files/${resumeFileId}/download`).set(bearer(otherAdmin))).status).toBe(404);
  });

  it('share link exposes only chosen sections and can be revoked', async () => {
    const en = await api().put(`${base()}/students/me/share`).set(bearer(stu.token)).send({ sections: ['summary', 'skills'] });
    expect(en.status).toBe(200);
    const pub = await api().get(`/api/public/profiles/${en.body.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.headline).toBe('Aspiring backend engineer');
    expect(pub.body.skills).toHaveLength(3);
    expect(pub.body.projects).toBeNull();
    expect(pub.body.academics).toBeNull();
    const text = JSON.stringify(pub.body);
    expect(text).not.toContain('98765');
    expect(text).not.toContain(stu.email);
    // Staff cannot share on a student's behalf
    expect((await api().put(`${base()}/students/${stu.membershipId}/share`).set(bearer(admin)).send({ sections: ['skills'] })).status).toBe(403);
    expect((await api().delete(`${base()}/students/me/share`).set(bearer(stu.token))).status).toBe(204);
    expect((await api().get(`/api/public/profiles/${en.body.token}`)).status).toBe(404);
  });

  it('CSV import: dry run report, commit to invitations, spaced emails, roll number on accept', async () => {
    const csv = [
      'email,student_id,department,batch',
      'new.one@college.test,CSE22001,CSE,CSE 2022-2026',
      'new.two@college.test,CSE22002,CSE,',
      'bad-email,CSE22003,CSE,',
      'new.three@college.test,CSE22004,XYZ,',
      'new.one@college.test,CSE22005,CSE,',
      `${stu.email},CSE22006,CSE,`,
    ].join('\n');
    // HOD (ME) cannot import CSE rows
    const scoped = await api().post(`${base()}/students/import`).set(bearer(hodMech)).send({ csv, dryRun: true });
    expect(scoped.status).toBe(403); // HOD lacks student.create entirely

    const dry = await api().post(`${base()}/students/import`).set(bearer(admin)).send({ csv, dryRun: true });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ totalRows: 6, valid: 2, errors: 3, skipped: 1 });
    expect(await prisma.invitation.count({ where: { organizationId: org.id } })).toBe(0);

    const commit = await api().post(`${base()}/students/import`).set(bearer(admin)).send({ csv, dryRun: false, sendEmails: true, fileName: 'students.csv' });
    expect(commit.status).toBe(200);
    expect(commit.body.valid).toBe(2);
    const jobs = await prisma.backgroundJob.findMany({ where: { type: 'invitation.send' }, orderBy: { runAt: 'asc' } });
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.runAt.getTime() - jobs[0]!.runAt.getTime()).toBeGreaterThanOrEqual(1900);
    // No raw tokens stored in job payloads
    expect(JSON.stringify(jobs.map((j) => j.payload))).not.toMatch(/token/i);

    // Run the job handler directly and accept the emailed invitation
    const { sendQueuedInvitation } = await import('../src/modules/students/import.service.js');
    for (const j of jobs) await sendQueuedInvitation(j.payload);
    const token = lastTokenFor('new.one@college.test', '/invitations/');
    expect(token).toBeTruthy();
    const reg = await api().post('/api/auth/register').send({ fullName: 'New One', email: 'new.one@college.test', password: PASSWORD, acceptTerms: true, isAdult: true });
    const acc = await api().post(`/api/invitations/${token}/accept`).set(bearer(reg.body.accessToken));
    expect(acc.status).toBe(200);
    const m = await prisma.organizationMembership.findUniqueOrThrow({ where: { id: acc.body.membershipId }, include: { roles: { include: { role: true } } } });
    expect(m).toMatchObject({ studentId: 'CSE22001', departmentId: cse.id, batchId: batch.id, userType: 'STUDENT_ALUMNI' });
    expect(m.roles.map((r) => r.role.key)).toEqual(['STUDENT']);

    // Re-running the same file now skips both (member / pending invitation)
    const again = await api().post(`${base()}/students/import`).set(bearer(admin)).send({ csv, dryRun: true });
    expect(again.body.valid).toBe(0);
  });

  let alumni: { token: string; membershipId: string };
  it('transition to alumni: dry run, commit, idempotent, permissions swap', async () => {
    // HOD (ME) cannot transition CSE students
    const scoped = await api().post(`${base()}/students/transition`).set(bearer(hodMech)).send({ membershipIds: [stu2.membershipId], dryRun: true });
    expect(scoped.body.rows[0]).toMatchObject({ status: 'SKIPPED', reason: 'Outside your scope' });

    const dry = await api().post(`${base()}/students/transition`).set(bearer(hodCse)).send({ membershipIds: [stu2.membershipId], dryRun: true });
    expect(dry.body.ready).toBe(1);
    const go = await api().post(`${base()}/students/transition`).set(bearer(hodCse)).send({ membershipIds: [stu2.membershipId], dryRun: false });
    expect(go.body.transitioned).toBe(1);
    const again = await api().post(`${base()}/students/transition`).set(bearer(hodCse)).send({ membershipIds: [stu2.membershipId], dryRun: false });
    expect(again.body.rows[0]).toMatchObject({ status: 'SKIPPED', reason: 'Already an alumnus' });

    const ap = await prisma.alumniProfile.findUniqueOrThrow({ where: { membershipId: stu2.membershipId } });
    expect(ap.graduationYear).toBe(2026);
    alumni = stu2;
    // Alumni keep read access to their student profile but can no longer edit it
    expect((await api().get(`${base()}/students/me`).set(bearer(alumni.token))).status).toBe(200);
    expect((await api().patch(`${base()}/students/me/basics`).set(bearer(alumni.token)).send({ headline: 'x' })).status).toBe(403);
    const ctx = await api().get(`${base()}/me`).set(bearer(alumni.token));
    expect(ctx.body.roles).toEqual(['ALUMNI']);
    const history = await prisma.roleAssignmentAuditLog.findMany({ where: { targetMembershipId: stu2.membershipId } });
    expect(history.map((h) => h.action).sort()).toEqual(['ROLE_ASSIGNED', 'ROLE_REVOKED']);
  });

  it('alumni directory, mentorship and referrals', async () => {
    // Not visible as a mentor until opted in
    expect((await api().get(`${base()}/alumni/directory?mentorsOnly=true`).set(bearer(stu.token))).body.total).toBe(0);
    expect((await api().patch(`${base()}/alumni/me`).set(bearer(alumni.token)).send({ openToMentor: true, openToReferrals: true, currentCompany: 'Acme', mentorshipTopics: ['Backend'] })).status).toBe(200);
    const dir = await api().get(`${base()}/alumni/directory?mentorsOnly=true`).set(bearer(stu.token));
    expect(dir.body.total).toBe(1);
    expect(JSON.stringify(dir.body)).not.toContain('@');

    // Students cannot use alumni-only endpoints
    expect((await api().patch(`${base()}/alumni/me`).set(bearer(stu.token)).send({ bio: 'x' })).status).toBe(403);

    const mr = await api().post(`${base()}/alumni/mentorships`).set(bearer(stu.token)).send({ mentorMembershipId: alumni.membershipId, topic: 'Backend interviews', message: 'I would love guidance preparing for backend interviews.' });
    expect(mr.status).toBe(201);
    expect((await api().post(`${base()}/alumni/mentorships`).set(bearer(stu.token)).send({ mentorMembershipId: alumni.membershipId, topic: 'Again', message: 'Asking a second time for the same thing.' })).status).toBe(409);
    // Student can't respond to their own request
    expect((await api().post(`${base()}/alumni/mentorships/${mr.body.id}/respond`).set(bearer(stu.token)).send({ action: 'ACCEPT' })).status).toBe(403);
    let list = await api().get(`${base()}/alumni/mentorships`).set(bearer(stu.token));
    expect(list.body.asMentee[0].counterpartEmail).toBeNull();
    expect((await api().post(`${base()}/alumni/mentorships/${mr.body.id}/respond`).set(bearer(alumni.token)).send({ action: 'ACCEPT', note: 'Happy to help' })).status).toBe(200);
    list = await api().get(`${base()}/alumni/mentorships`).set(bearer(stu.token));
    expect(list.body.asMentee[0].status).toBe('ACCEPTED');
    expect(list.body.asMentee[0].counterpartEmail).toContain('@');

    // Referrals: alumnus posts, student requests with own résumé, poster downloads it
    expect((await api().post(`${base()}/alumni/referrals`).set(bearer(stu.token)).send({ company: 'Acme', title: 'SDE', description: 'Backend role on the payments team.' })).status).toBe(403);
    const ref = await api().post(`${base()}/alumni/referrals`).set(bearer(alumni.token)).send({ company: 'Acme', title: 'SDE I', description: 'Backend role on the payments team, 2026 grads.' });
    expect(ref.status).toBe(201);
    const myResume = await prisma.resume.findFirstOrThrow({ where: { fileId: resumeFileId } });
    const rq = await api().post(`${base()}/alumni/referrals/${ref.body.id}/requests`).set(bearer(stu.token)).send({ note: 'I have built two backend projects in TypeScript.', resumeId: myResume.id });
    expect(rq.status).toBe(201);
    // Before: the alumnus could not download that résumé; now they can (attached to their referral)
    expect((await api().get(`${base()}/files/${resumeFileId}/download`).set(bearer(alumni.token))).status).toBe(200);
    // A résumé of someone else can't be attached
    const otherResume = await api().post(`${base()}/alumni/referrals/${ref.body.id}/requests`).set(bearer(alumni.token)).send({ note: 'x'.repeat(25) });
    expect(otherResume.status).toBe(403); // alumni lack alumni.referral.request
    const detail = await api().get(`${base()}/alumni/referrals/${ref.body.id}`).set(bearer(alumni.token));
    expect(detail.body.requests).toHaveLength(1);
    // The student sees the referral but not other people's requests
    expect((await api().get(`${base()}/alumni/referrals/${ref.body.id}`).set(bearer(stu.token))).body.requests).toHaveLength(0);
    const dec = await api().post(`${base()}/alumni/referrals/${ref.body.id}/requests/${rq.body.id}/decision`).set(bearer(alumni.token)).send({ status: 'REFERRED' });
    expect(dec.status).toBe(200);
  });

  it('events: managers publish, capacity enforced, audience respected', async () => {
    expect((await api().post(`${base()}/alumni/events`).set(bearer(stu.token)).send({ title: 'Talk', description: 'A talk for everyone', startsAt: new Date(Date.now() + 86400000).toISOString() })).status).toBe(403);
    const ev = await api().post(`${base()}/alumni/events`).set(bearer(admin)).send({ title: 'Alumni talk', description: 'Careers in backend engineering', startsAt: new Date(Date.now() + 86400000).toISOString(), capacity: 1, audience: 'STUDENTS' });
    expect(ev.status).toBe(201);
    // Draft: not listed for students, cannot register
    expect((await api().get(`${base()}/alumni/events`).set(bearer(stu.token))).body.items).toHaveLength(0);
    expect((await api().post(`${base()}/alumni/events/${ev.body.id}/registration`).set(bearer(stu.token)).send({ register: true })).status).toBe(404);
    await api().patch(`${base()}/alumni/events/${ev.body.id}`).set(bearer(admin)).send({ status: 'PUBLISHED' });
    // Alumni excluded by audience
    expect((await api().post(`${base()}/alumni/events/${ev.body.id}/registration`).set(bearer(alumni.token)).send({ register: true })).status).toBe(403);
    expect((await api().post(`${base()}/alumni/events/${ev.body.id}/registration`).set(bearer(stu.token)).send({ register: true })).status).toBe(200);
    // Capacity 1: another student is refused
    const extra = await createUser();
    await addMember(org.id, extra.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    expect((await api().post(`${base()}/alumni/events/${ev.body.id}/registration`).set(bearer(await login(extra.email))).send({ register: true })).status).toBe(409);
    const regs = await api().get(`${base()}/alumni/events/${ev.body.id}/registrations`).set(bearer(admin));
    expect(regs.body.items).toHaveLength(1);
  });
});
