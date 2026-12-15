import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const pdf = Buffer.from('%PDF-1.4\nSECRET-LETTER\n%%EOF');

describe.skipIf(!hasDb)('company drive add-on: offers', () => {
  let orgId: string, driveId: string, admin: string, company: string, rival: string, rid: string, rivalRid: string, proposalId: string;
  const S: Record<string, { token: string; applicationId: string }> = {};
  const office = () => `/api/orgs/${orgId}/company-drive/drives/${driveId}/offers`;
  const portal = (r = rid) => `/api/recruiter/${r}/company-drive/drives/${driveId}/offers`;
  const offer = (k: string) => ({ applicationId: S[k]!.applicationId, title: 'Engineer', ctcLpa: 12, location: 'Pune' });
  const upload = (body: Buffer, token = company) => api().put(`${portal()}/${proposalId}/letter`).set(bearer(token)).set('content-type', 'application/pdf').send(body);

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
    const d = await prisma.placementDrive.create({ data: { organizationId: orgId, companyId: acme.companyId, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED' } });
    driveId = d.id;
    for (const [k, status, released] of [['won', 'SELECTED', true], ['waiting', 'IN_PROCESS', true], ['hidden', 'SELECTED', false]] as const) {
      const u = await createUser({ fullName: `Student ${k}` });
      const m = await addMember(orgId, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
      const app = await prisma.driveApplication.create({ data: { organizationId: orgId, driveId, membershipId: m.id, status, eligibilitySnapshot: {}, releasedToRecruiterAt: released ? new Date() : null } });
      S[k] = { token: await login(u.email), applicationId: app.id };
    }
    await prisma.companyDriveSetting.create({ data: { organizationId: orgId, enabled: true } });
  });

  it('is open only to the granted company, for its own selected and released candidates', async () => {
    expect((await api().get(portal()).set(bearer(company))).status).toBe(403);
    await api().put(`/api/orgs/${orgId}/company-drive/drives/${driveId}/delegation`).set(bearer(admin)).send({ granted: true });
    expect((await api().get(portal(rivalRid)).set(bearer(rival))).status).toBe(404);
    const list = (await api().get(portal()).set(bearer(company))).body.candidates;
    expect(list.map((c: { name: string }) => c.name)).toEqual(['Student won']);
    expect((await api().post(portal()).set(bearer(company)).send(offer('waiting'))).status).toBe(409);
    expect((await api().post(portal()).set(bearer(company)).send(offer('hidden'))).status).toBe(404);
  });

  it('shows the student nothing until the office records it', async () => {
    const res = await api().post(portal()).set(bearer(company)).send(offer('won'));
    expect(res.status).toBe(201);
    proposalId = res.body.id;
    expect((await api().post(portal()).set(bearer(company)).send(offer('won'))).status).toBe(409);
    expect((await upload(Buffer.from('<html>not a pdf</html>'))).status).toBe(400);
    expect((await upload(pdf)).status).toBe(200);
    expect(await prisma.offer.count()).toBe(0);
    expect((await api().get(`/api/orgs/${orgId}/my-offers`).set(bearer(S.won!.token))).body.items).toHaveLength(0);
    const file = await prisma.fileAsset.findFirstOrThrow();
    expect((await api().get(`/api/orgs/${orgId}/files/${file.id}/download`).set(bearer(S.won!.token))).status).toBe(404);
  });

  it('lets only the office decide, and records it through the normal offer', async () => {
    expect((await api().get(office()).set(bearer(S.won!.token))).status).toBe(403);
    expect((await api().get(office()).set(bearer(admin))).body.items[0]).toMatchObject({ name: 'Student won', status: 'PENDING', hasLetter: true });
    expect((await api().get(`${office()}/${proposalId}/letter`).set(bearer(admin))).status).toBe(200);
    expect((await api().post(`${office()}/${proposalId}/decision`).set(bearer(admin)).send({ approve: false })).status).toBe(400);
    expect((await api().post(`${office()}/${proposalId}/decision`).set(bearer(admin)).send({ approve: true })).status).toBe(200);
    expect((await api().post(`${office()}/${proposalId}/decision`).set(bearer(admin)).send({ approve: true })).status).toBe(409);
    expect(await prisma.offer.count()).toBe(1);
    const mine = (await api().get(`/api/orgs/${orgId}/my-offers`).set(bearer(S.won!.token))).body.items[0];
    expect(mine).toMatchObject({ title: 'Engineer', ctcLpa: 12, status: 'EXTENDED' });
    expect((await api().get(`/api/orgs/${orgId}/files/${mine.offerLetter.id}/download`).set(bearer(S.won!.token))).status).toBe(200);
  });

  it('lets the company follow the reply but not change a recorded offer', async () => {
    const id = (await prisma.offer.findFirstOrThrow()).id;
    await prisma.offer.update({ where: { id }, data: { notes: 'SECRET-OFFICE-NOTE' } });
    await api().post(`/api/orgs/${orgId}/my-offers/${id}/respond`).set(bearer(S.won!.token)).send({ decision: 'ACCEPT' });
    const seen = await api().get(portal()).set(bearer(company));
    expect(seen.body.candidates[0].offer.status).toBe('ACCEPTED');
    expect(JSON.stringify(seen.body)).not.toContain('SECRET-OFFICE-NOTE');
    expect((await api().delete(`${portal()}/${proposalId}`).set(bearer(company))).status).toBe(409);
    expect((await upload(pdf)).status).toBe(409);
    expect((await api().post(portal()).set(bearer(company)).send(offer('won'))).status).toBe(409);
  });

  it('returns a rejected offer with the reason and drops its letter', async () => {
    await prisma.driveApplication.update({ where: { id: S.waiting!.applicationId }, data: { status: 'SELECTED' } });
    proposalId = (await api().post(portal()).set(bearer(company)).send(offer('waiting'))).body.id;
    await upload(pdf);
    const before = await prisma.fileAsset.count();
    expect((await api().post(`${office()}/${proposalId}/decision`).set(bearer(admin)).send({ approve: false, note: 'CTC does not match' })).status).toBe(200);
    expect(await prisma.fileAsset.count()).toBe(before - 1);
    const row = (await api().get(portal()).set(bearer(company))).body.candidates.find((c: { name: string }) => c.name === 'Student waiting');
    expect(row.proposal).toMatchObject({ status: 'REJECTED', decisionNote: 'CTC does not match', hasLetter: false });
    expect(await prisma.offer.count()).toBe(1);
  });

  it('removes the letter when a waiting offer is withdrawn', async () => {
    proposalId = (await api().post(portal()).set(bearer(company)).send(offer('waiting'))).body.id;
    await upload(pdf);
    const before = await prisma.fileAsset.count();
    expect((await api().delete(`${portal()}/${proposalId}`).set(bearer(company))).status).toBe(200);
    expect(await prisma.fileAsset.count()).toBe(before - 1);
  });
});
