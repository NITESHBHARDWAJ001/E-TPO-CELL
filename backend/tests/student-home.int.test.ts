/** Late eligibility notices and the student home page. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { tellNewlyEligible } from '../src/modules/placements/late-eligible.js';
import { runReminders } from '../src/services/reminders.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const H = 3_600_000;

describe.skipIf(!hasDb)('late eligibility and student home', () => {
  let org: string, company: string, drive: string, admin: string;
  type S = { token: string; id: string; userId: string };
  const s: Record<string, S> = {};
  const link = (d: string) => `/app/org/${org}/opportunities/${d}`;
  const told = (userId: string, d = drive) => prisma.notification.count({ where: { userId, type: 'drive.published', link: link(d) } });
  const home = async (t: string) => (await api().get(`/api/orgs/${org}/my-home`).set(bearer(t))).body;
  const mkDrive = (data: object) => prisma.placementDrive.create({ data: { organizationId: org, companyId: company, title: 'Role', description: 'd', status: 'PUBLISHED', publishedAt: new Date(), stages: { create: { position: 1, name: 'Aptitude test' } }, ...data } });

  beforeAll(async () => {
    await resetDb();
    org = (await createOrg('Home College')).id;
    company = (await prisma.company.create({ data: { organizationId: org, name: 'Acme', normalizedName: 'acme' } })).id;
    const a = await createUser(); await addMember(org, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    for (const [n, cgpa] of [['Asha', 8], ['Bala', 6], ['Chitra', 6]] as const) {
      const u = await createUser({ fullName: `${n} Kumar` });
      const m = await addMember(org, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      await prisma.studentProfile.create({ data: { organizationId: org, membershipId: m.id, userId: u.id, cgpa, completeness: 40 } });
      s[n] = { token: await login(u.email), id: m.id, userId: u.id };
    }
    const d = await mkDrive({ title: 'SDE', status: 'DRAFT', publishedAt: null, applicationDeadline: new Date(Date.now() + 20 * H), eligibilityRules: [{ type: 'MIN_CGPA', value: 7 }] });
    drive = d.id;
    const r = await api().post(`/api/orgs/${org}/drives/${drive}/status`).set(bearer(admin)).send({ status: 'PUBLISHED' });
    expect(r.status).toBe(200);
  });

  it('tells a student once when corrected marks make them eligible, and leaves everyone else alone', async () => {
    expect(await told(s.Asha!.userId)).toBe(1);
    expect(await tellNewlyEligible()).toBe(0); // Asha already knows; the others don't qualify
    await prisma.studentProfile.update({ where: { membershipId: s.Bala!.id }, data: { cgpa: 7.5 } });
    expect(await tellNewlyEligible()).toBe(1);
    expect(await tellNewlyEligible()).toBe(0);
    expect([await told(s.Asha!.userId), await told(s.Bala!.userId), await told(s.Chitra!.userId)]).toEqual([1, 1, 0]);
    // Still once if the notification itself is gone.
    await prisma.notification.deleteMany({ where: { userId: s.Bala!.userId } });
    expect(await tellNewlyEligible()).toBe(0);
  });

  it('covers relaxed criteria, and then the deadline reminder reaches them as well', async () => {
    await prisma.placementDrive.update({ where: { id: drive }, data: { eligibilityRules: [] } });
    expect(await tellNewlyEligible()).toBe(1);
    expect(await told(s.Chitra!.userId)).toBe(1);
    await runReminders();
    expect(await prisma.notification.count({ where: { userId: s.Chitra!.userId, type: 'reminder.deadline' } })).toBe(1);
  });

  it('says nothing about closed, past, unpublished or already joined drives, blocked students or suspended colleges', async () => {
    await mkDrive({ status: 'CLOSED' });
    await mkDrive({ applicationDeadline: new Date(Date.now() - H) });
    await mkDrive({ status: 'DRAFT', publishedAt: null });
    expect(await tellNewlyEligible()).toBe(0);
    const open = await mkDrive({ title: 'Open one' });
    await prisma.driveApplication.create({ data: { organizationId: org, driveId: open.id, membershipId: s.Asha!.id, status: 'WITHDRAWN', eligibilitySnapshot: {} } });
    await prisma.studentProfile.update({ where: { membershipId: s.Bala!.id }, data: { placementBlockedAt: new Date() } });
    await prisma.organization.update({ where: { id: org }, data: { status: 'SUSPENDED' } });
    expect(await tellNewlyEligible()).toBe(0);
    await prisma.organization.update({ where: { id: org }, data: { status: 'ACTIVE' } });
    // Two passes at the same moment still tell Chitra once.
    await Promise.all([tellNewlyEligible(), tellNewlyEligible()]);
    expect([await told(s.Asha!.userId, open.id), await told(s.Bala!.userId, open.id), await told(s.Chitra!.userId, open.id)]).toEqual([0, 0, 1]);
    await prisma.studentProfile.update({ where: { membershipId: s.Bala!.id }, data: { placementBlockedAt: null } });
    await prisma.placementDrive.delete({ where: { id: open.id } });
  });

  it('puts what needs an answer first, with the student’s own dates and drives', async () => {
    const before = await home(s.Asha!.token);
    expect(before.drives.map((d: { id: string }) => d.id)).toEqual([drive]);
    expect(before.todo.map((t: { id: string }) => t.id)).toEqual(['resume', 'verify']);

    const stage = await prisma.recruitmentStage.findFirstOrThrow({ where: { driveId: drive } });
    const app = await prisma.driveApplication.create({ data: { organizationId: org, driveId: drive, membershipId: s.Asha!.id, status: 'IN_PROCESS', currentStageId: stage.id, eligibilitySnapshot: {} } });
    await prisma.recruitmentStage.update({ where: { id: stage.id }, data: { scheduledAt: new Date(Date.now() + 5 * H), venue: 'Lab 2' } });
    await prisma.offer.create({ data: { organizationId: org, membershipId: s.Asha!.id, companyId: company, title: 'Analyst', replyBy: new Date(Date.now() + 2 * H) } });
    const task = await prisma.task.create({ data: { organizationId: org, title: 'Mock test', dueAt: new Date(Date.now() + H), createdById: (await prisma.user.findFirstOrThrow()).id } });
    await prisma.taskAssignee.create({ data: { taskId: task.id, membershipId: s.Asha!.id, assignedById: task.createdById } });

    let h = await home(s.Asha!.token);
    expect(h.todo.map((t: { kind: string }) => t.kind)).toEqual(['TASK', 'OFFER', 'PROFILE', 'PROFILE']);
    expect(h.coming).toMatchObject([{ kind: 'ROUND', detail: 'Lab 2' }]);
    expect(h.drives).toEqual([]); // applied, so it moved to applications
    expect(h.applications).toMatchObject([{ driveId: drive, stage: 'Aptitude test' }]);
    // A personal slot replaces the round's general time.
    await prisma.interview.create({ data: { applicationId: app.id, stageId: stage.id, scheduledAt: new Date(Date.now() + 6 * H), location: 'Room 4' } });
    h = await home(s.Asha!.token);
    expect(h.coming).toMatchObject([{ kind: 'INTERVIEW', detail: 'Room 4' }]);
    // The Open tab no longer lists it either; My applications does.
    const tab = async (t: string) => (await api().get(`/api/orgs/${org}/opportunities?tab=${t}`).set(bearer(s.Asha!.token))).body.items.map((x: { id: string }) => x.id);
    expect(await tab('open')).not.toContain(drive);
    expect(await tab('applied')).toContain(drive);

    const other = await home(s.Chitra!.token);
    expect([other.coming, other.applications, other.todo.filter((t: { kind: string }) => t.kind !== 'PROFILE')]).toEqual([[], [], []]);
  });

  it('works for alumni and stays closed to staff', async () => {
    const u = await createUser(); const m = await addMember(org, u.id, [{ key: 'ALUMNI', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    await prisma.mentorshipRequest.create({ data: { organizationId: org, mentorMembershipId: m.id, menteeMembershipId: s.Asha!.id, topic: 'CV', message: 'Please review' } });
    const h = await home(await login(u.email));
    expect(h.todo).toMatchObject([{ kind: 'MENTORING', title: '1 mentorship request to answer' }]);
    expect([h.drives, h.applications]).toEqual([[], []]);
    expect((await api().get(`/api/orgs/${org}/my-home`).set(bearer(admin))).status).toBe(403);
  });
});
