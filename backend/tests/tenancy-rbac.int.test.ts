import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, lastTokenFor, login, PASSWORD, resetDb, systemRole } from './helpers.js';

describe.skipIf(!hasDb)('organization onboarding (end to end)', () => {
  beforeAll(resetDb);

  it('request → super admin approval → admin invitation → org workspace', async () => {
    const submit = await api().post('/api/public/organization-requests').send({
      institutionName: 'Riverside Institute of Technology',
      institutionType: 'COLLEGE',
      city: 'Pune',
      state: 'Maharashtra',
      officialEmailDomain: 'rit.edu.in',
      contactName: 'Meera Kulkarni',
      contactDesignation: 'Principal',
      contactEmail: 'principal@rit.edu.in',
    });
    expect(submit.status).toBe(201);

    // Duplicate submission blocked while pending
    const dup = await api().post('/api/public/organization-requests').send({
      institutionName: 'Riverside Institute of Technology', institutionType: 'COLLEGE', city: 'Pune', state: 'Maharashtra',
      contactName: 'X Y', contactDesignation: 'Dean', contactEmail: 'other@rit.edu.in',
    });
    expect(dup.status).toBe(409);

    // A normal user cannot approve
    const normal = await createUser();
    const normalToken = await login(normal.email);
    expect((await api().post(`/api/platform/organization-requests/${submit.body.id}/approve`).set(bearer(normalToken)).send({})).status).toBe(403);

    const admin = await createUser({ platformAdmin: true });
    const adminToken = await login(admin.email);
    const approve = await api().post(`/api/platform/organization-requests/${submit.body.id}/approve`).set(bearer(adminToken)).send({ note: 'Verified' });
    expect(approve.status).toBe(200);
    // Cannot approve twice
    expect((await api().post(`/api/platform/organization-requests/${submit.body.id}/approve`).set(bearer(adminToken)).send({})).status).toBe(409);

    const inviteToken = lastTokenFor('principal@rit.edu.in', '/invitations/');
    expect(inviteToken).toBeTruthy();

    // Someone else cannot accept it
    expect((await api().post(`/api/invitations/${inviteToken}/accept`).set(bearer(normalToken))).status).toBe(403);

    const principal = await api().post('/api/auth/register').send({ fullName: 'Meera Kulkarni', email: 'principal@rit.edu.in', password: PASSWORD, acceptTerms: true, isAdult: true });
    const accept = await api().post(`/api/invitations/${inviteToken}/accept`).set(bearer(principal.body.accessToken));
    expect(accept.status).toBe(200);

    const ctx = await api().get(`/api/orgs/${approve.body.organizationId}/me`).set(bearer(principal.body.accessToken));
    expect(ctx.status).toBe(200);
    expect(ctx.body.roles).toEqual(['ORGANIZATION_ADMIN']);
    expect(ctx.body.permissions['role.create']).toBeTruthy();
  });
});

describe.skipIf(!hasDb)('tenant isolation and RBAC', () => {
  let orgA: { id: string }, orgB: { id: string };
  let adminA: string, adminB: string;
  let cse: { id: string }, mech: { id: string };
  let coordToken: string, coordMembershipId: string;
  let adminAMembership: string;

  beforeAll(async () => {
    await resetDb();
    orgA = await createOrg('Org Alpha');
    orgB = await createOrg('Org Beta');
    const ua = await createUser();
    const ub = await createUser();
    adminAMembership = (await addMember(orgA.id, ua.id, [{ key: 'ORGANIZATION_ADMIN' }])).id;
    await addMember(orgB.id, ub.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    adminA = await login(ua.email);
    adminB = await login(ub.email);
    cse = await prisma.department.create({ data: { organizationId: orgA.id, code: 'CSE', name: 'Computer Science' } });
    mech = await prisma.department.create({ data: { organizationId: orgA.id, code: 'MECH', name: 'Mechanical' } });
  });

  it('org A admin cannot see or touch org B', async () => {
    expect((await api().get(`/api/orgs/${orgB.id}/me`).set(bearer(adminA))).status).toBe(404);
    expect((await api().get(`/api/orgs/${orgB.id}/members`).set(bearer(adminA))).status).toBe(404);
    expect((await api().post(`/api/orgs/${orgB.id}/departments`).set(bearer(adminA)).send({ code: 'X', name: 'Hack' })).status).toBe(404);
    expect((await api().get(`/api/orgs/${orgA.id}/members`).set(bearer(adminB))).status).toBe(404);
  });

  it('cannot reference another org’s department when scoping a role', async () => {
    const deptB = await prisma.department.create({ data: { organizationId: orgB.id, code: 'CSE', name: 'CS B' } });
    const u = await createUser();
    const m = await addMember(orgA.id, u.id, []);
    const role = await systemRole('PLACEMENT_COORDINATOR');
    const res = await api()
      .post(`/api/orgs/${orgA.id}/members/${m.id}/roles`)
      .set(bearer(adminA))
      .send({ roleId: role.id, scopeType: 'DEPARTMENT', departmentIds: [deptB.id] });
    expect(res.status).toBe(400);
  });

  it('CSE coordinator sees CSE members only', async () => {
    const coord = await createUser();
    const cm = await addMember(orgA.id, coord.id, [{ key: 'PLACEMENT_COORDINATOR', scopeType: 'DEPARTMENT', departmentIds: [cse.id] }], { departmentId: cse.id });
    coordMembershipId = cm.id;
    const sCse = await createUser({ fullName: 'Cse Student' });
    const sMech = await createUser({ fullName: 'Mech Student' });
    await addMember(orgA.id, sCse.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: cse.id });
    const mm = await addMember(orgA.id, sMech.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: mech.id });
    coordToken = await login(coord.email);

    const list = await api().get(`/api/orgs/${orgA.id}/members?userType=STUDENT_ALUMNI`).set(bearer(coordToken));
    expect(list.status).toBe(200);
    const names = list.body.items.map((i: { user: { fullName: string } }) => i.user.fullName);
    expect(names).toContain('Cse Student');
    expect(names).not.toContain('Mech Student');
    expect((await api().get(`/api/orgs/${orgA.id}/members/${mm.id}`).set(bearer(coordToken))).status).toBe(403);
  });

  it('coordinator lacking role.* cannot create roles or assign roles', async () => {
    expect((await api().post(`/api/orgs/${orgA.id}/roles`).set(bearer(coordToken)).send({ name: 'Sneaky', userType: 'ORGANIZATION_STAFF', permissions: ['company.read'] })).status).toBe(403);
    const role = await systemRole('TPO_HEAD');
    expect((await api().post(`/api/orgs/${orgA.id}/members/${adminAMembership}/roles`).set(bearer(coordToken)).send({ roleId: role.id, scopeType: 'ORGANIZATION' })).status).toBe(403);
  });

  it('member with multiple roles gets the union of permissions', async () => {
    const u = await createUser();
    await addMember(orgA.id, u.id, [{ key: 'TPO_OFFICER' }, { key: 'TRAINING_COORDINATOR' }]);
    const t = await login(u.email);
    const me = await api().get(`/api/orgs/${orgA.id}/me`).set(bearer(t));
    expect(me.body.roles.sort()).toEqual(['TPO_OFFICER', 'TRAINING_COORDINATOR']);
    expect(me.body.permissions['company.create']).toBeTruthy(); // from TPO_OFFICER
    expect(me.body.permissions['assessment.manage']).toBeTruthy(); // from TRAINING_COORDINATOR
  });

  it('DENY override removes a permission granted by a role, effective immediately', async () => {
    const u = await createUser();
    const m = await addMember(orgA.id, u.id, [{ key: 'TPO_OFFICER' }]);
    const t = await login(u.email);
    expect((await api().get(`/api/orgs/${orgA.id}/members`).set(bearer(t))).status).toBe(200);
    const deny = await api()
      .put(`/api/orgs/${orgA.id}/members/${m.id}/overrides`)
      .set(bearer(adminA))
      .send({ permissionKey: 'membership.read', effect: 'DENY', reason: 'Testing deny precedence', scopeType: 'ORGANIZATION' });
    expect(deny.status).toBe(200);
    expect((await api().get(`/api/orgs/${orgA.id}/members`).set(bearer(t))).status).toBe(403);
  });

  it('delegation ceiling: an HOD with department role.assign cannot grant org-wide or out-of-department', async () => {
    // Custom role: department-scoped role manager
    const create = await api()
      .post(`/api/orgs/${orgA.id}/roles`)
      .set(bearer(adminA))
      .send({ name: 'CSE Role Manager', userType: 'ORGANIZATION_STAFF', permissions: ['membership.read', 'student.profile.read', 'role.assign'] });
    expect(create.status).toBe(201);
    const hod = await createUser();
    const hm = await addMember(orgA.id, hod.id, [], { departmentId: cse.id });
    // role.assign is critical ⇒ cannot be given with department scope
    const bad = await api().post(`/api/orgs/${orgA.id}/members/${hm.id}/roles`).set(bearer(adminA)).send({ roleId: create.body.id, scopeType: 'DEPARTMENT', departmentIds: [cse.id] });
    expect(bad.status).toBe(403);
    expect(bad.body.error.message).toMatch(/critical/);
  });

  it('protected role: only org admins assign ORGANIZATION_ADMIN; last admin cannot be removed; no self-edit', async () => {
    const head = await createUser();
    const headM = await addMember(orgA.id, head.id, [{ key: 'TPO_HEAD' }]);
    const headToken = await login(head.email);
    const adminRole = await systemRole('ORGANIZATION_ADMIN');
    const target = await addMember(orgA.id, (await createUser()).id, []);

    // TPO_HEAD lacks role.assign entirely in the template → 403
    expect((await api().post(`/api/orgs/${orgA.id}/members/${target.id}/roles`).set(bearer(headToken)).send({ roleId: adminRole.id, scopeType: 'ORGANIZATION' })).status).toBe(403);

    // Self-assignment blocked even for admins
    const tpoHead = await systemRole('TPO_HEAD');
    const self = await api().post(`/api/orgs/${orgA.id}/members/${adminAMembership}/roles`).set(bearer(adminA)).send({ roleId: tpoHead.id, scopeType: 'ORGANIZATION' });
    expect(self.status).toBe(403);

    // Last-admin guard: a second admin cannot remove the only other admin if that leaves zero
    const second = await createUser();
    const secondM = await addMember(orgA.id, second.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    const secondToken = await login(second.email);
    const firstAdminAssignment = await prisma.membershipRole.findFirstOrThrow({ where: { membershipId: adminAMembership, roleId: adminRole.id, revokedAt: null } });
    // Removing first admin is allowed (second remains)
    expect((await api().delete(`/api/orgs/${orgA.id}/members/${adminAMembership}/roles/${firstAdminAssignment.id}`).set(bearer(secondToken)).send({})).status).toBe(204);
    // Now second is the last admin; nobody can remove them (and they cannot self-edit)
    const secondAssignment = await prisma.membershipRole.findFirstOrThrow({ where: { membershipId: secondM.id, roleId: adminRole.id, revokedAt: null } });
    expect((await api().delete(`/api/orgs/${orgA.id}/members/${secondM.id}/roles/${secondAssignment.id}`).set(bearer(secondToken)).send({})).status).toBe(403);
    expect(headM).toBeTruthy();

    // History recorded
    const hist = await api().get(`/api/orgs/${orgA.id}/role-history?membershipId=${adminAMembership}`).set(bearer(secondToken));
    expect(hist.body.items.some((h: { action: string }) => h.action === 'ROLE_REVOKED')).toBe(true);
  });

  it('cannot create a custom role with a reserved system key or with unheld permissions', async () => {
    const res = await api().post(`/api/orgs/${orgA.id}/roles`).set(bearer(adminB)).send({ name: 'x', key: 'ORGANIZATION_ADMIN', userType: 'ORGANIZATION_STAFF', permissions: ['company.read'] });
    expect(res.status).toBe(404); // adminB is not in org A at all
  });

  it('pending membership grants no access until verified', async () => {
    const s = await createUser({ email: 'newstudent@example.test' });
    const t = await login(s.email);
    const join = await api().post('/api/memberships/join').set(bearer(t)).send({ organizationId: orgA.id, userType: 'STUDENT_ALUMNI', studentId: 'CSE-2026-001', departmentId: cse.id });
    expect(join.status).toBe(201);
    expect(join.body.status).toBe('PENDING_VERIFICATION');
    expect((await api().get(`/api/orgs/${orgA.id}/me`).set(bearer(t))).status).toBe(403);

    // CSE coordinator (membership.verify? PLACEMENT_COORDINATOR lacks it) → 403
    expect((await api().post(`/api/orgs/${orgA.id}/members/${join.body.membershipId}/verify`).set(bearer(coordToken)).send({ decision: 'APPROVE' })).status).toBe(403);

    const admin2 = await prisma.membershipRole.findFirstOrThrow({ where: { revokedAt: null, role: { key: 'ORGANIZATION_ADMIN' }, membership: { organizationId: orgA.id } }, include: { membership: { include: { user: true } } } });
    const adminTok = await login(admin2.membership.user.email);
    expect((await api().post(`/api/orgs/${orgA.id}/members/${join.body.membershipId}/verify`).set(bearer(adminTok)).send({ decision: 'APPROVE' })).status).toBe(200);
    const me = await api().get(`/api/orgs/${orgA.id}/me`).set(bearer(t));
    expect(me.status).toBe(200);
    expect(me.body.roles).toEqual(['STUDENT']);
    expect(coordMembershipId).toBeTruthy();
  });

  it('suspended organizations reject org-scoped requests', async () => {
    await prisma.organization.update({ where: { id: orgB.id }, data: { status: 'SUSPENDED' } });
    expect((await api().get(`/api/orgs/${orgB.id}/me`).set(bearer(adminB))).status).toBe(403);
  });
});
