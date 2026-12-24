/**
 * Every kind of person against the same set of endpoints. The matrix is printed, and the rules that
 * must never break are asserted: nobody outside a college reaches its staff screens, students never
 * reach staff screens, and a company only ever reaches its own account.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

type Persona = 'anonymous' | 'outsider' | 'superAdmin' | 'orgAdmin' | 'tpoOfficer' | 'deptCoordinator' | 'hod' | 'mentor' | 'student' | 'alumni' | 'company' | 'rivalCompany' | 'otherCollegeCompany';
const STAFF: Persona[] = ['orgAdmin', 'tpoOfficer', 'deptCoordinator', 'hod', 'mentor'];
const NOT_STAFF: Persona[] = ['anonymous', 'outsider', 'student', 'alumni', 'company', 'rivalCompany', 'otherCollegeCompany'];

describe.skipIf(!hasDb)('persona matrix', () => {
  const token: Partial<Record<Persona, string>> = {};
  let o: string, d: string, rid: string, memberId: string;

  const endpoints = (): { name: string; url: string; staffOnly?: boolean; companyOnly?: boolean; studentOnly?: boolean; admin?: boolean }[] => [
    { name: 'platform stats', url: '/api/platform/stats', admin: true },
    { name: 'roles', url: `/api/orgs/${o}/roles`, staffOnly: true },
    { name: 'companies', url: `/api/orgs/${o}/companies`, staffOnly: true },
    { name: 'drives', url: `/api/orgs/${o}/drives`, staffOnly: true },
    { name: 'drive applicants', url: `/api/orgs/${o}/drives/${d}/applications`, staffOnly: true },
    { name: 'placement stats', url: `/api/orgs/${o}/placements/stats`, staffOnly: true },
    { name: 'analytics', url: `/api/orgs/${o}/analytics`, staffOnly: true },
    { name: 'member record', url: `/api/orgs/${o}/members/${memberId}`, staffOnly: true },
    { name: 'office offers', url: `/api/orgs/${o}/offers`, staffOnly: true },
    { name: 'add-on settings', url: `/api/orgs/${o}/company-drive/settings`, staffOnly: true },
    { name: 'campus visits (office)', url: `/api/orgs/${o}/company-drive/visits`, staffOnly: true },
    { name: 'opportunities', url: `/api/orgs/${o}/opportunities`, studentOnly: true },
    { name: 'my offers', url: `/api/orgs/${o}/my-offers`, studentOnly: true },
    { name: 'company console', url: `/api/recruiter/${rid}/company-drive`, companyOnly: true },
    { name: 'company offers', url: `/api/recruiter/${rid}/company-drive/drives/${d}/offers`, companyOnly: true },
    { name: 'company visits', url: `/api/recruiter/${rid}/company-drive/visits`, companyOnly: true },
  ];

  beforeAll(async () => {
    await resetDb();
    o = (await createOrg('Persona College')).id;
    const other = (await createOrg('Other College')).id;
    const make = async (p: Persona, roles: { key: string; scopeType?: 'ORGANIZATION' | 'DEPARTMENT' | 'OWN' | 'ASSIGNED'; departmentIds?: string[] }[], opts: { userType?: 'STUDENT_ALUMNI' } = {}) => {
      const u = await createUser({ fullName: p });
      const m = await addMember(o, u.id, roles, opts);
      token[p] = await login(u.email);
      return m;
    };
    const dept = await prisma.department.create({ data: { organizationId: o, name: 'Computer Science', code: 'CSE' } });
    await make('orgAdmin', [{ key: 'ORGANIZATION_ADMIN' }]);
    await make('tpoOfficer', [{ key: 'TPO_OFFICER' }]);
    await make('deptCoordinator', [{ key: 'PLACEMENT_COORDINATOR', scopeType: 'DEPARTMENT', departmentIds: [dept.id] }]);
    await make('hod', [{ key: 'DEPARTMENT_HOD', scopeType: 'DEPARTMENT', departmentIds: [dept.id] }]);
    await make('mentor', [{ key: 'MENTOR', scopeType: 'ASSIGNED' }]);
    memberId = (await make('student', [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' })).id;
    await make('alumni', [{ key: 'ALUMNI', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    token.outsider = await login((await createUser()).email);
    const admin = await createUser({ platformAdmin: true });
    token.superAdmin = await login(admin.email);

    const company = async (org: string, name: string, person: Persona) => {
      const c = await prisma.company.create({ data: { organizationId: org, name, normalizedName: name } });
      const u = await createUser();
      const r = await prisma.recruiter.create({ data: { organizationId: org, companyId: c.id, userId: u.id } });
      token[person] = await login(u.email);
      return { c, rid: r.id };
    };
    const acme = await company(o, 'acme', 'company');
    rid = acme.rid;
    await company(o, 'beta', 'rivalCompany');
    await company(other, 'gamma', 'otherCollegeCompany');
    const drive = await prisma.placementDrive.create({ data: { organizationId: o, companyId: acme.c.id, title: 'Engineer', description: 'A role for graduates of this college.', status: 'PUBLISHED' } });
    d = drive.id;
    await prisma.driveDelegation.create({ data: { driveId: d, organizationId: o, grantedById: 'seed' } });
    for (const org of [o, other]) await prisma.companyDriveSetting.create({ data: { organizationId: org, enabled: true } });
  });

  it('prints the matrix and holds the hard rules', async () => {
    const people = Object.keys(token).concat('anonymous') as Persona[];
    const rows: string[] = [];
    const header = 'endpoint'.padEnd(24) + people.map((p) => p.slice(0, 9).padEnd(10)).join('');
    for (const e of endpoints()) {
      const cells: string[] = [];
      for (const p of people) {
        const res = await api().get(e.url).set(p === 'anonymous' ? {} : bearer(token[p]!));
        const ok = res.status >= 200 && res.status < 300;
        cells.push((ok ? 'allowed' : String(res.status)).padEnd(10));

        if (e.admin) expect(ok, `${p} on ${e.name}`).toBe(p === 'superAdmin');
        if (e.staffOnly && NOT_STAFF.includes(p)) expect(ok, `${p} must not reach ${e.name}`).toBe(false);
        if (e.studentOnly && !['student', 'alumni'].includes(p)) expect(ok && !['superAdmin'].includes(p) && !STAFF.includes(p), `${p} must not reach ${e.name}`).toBe(false);
        // Every company page belongs to one account. Another company, even one in the same college, is refused.
        if (e.companyOnly) expect(ok, `${p} on ${e.name}`).toBe(p === 'company');
      }
      rows.push(e.name.padEnd(24) + cells.join(''));
    }
    console.log(`\n${header}\n${rows.join('\n')}\n`);
  });
});
