import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('company candidate list paging', () => {
  let rid: string, driveId: string, stageId: string, token: string;
  const url = (q = '') => `/api/recruiter/${rid}/drives/${driveId}${q}`;

  beforeAll(async () => {
    await resetDb();
    const org = await createOrg('Paging College');
    const company = await prisma.company.create({ data: { organizationId: org.id, name: 'Acme', normalizedName: 'acme' } });
    const u = await createUser();
    rid = (await prisma.recruiter.create({ data: { organizationId: org.id, companyId: company.id, userId: u.id } })).id;
    token = await login(u.email);
    const drive = await prisma.placementDrive.create({ data: { organizationId: org.id, companyId: company.id, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED', stages: { create: [{ name: 'Screen', kind: 'OTHER', position: 0 }] } }, include: { stages: true } });
    driveId = drive.id; stageId = drive.stages[0]!.id;
    for (let i = 0; i < 7; i++) {
      const s = await createUser({ fullName: `Student ${String.fromCharCode(65 + i)}` });
      const m = await addMember(org.id, s.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      await prisma.driveApplication.create({ data: { organizationId: org.id, driveId, membershipId: m.id, status: i < 5 ? 'IN_PROCESS' : 'SELECTED', currentStageId: i < 5 ? stageId : null, eligibilitySnapshot: {}, releasedToRecruiterAt: i === 6 ? null : new Date() } });
    }
  });

  it('pages in name order without repeats, and counts the released ones only', async () => {
    const one = (await api().get(url('?page=1&pageSize=4')).set(bearer(token))).body;
    const two = (await api().get(url('?page=2&pageSize=4')).set(bearer(token))).body;
    expect(one).toMatchObject({ total: 6, totalShared: 6, page: 1, pageSize: 4 });
    expect(one.candidates.map((c: { fullName: string }) => c.fullName)).toEqual(['Student A', 'Student B', 'Student C', 'Student D']);
    expect(two.candidates.map((c: { fullName: string }) => c.fullName)).toEqual(['Student E', 'Student F']);
  });

  it('filters by round and by name on the server', async () => {
    const round = (await api().get(url(`?stageId=${stageId}`)).set(bearer(token))).body;
    expect(round).toMatchObject({ total: 5, totalShared: 6 });
    const named = (await api().get(url('?q=student c')).set(bearer(token))).body;
    expect(named.candidates.map((c: { fullName: string }) => c.fullName)).toEqual(['Student C']);
  });

  it('returns everything small by default and refuses absurd page sizes', async () => {
    expect((await api().get(url()).set(bearer(token))).body.candidates).toHaveLength(6);
    expect((await api().get(url('?pageSize=100000')).set(bearer(token))).status).toBe(400);
  });
});
