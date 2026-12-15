import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const at = (days: number, hour = 10) => {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

describe.skipIf(!hasDb)('company drive add-on: campus visits', () => {
  let orgId: string, otherOrg: string, admin: string, otherAdmin: string, coordinator: string;
  const C: Record<string, { token: string; rid: string; visitId?: string }> = {};
  const portal = (k: string) => `/api/recruiter/${C[k]!.rid}/company-drive/visits`;
  const office = (org = orgId) => `/api/orgs/${org}/company-drive/visits`;
  const ask = (k: string, preferred = [at(10), at(11)]) => api().post(portal(k)).set(bearer(C[k]!.token)).send({ purpose: 'PRESENTATION', preferred, durationMinutes: 120, visitors: 3, needs: 'SECRET-NEEDS projector' });
  const decide = (id: string, body: object, token = admin) => api().post(`${office()}/${id}/decision`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    orgId = (await createOrg('Test College')).id;
    otherOrg = (await createOrg('Other College')).id;
    const a = await createUser(); await addMember(orgId, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const b = await createUser(); await addMember(otherOrg, b.id, [{ key: 'ORGANIZATION_ADMIN' }]); otherAdmin = await login(b.email);
    const dept = await prisma.department.create({ data: { organizationId: orgId, name: 'Computer Science', code: 'CSE' } });
    const co = await createUser(); await addMember(orgId, co.id, [{ key: 'PLACEMENT_COORDINATOR', scopeType: 'DEPARTMENT', departmentIds: [dept.id] }]); coordinator = await login(co.email);
    for (const name of ['acme', 'beta']) {
      const c = await prisma.company.create({ data: { organizationId: orgId, name, normalizedName: name } });
      const u = await createUser();
      const r = await prisma.recruiter.create({ data: { organizationId: orgId, companyId: c.id, userId: u.id } });
      C[name] = { rid: r.id, token: await login(u.email) };
    }
  });

  it('is absent while the add-on is off', async () => {
    expect((await ask('acme')).status).toBe(404);
    expect((await api().get(office()).set(bearer(admin))).status).toBe(404);
    for (const id of [orgId, otherOrg]) await prisma.companyDriveSetting.create({ data: { organizationId: id, enabled: true } });
  });

  it('takes a request and keeps each company to its own', async () => {
    expect((await ask('acme', [at(-1)])).status).toBe(400);
    const res = await ask('acme');
    expect(res.status).toBe(201);
    C.acme!.visitId = res.body.id;
    C.beta!.visitId = (await ask('beta')).body.id;
    const seen = (await api().get(portal('beta')).set(bearer(C.beta!.token))).body;
    expect(seen.visits).toHaveLength(1);
    expect((await api().post(`${portal('beta')}/${C.acme!.visitId}/cancel`).set(bearer(C.beta!.token)).send({})).status).toBe(404);
    expect((await api().get(portal('acme')).set(bearer(C.beta!.token))).status).toBe(404);
  });

  it('lets only the central office of that college decide', async () => {
    const body = { action: 'confirm', startsAt: at(10), venue: 'Auditorium' };
    expect([403, 404]).toContain((await decide(C.acme!.visitId!, body, C.acme!.token)).status);
    expect((await decide(C.acme!.visitId!, body, coordinator)).status).toBe(403);
    expect((await api().post(`${office(otherOrg)}/${C.acme!.visitId}/decision`).set(bearer(otherAdmin)).send(body)).status).toBe(404);
    expect((await decide(C.acme!.visitId!, { ...body, startsAt: at(20) })).status).toBe(400);
    expect((await decide(C.acme!.visitId!, body)).status).toBe(200);
    expect((await decide(C.acme!.visitId!, body)).status).toBe(409);
  });

  it('refuses a double booking of a venue and shows others only as busy', async () => {
    expect((await decide(C.beta!.visitId!, { action: 'confirm', startsAt: at(10), venue: 'auditorium' })).status).toBe(409);
    const seen = (await api().get(portal('beta')).set(bearer(C.beta!.token))).body;
    expect(seen.calendar).toEqual([{ at: at(10), kind: 'BUSY', label: 'Another visit' }]);
    expect(JSON.stringify(seen)).not.toContain('acme');
    expect((await decide(C.beta!.visitId!, { action: 'confirm', startsAt: at(10), venue: 'Seminar hall' })).status).toBe(200);
  });

  it('suggests another time, which the company accepts', async () => {
    const id = (await ask('beta', [at(30)])).body.id;
    const accept = () => api().post(`${portal('beta')}/${id}/accept`).set(bearer(C.beta!.token)).send({});
    expect((await accept()).status).toBe(409);
    expect((await decide(id, { action: 'suggest', startsAt: at(31), venue: 'Auditorium' })).status).toBe(200);
    expect((await accept()).status).toBe(200);
    expect((await prisma.companyVisit.findUniqueOrThrow({ where: { id } })).status).toBe('CONFIRMED');
  });

  it('needs a reason to decline or to cancel a confirmed visit', async () => {
    const id = (await ask('acme', [at(40)])).body.id;
    expect((await decide(id, { action: 'decline' })).status).toBe(400);
    expect((await decide(id, { action: 'decline', note: 'Exams that week' })).status).toBe(200);
    const cancel = (note?: string) => api().post(`${portal('acme')}/${C.acme!.visitId}/cancel`).set(bearer(C.acme!.token)).send({ note });
    expect((await cancel()).status).toBe(400);
    expect((await cancel('Travel problem')).status).toBe(200);
    expect((await api().get(office()).set(bearer(admin))).body.calendar.map((c: { label: string }) => c.label)).not.toContain('acme visit · Auditorium');
  });
});
