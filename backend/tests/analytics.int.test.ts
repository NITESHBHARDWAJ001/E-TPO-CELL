import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { csvCell, toCsv } from '../src/modules/analytics/export.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe('CSV safety', () => {
  it('neutralises spreadsheet formulas and quotes special characters', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('+1+1')).toBe(`'+1+1`);
    expect(csvCell('-2')).toBe(`'-2`);
    expect(csvCell(-2)).toBe('-2'); // real numbers stay numbers
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
    expect(toCsv({ key: 'k', title: 't', columns: ['A', 'B'], rows: [['x', 1]] })).toBe('﻿A,B\r\nx,1\r\n');
  });
});

describe.skipIf(!hasDb)('analytics', () => {
  let org: { id: string };
  let admin: string, hodCse: string, student: string, otherAdmin: string;
  let cseId: string, meId: string;
  const base = () => `/api/orgs/${org.id}`;

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Analytics College');
    const other = await createOrg('Other Analytics College');
    const cse = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'CS' } }); cseId = cse.id;
    const me = await prisma.department.create({ data: { organizationId: org.id, code: 'ME', name: 'Mech' } }); meId = me.id;
    const b = await prisma.batch.create({ data: { organizationId: org.id, name: 'Batch 2026', programme: 'B.Tech', startYear: 2022, graduationYear: 2026 } });
    const a = await createUser(); await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); admin = await login(a.email);
    const h = await createUser(); await addMember(org.id, h.id, [{ key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [cse.id] }]); hodCse = await login(h.email);
    const o = await createUser(); await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]); otherAdmin = await login(o.email);

    const company = await prisma.company.create({ data: { organizationId: org.id, name: '=HYPERLINK("http://evil.test")', normalizedName: 'evil' } });
    const mk = async (dept: string, withOffer?: number, skills: string[] = [], completeness = 50) => {
      const u = await createUser();
      const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: dept });
      await prisma.organizationMembership.update({ where: { id: m.id }, data: { batchId: b.id } });
      const p = await prisma.studentProfile.create({ data: { organizationId: org.id, membershipId: m.id, userId: u.id, completeness } });
      for (const s of skills) await prisma.studentSkill.create({ data: { profileId: p.id, name: s } });
      if (withOffer != null) await prisma.offer.create({ data: { organizationId: org.id, membershipId: m.id, companyId: company.id, title: 'SDE', ctcLpa: withOffer, status: 'ACCEPTED' } });
      return { token: await login(u.email), id: m.id };
    };
    student = (await mk(cse.id, 10, ['Python'], 80)).token;
    const two = await mk(cse.id, 6, ['Python', 'SQL']);
    await prisma.offer.create({ data: { organizationId: org.id, membershipId: two.id, companyId: company.id, title: 'Second', ctcLpa: 8, status: 'EXTENDED' } }); // same student, 2nd offer
    await mk(cse.id);
    await mk(me.id, 15, ['CAD']);
    await mk(me.id);
    await prisma.offer.create({ data: { organizationId: org.id, membershipId: two.id, companyId: company.id, title: 'Withdrawn', ctcLpa: 50, status: 'WITHDRAWN' } }); // not live: must not count
  });

  it('organisation view: offers and unique placed students are counted separately', async () => {
    const r = await api().get(`${base()}/analytics`).set(bearer(admin));
    expect(r.status).toBe(200);
    expect(r.body.level).toBe('ORGANIZATION');
    expect(r.body.placement).toMatchObject({ students: 5, uniquePlaced: 3, totalOffers: 4, multipleOfferStudents: 1, highestCtcLpa: 15 });
    expect(r.body.placement.placementRate).toBe(60);
    const dept = Object.fromEntries(r.body.placement.byDepartment.map((d: { name: string }) => [d.name, d]));
    expect(dept.CSE).toMatchObject({ students: 3, placed: 2, offers: 3 });
    expect(dept.ME).toMatchObject({ students: 2, placed: 1, offers: 1 });
    expect(r.body.readiness.topSkills[0]).toEqual({ name: 'python', students: 2 });
    expect(r.body.placement.byBatch).toEqual([{ name: 'Batch 2026', students: 5, placed: 3, offers: 4, rate: 60 }].map((x) => expect.objectContaining(x)));
    expect(r.body.employers).toBeTruthy();
    expect(r.body.placement.ctcBands.reduce((t: number, x: { offers: number }) => t + x.offers, 0)).toBe(3); // placed students, one pay figure each
  });

  it('department view only counts students in scope and hides organisation-wide employer data', async () => {
    const r = await api().get(`${base()}/analytics`).set(bearer(hodCse));
    expect(r.body.level).toBe('DEPARTMENT');
    expect(r.body.placement).toMatchObject({ students: 3, uniquePlaced: 2, totalOffers: 3 });
    expect(r.body.placement.byDepartment.map((d: { name: string }) => d.name)).toEqual(['CSE']);
    expect(r.body.readiness.topSkills.map((s: { name: string }) => s.name)).not.toContain('cad');
    expect(r.body.employers).toBeUndefined();
    // asking for another department's numbers through the filter still shows nothing outside scope
    const f = await api().get(`${base()}/analytics`).query({ departmentId: meId }).set(bearer(hodCse));
    expect(f.body.placement.students).toBe(0);
  });

  it('filters by department for the organisation view', async () => {
    const r = await api().get(`${base()}/analytics`).query({ departmentId: cseId }).set(bearer(admin));
    expect(r.body.placement.students).toBe(3);
  });

  it('is refused for students and invisible across organisations', async () => {
    expect((await api().get(`${base()}/analytics`).set(bearer(student))).status).toBe(403);
    expect((await api().get(`${base()}/analytics`).set(bearer(otherAdmin))).status).toBe(404);
  });

  it('CSV export: neutralises formulas, is audited, and respects scope', async () => {
    const r = await api().get(`${base()}/analytics/export`).query({ format: 'csv', table: 'recruiters' }).set(bearer(admin));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/recruiters-\d{4}-\d{2}-\d{2}\.csv/);
    expect(r.text).toContain(`"'=HYPERLINK(""http://evil.test"")"`);
    expect(r.text).not.toMatch(/(^|,)=HYPERLINK/m);
    const dept = await api().get(`${base()}/analytics/export`).query({ format: 'csv', table: 'departments' }).set(bearer(hodCse));
    expect(dept.text).toContain('CSE,3,3,2,3');
    expect(dept.text).not.toContain('ME,');
    expect((await api().get(`${base()}/analytics/export`).query({ format: 'csv', table: 'nope' }).set(bearer(admin))).status).toBe(404);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'analytics.exported' }, orderBy: { createdAt: 'asc' } });
    expect(log.metadata).toMatchObject({ format: 'csv', table: 'recruiters' });
  });

  it('PDF export returns a real PDF, even with non-Latin text in a company name', async () => {
    await prisma.company.updateMany({ where: { organizationId: org.id }, data: { name: 'テスト会社 Ltd' } });
    const r = await api().get(`${base()}/analytics/export`).query({ format: 'pdf' }).set(bearer(admin)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((r.body as Buffer).length).toBeGreaterThan(1500);
  });

  it('export needs the export permission, not just view', async () => {
    const u = await createUser();
    await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    expect((await api().get(`${base()}/analytics/export`).query({ format: 'csv' }).set(bearer(await login(u.email)))).status).toBe(403);
  });
});
