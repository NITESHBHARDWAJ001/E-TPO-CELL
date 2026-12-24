import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { runReminders } from '../src/services/reminders.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('announcements', () => {
  let org: { id: string };
  let admin: string, coordCse: string, student: string, studentMe: string, otherOrgAdmin: string;
  let cseId: string, meId: string, otherUserId: string;
  const base = () => `/api/orgs/${org.id}`;

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Announce College');
    const other = await createOrg('Other College');
    cseId = (await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'CS' } })).id;
    meId = (await prisma.department.create({ data: { organizationId: org.id, code: 'ME', name: 'Mech' } })).id;
    const a = await createUser(); await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const c = await createUser(); await addMember(org.id, c.id, [{ key: 'PLACEMENT_COORDINATOR', scopeType: 'DEPARTMENT', departmentIds: [cseId] }]); coordCse = await login(c.email);
    const s1 = await createUser(); await addMember(org.id, s1.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: cseId }); student = await login(s1.email);
    const s2 = await createUser(); otherUserId = s2.id; await addMember(org.id, s2.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: meId }); studentMe = await login(s2.email);
    const s3 = await createUser(); await addMember(org.id, s3.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: cseId });
    const o = await createUser(); await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]); otherOrgAdmin = await login(o.email);
  });

  it('students cannot send or preview; other organisations see nothing', async () => {
    const body = { targetType: 'ALL', refIds: [] };
    expect((await api().post(`${base()}/announcements/preview`).set(bearer(student)).send(body)).status).toBe(403);
    expect((await api().post(`${base()}/announcements`).set(bearer(student)).send({ ...body, title: 'Hi there', body: 'Hello all', expectedCount: 1 })).status).toBe(403);
    expect((await api().get(`${base()}/announcements`).set(bearer(otherOrgAdmin))).status).toBe(404);
  });

  it('a department coordinator only reaches their own department, and ALL means all in scope', async () => {
    const p = await api().post(`${base()}/announcements/preview`).set(bearer(coordCse)).send({ targetType: 'ALL', refIds: [] });
    expect(p.body.count).toBe(2); // two CSE students, not the ME one
    const out = await api().post(`${base()}/announcements/preview`).set(bearer(coordCse)).send({ targetType: 'DEPARTMENT', refIds: [meId] });
    expect(out.body.count ?? 0).toBe(0);
    expect((await api().post(`${base()}/announcements/preview`).set(bearer(admin)).send({ targetType: 'ALL', refIds: [] })).body.count).toBe(3);
    expect((await api().post(`${base()}/announcements/preview`).set(bearer(admin)).send({ targetType: 'DEPARTMENT', refIds: [] })).status).toBe(400);
  });

  it('send requires the previewed count, notifies exactly the audience, audits, and shows up for recipients only', async () => {
    const msg = { targetType: 'DEPARTMENT', refIds: [cseId], title: 'Resume workshop', body: 'Friday 4pm in the seminar hall.' };
    expect((await api().post(`${base()}/announcements`).set(bearer(coordCse)).send({ ...msg, expectedCount: 99 })).status).toBe(409);
    const ok = await api().post(`${base()}/announcements`).set(bearer(coordCse)).send({ ...msg, expectedCount: 2 });
    expect(ok.status).toBe(201);
    expect(ok.body.recipients).toBe(2);
    expect(await prisma.notification.count({ where: { type: 'announcement.new' } })).toBe(2);
    expect(await prisma.notification.count({ where: { type: 'announcement.new', userId: otherUserId } })).toBe(0);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'announcement.sent' } })).metadata).toMatchObject({ recipients: 2 });
    const mine = await api().get(`${base()}/announcements`).set(bearer(student));
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0].title).toBe('Resume workshop');
    expect((await api().get(`${base()}/announcements`).set(bearer(studentMe))).body.items).toHaveLength(0);
    expect((await api().get(`${base()}/announcements/sent`).set(bearer(coordCse))).body.items).toHaveLength(1);
  });

  it('limits how many announcements one person can send per day', async () => {
    const msg = { targetType: 'ALL', refIds: [], title: 'Notice', body: 'Another notice.', expectedCount: 2 };
    let last = 201;
    for (let i = 0; i < 10; i++) last = (await api().post(`${base()}/announcements`).set(bearer(coordCse)).send(msg)).status;
    expect(last).toBe(429);
  });
});

describe.skipIf(!hasDb)('automatic reminders', () => {
  it('sends interview, deadline and task reminders once each, and only to the right people', async () => {
    await resetDb();
    const org = await createOrg('Reminder College');
    const staff = await createUser(); await addMember(org.id, staff.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    const mkStudent = async () => { const u = await createUser(); const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' }); return { u, m }; };
    const s1 = await mkStudent(), s2 = await mkStudent();
    const company = await prisma.company.create({ data: { organizationId: org.id, name: 'Acme', normalizedName: 'acme' } });
    const now = new Date('2030-01-10T10:00:00Z');
    const at = (h: number) => new Date(now.getTime() + h * 3_600_000);
    const drive = await prisma.placementDrive.create({ data: { organizationId: org.id, companyId: company.id, title: 'SDE', description: 'd', status: 'PUBLISHED', applicationDeadline: at(10) } });
    const stage = await prisma.recruitmentStage.create({ data: { driveId: drive.id, position: 1, name: 'Technical round' } });
    const app = await prisma.driveApplication.create({ data: { organizationId: org.id, driveId: drive.id, membershipId: s1.m.id, eligibilitySnapshot: {} } });
    await prisma.interview.create({ data: { applicationId: app.id, stageId: stage.id, scheduledAt: at(0.5) } }); // within the hour
    // both students were told about the drive; only s2 has not applied
    for (const s of [s1, s2]) await prisma.notification.create({ data: { userId: s.u.id, organizationId: org.id, type: 'drive.published', title: 'New', link: `/app/org/${org.id}/opportunities/${drive.id}` } });
    const task = await prisma.task.create({ data: { organizationId: org.id, title: 'Mock test', dueAt: at(5), createdById: staff.id } });
    await prisma.taskAssignee.create({ data: { taskId: task.id, membershipId: s1.m.id, assignedById: staff.id } });
    await prisma.taskAssignee.create({ data: { taskId: task.id, membershipId: s2.m.id, assignedById: staff.id, status: 'COMPLETED' } });

    expect(await runReminders(now)).toEqual({ interviews: 1, deadlines: 1, tasks: 1, offers: 0 });
    const by = async (userId: string, type: string) => prisma.notification.count({ where: { userId, type } });
    expect(await by(s1.u.id, 'reminder.interview')).toBe(1);
    expect(await by(s2.u.id, 'reminder.interview')).toBe(0);
    expect(await by(s2.u.id, 'reminder.deadline')).toBe(1);
    expect(await by(s1.u.id, 'reminder.deadline')).toBe(0); // already applied
    expect(await by(s1.u.id, 'reminder.task')).toBe(1);
    expect(await by(s2.u.id, 'reminder.task')).toBe(0); // already completed

    expect(await runReminders(now)).toEqual({ interviews: 0, deadlines: 0, tasks: 0, offers: 0 }); // never twice
    expect(await runReminders(new Date(now.getTime() + 20 * 60_000))).toMatchObject({ interviews: 0 }); // still the same 1h window
    // a cancelled interview is not reminded
    await prisma.interview.updateMany({ data: { status: 'CANCELLED' } });
    await prisma.reminderLog.deleteMany();
    expect((await runReminders(now)).interviews).toBe(0);
  });
});
