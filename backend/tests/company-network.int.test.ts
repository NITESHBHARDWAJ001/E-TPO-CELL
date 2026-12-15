import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const drive = {
  title: 'Graduate Engineer', description: 'A role for graduates of these colleges.',
  stages: [{ name: 'Online test', kind: 'ASSESSMENT' }, { name: 'Interview', kind: 'TECHNICAL_INTERVIEW' }],
};
const test = {
  title: 'Aptitude', durationMinutes: 30, level: 'BASIC',
  opensAt: new Date(Date.now() + 3_600_000).toISOString(), closesAt: new Date(Date.now() + 7_200_000).toISOString(),
  questions: [
    { type: 'MCQ_SINGLE', prompt: 'Two plus two?', options: [{ text: '4', correct: true }, { text: '5', correct: false }], marks: 2 },
    { type: 'NUMERIC', prompt: 'Ten percent of 50?', value: 5 },
    { type: 'SHORT_TEXT', prompt: 'HTTP read method?', accepted: ['GET'] },
  ],
};

describe.skipIf(!hasDb)('company drive add-on: many colleges', () => {
  const C: Record<string, { orgId: string; admin: string; rid: string; driveId?: string }> = {};
  let company: string, outsider: string, outsiderRid: string, groupId: string;
  const net = '/api/company-network';
  const view = async (token = company) => (await api().get(net).set(bearer(token))).body;
  const testUrl = (k: string, stageId: string) => `/api/recruiter/${C[k]!.rid}/company-drive/drives/${C[k]!.driveId}/stages/${stageId}/test`;
  const stageOf = async (k: string) => (await prisma.recruitmentStage.findFirstOrThrow({ where: { driveId: C[k]!.driveId, position: 0 } })).id;
  const enable = (k: string) => prisma.companyDriveSetting.create({ data: { organizationId: C[k]!.orgId, enabled: true } });

  beforeAll(async () => {
    await resetDb();
    const user = await createUser({ fullName: 'Acme Recruiter' });
    const other = await createUser();
    for (const k of ['north', 'south', 'west']) {
      const orgId = (await createOrg(`${k} college`)).id;
      const a = await createUser(); await addMember(orgId, a.id, [{ key: 'ORGANIZATION_ADMIN' }]);
      const c = await prisma.company.create({ data: { organizationId: orgId, name: 'Acme', normalizedName: 'acme' } });
      const r = await prisma.recruiter.create({ data: { organizationId: orgId, companyId: c.id, userId: user.id } });
      C[k] = { orgId, admin: await login(a.email), rid: r.id };
      if (k === 'north') {
        const beta = await prisma.company.create({ data: { organizationId: orgId, name: 'Beta', normalizedName: 'beta' } });
        outsiderRid = (await prisma.recruiter.create({ data: { organizationId: orgId, companyId: beta.id, userId: other.id } })).id;
      }
    }
    company = await login(user.email);
    outsider = await login(other.email);
  });

  it('is absent until a college turns the add-on on, and lists only those that have', async () => {
    expect((await api().get(net).set(bearer(company))).status).toBe(404);
    await enable('north'); await enable('south');
    expect((await view()).colleges.map((c: { organizationName: string }) => c.organizationName).sort()).toEqual(['north college', 'south college']);
  });

  it('proposes one drive in several colleges, each still to be reviewed there', async () => {
    const send = (recruiterIds: string[]) => api().post(`${net}/drives`).set(bearer(company)).send({ recruiterIds, drive });
    expect((await send([C.north!.rid, C.west!.rid])).status).toBe(404);
    expect((await send([C.north!.rid, outsiderRid])).status).toBe(404);
    expect(await prisma.placementDrive.count()).toBe(0);
    const res = await send([C.north!.rid, C.south!.rid]);
    expect(res.status).toBe(201);
    groupId = res.body.id;
    for (const k of ['north', 'south']) {
      const d = await prisma.placementDrive.findFirstOrThrow({ where: { organizationId: C[k]!.orgId } });
      expect(d.status).toBe('PROPOSED');
      C[k]!.driveId = d.id;
    }
    expect((await view()).groups[0].drives).toHaveLength(2);
  });

  it('keeps a group private to its owner', async () => {
    expect((await view(outsider)).groups).toHaveLength(0);
    expect((await api().delete(`${net}/groups/${groupId}/drives/${C.north!.driveId}`).set(bearer(outsider))).status).toBe(404);
    expect((await api().post(`${net}/groups`).set(bearer(outsider)).send({ title: 'Mine', recruiterId: outsiderRid, driveId: C.north!.driveId })).status).toBe(404);
  });

  it('copies a test as a draft each college approves, only where access is granted', async () => {
    for (const k of ['north', 'south']) await prisma.placementDrive.update({ where: { id: C[k]!.driveId }, data: { status: 'PUBLISHED' } });
    const grant = (k: string) => api().put(`/api/orgs/${C[k]!.orgId}/company-drive/drives/${C[k]!.driveId}/delegation`).set(bearer(C[k]!.admin)).send({ granted: true });
    await grant('north');
    const stageId = await stageOf('north');
    expect((await api().put(testUrl('north', stageId)).set(bearer(company)).send(test)).status).toBe(200);
    const copy = (replace = false) => api().post(`${net}/groups/${groupId}/copy-test`).set(bearer(company)).send({ driveId: C.north!.driveId, stageId, replace });

    const refused = (await copy()).body.results;
    expect(refused).toMatchObject([{ organizationName: 'south college', copied: false }]);
    expect(await prisma.companyTest.count()).toBe(1);

    await grant('south');
    expect((await copy()).body.results).toMatchObject([{ copied: true }]);
    const [a, b] = await Promise.all([C.north!, C.south!].map((c) => prisma.companyTest.findFirstOrThrow({ where: { driveId: c.driveId } })));
    expect(b).toMatchObject({ status: 'DRAFT', organizationId: C.south!.orgId, title: 'Aptitude', durationMinutes: 30 });
    type Q = { prompt: string; marks: number; answer: { optionIds?: string[]; value?: number; accepted?: string[] }; options: { id: string; text: string }[] };
    const read = (t: typeof a) => (t!.questions as unknown as Q[]).map((q) => [q.prompt, q.marks, q.answer.value, q.answer.accepted, q.options.filter((o) => q.answer.optionIds?.includes(o.id)).map((o) => o.text)]);
    expect(read(b!)).toEqual(read(a!));
    expect((await copy()).body.results).toMatchObject([{ copied: false, reason: 'That round already has a test' }]);
    expect((await copy(true)).body.results).toMatchObject([{ copied: true }]);
    const seen = (await view()).groups[0].drives.map((d: { stages: { test: { status: string } | null }[] }) => d.stages[0]!.test?.status);
    expect(seen).toEqual(['DRAFT', 'DRAFT']);
  });

  it('drops a college the person can no longer reach, without touching its drive', async () => {
    await prisma.recruiter.update({ where: { id: C.south!.rid }, data: { status: 'REVOKED' } });
    const v = await view();
    expect(v.groups[0].drives.map((d: { organizationName: string }) => d.organizationName)).toEqual(['north college']);
    expect(await prisma.placementDrive.count()).toBe(2);
  });

  it('ungroups and regroups drives', async () => {
    await api().delete(`${net}/groups/${groupId}/drives/${C.north!.driveId}`).set(bearer(company)).expect(200);
    expect((await view()).others.map((d: { id: string }) => d.id)).toContain(C.north!.driveId);
    const made = await api().post(`${net}/groups`).set(bearer(company)).send({ title: 'Autumn', recruiterId: C.north!.rid, driveId: C.north!.driveId });
    expect(made.status).toBe(201);
    expect((await api().post(`${net}/groups/${made.body.id}/drives`).set(bearer(company)).send({ recruiterId: C.north!.rid, driveId: C.north!.driveId })).status).toBe(409);
  });
});
