import { describe, expect, it } from 'vitest';
import { computeEffectivePermissions, scopeAllows, scopeCovers } from '../src/rbac/engine.js';
import { assertCanDefineRole, assertCanGrant, assertNotSelf } from '../src/rbac/delegation.js';
import { PERMISSIONS, ROLE_TEMPLATES } from '../src/rbac/catalogue.js';

const CSE = 'dept_cse_000000';
const ECE = 'dept_ece_000000';
const MECH = 'dept_mech_00000';
const subject = { userId: 'user_me_0000', membershipId: 'mem_me_00000' };

describe('computeEffectivePermissions', () => {
  it('unions permissions across multiple roles on one membership', () => {
    const eff = computeEffectivePermissions(
      [
        { roleKey: 'TPO_OFFICER', permissions: ['company.read', 'placement.drive.create'], scopeType: 'ORGANIZATION' },
        { roleKey: 'TRAINING_COORDINATOR', permissions: ['preparation.program.create'], scopeType: 'ORGANIZATION' },
      ],
      [],
    );
    expect([...eff.keys()].sort()).toEqual(['company.read', 'placement.drive.create', 'preparation.program.create']);
  });

  it('merges department scopes from different roles and lets ORGANIZATION subsume them', () => {
    const eff = computeEffectivePermissions(
      [
        { roleKey: 'A', permissions: ['student.profile.read'], scopeType: 'DEPARTMENT', departmentIds: [CSE] },
        { roleKey: 'B', permissions: ['student.profile.read'], scopeType: 'DEPARTMENT', departmentIds: [ECE] },
      ],
      [],
    );
    expect(eff.get('student.profile.read')?.departmentIds.sort()).toEqual([CSE, ECE].sort());

    const eff2 = computeEffectivePermissions(
      [
        { roleKey: 'A', permissions: ['student.profile.read'], scopeType: 'DEPARTMENT', departmentIds: [CSE] },
        { roleKey: 'B', permissions: ['student.profile.read'], scopeType: 'ORGANIZATION' },
      ],
      [],
    );
    expect(eff2.get('student.profile.read')).toEqual({ organization: true, departmentIds: [], batchIds: [], assigned: false, own: false });
  });

  it('DENY override beats any number of role grants', () => {
    const eff = computeEffectivePermissions(
      [
        { roleKey: 'A', permissions: ['company.outreach.approve'], scopeType: 'ORGANIZATION' },
        { roleKey: 'B', permissions: ['company.outreach.approve'], scopeType: 'ORGANIZATION' },
      ],
      [{ permission: 'company.outreach.approve', effect: 'DENY', scopeType: 'ORGANIZATION' }],
    );
    expect(eff.has('company.outreach.approve')).toBe(false);
  });

  it('DENY beats a GRANT override for the same permission', () => {
    const eff = computeEffectivePermissions(
      [],
      [
        { permission: 'report.export', effect: 'GRANT', scopeType: 'ORGANIZATION' },
        { permission: 'report.export', effect: 'DENY', scopeType: 'ORGANIZATION' },
      ],
    );
    expect(eff.has('report.export')).toBe(false);
  });

  it('GRANT override adds a permission with its own scope', () => {
    const eff = computeEffectivePermissions([], [{ permission: 'analytics.view.department', effect: 'GRANT', scopeType: 'DEPARTMENT', departmentIds: [CSE] }]);
    expect(eff.get('analytics.view.department')?.departmentIds).toEqual([CSE]);
  });

  it('ignores expired overrides', () => {
    const past = new Date(Date.now() - 1000);
    const eff = computeEffectivePermissions(
      [{ roleKey: 'A', permissions: ['company.read'], scopeType: 'ORGANIZATION' }],
      [
        { permission: 'company.read', effect: 'DENY', scopeType: 'ORGANIZATION', expiresAt: past },
        { permission: 'report.export', effect: 'GRANT', scopeType: 'ORGANIZATION', expiresAt: past },
      ],
    );
    expect(eff.has('company.read')).toBe(true);
    expect(eff.has('report.export')).toBe(false);
  });

  it('drops permissions whose scope is empty (department scope with no departments)', () => {
    const eff = computeEffectivePermissions([{ roleKey: 'A', permissions: ['student.profile.read'], scopeType: 'DEPARTMENT', departmentIds: [] }], []);
    expect(eff.has('student.profile.read')).toBe(false);
  });
});

describe('scopeAllows — "CSE Placement Coordinator" example', () => {
  const eff = computeEffectivePermissions(
    [{ roleKey: 'CSE_PLACEMENT_COORDINATOR', permissions: ['student.profile.read', 'student.profile.verify'], scopeType: 'DEPARTMENT', departmentIds: [CSE] }],
    [],
  );
  const scope = eff.get('student.profile.read')!;

  it('can read CSE students', () => expect(scopeAllows(scope, subject, { departmentId: CSE })).toBe(true));
  it('cannot read Mechanical or ECE students', () => {
    expect(scopeAllows(scope, subject, { departmentId: MECH })).toBe(false);
    expect(scopeAllows(scope, subject, { departmentId: ECE })).toBe(false);
  });
  it('cannot read a student with no department', () => expect(scopeAllows(scope, subject, {})).toBe(false));
});

describe('scopeAllows — OWN and ASSIGNED', () => {
  it('OWN matches only the owner', () => {
    const s = { organization: false, departmentIds: [], batchIds: [], assigned: false, own: true };
    expect(scopeAllows(s, subject, { ownerUserId: subject.userId })).toBe(true);
    expect(scopeAllows(s, subject, { ownerUserId: 'someone_else' })).toBe(false);
  });
  it('ASSIGNED matches assignee membership or user ids', () => {
    const s = { organization: false, departmentIds: [], batchIds: [], assigned: true, own: false };
    expect(scopeAllows(s, subject, { assigneeIds: [subject.membershipId] })).toBe(true);
    expect(scopeAllows(s, subject, { assigneeIds: ['other'] })).toBe(false);
  });
});

describe('scopeCovers (delegation ceiling)', () => {
  const dept = { organization: false, departmentIds: [CSE], batchIds: [], assigned: false, own: false };
  it('department holder can delegate within their department only', () => {
    expect(scopeCovers(dept, { scopeType: 'DEPARTMENT', departmentIds: [CSE] })).toBe(true);
    expect(scopeCovers(dept, { scopeType: 'DEPARTMENT', departmentIds: [CSE, ECE] })).toBe(false);
    expect(scopeCovers(dept, { scopeType: 'ORGANIZATION' })).toBe(false);
  });
});

describe('delegation guards', () => {
  const actor = computeEffectivePermissions(
    [
      { roleKey: 'X', permissions: ['student.profile.read', 'role.assign'], scopeType: 'DEPARTMENT', departmentIds: [CSE] },
      { roleKey: 'Y', permissions: ['company.read'], scopeType: 'ORGANIZATION' },
    ],
    [],
  );

  it('cannot define a role with permissions the actor lacks', () => {
    expect(() => assertCanDefineRole(actor, [{ key: 'company.outreach.approve', isCritical: true }])).toThrow(/do not hold/);
  });
  it('cannot add critical permissions held only at department scope', () => {
    expect(() => assertCanDefineRole(actor, [{ key: 'role.assign', isCritical: true }])).toThrow(/organization-wide/);
  });
  it('cannot grant wider than own scope', () => {
    expect(() => assertCanGrant(actor, [{ key: 'student.profile.read', isCritical: false }], { scopeType: 'ORGANIZATION' })).toThrow(/scope wider/);
    expect(() => assertCanGrant(actor, [{ key: 'student.profile.read', isCritical: false }], { scopeType: 'DEPARTMENT', departmentIds: [CSE] })).not.toThrow();
  });
  it('cannot grant critical permissions below organization scope', () => {
    expect(() => assertCanGrant(actor, [{ key: 'role.assign', isCritical: true }], { scopeType: 'DEPARTMENT', departmentIds: [CSE] })).toThrow(/critical/);
  });
  it('blocks self-modification', () => {
    expect(() => assertNotSelf('m1', 'm1')).toThrow();
    expect(() => assertNotSelf('m1', 'm2')).not.toThrow();
  });
});

describe('catalogue integrity', () => {
  const keys = new Set(PERMISSIONS.map((p) => p.key));
  it('has unique permission keys', () => expect(keys.size).toBe(PERMISSIONS.length));
  it('every role template references existing permissions compatible with its user type', () => {
    for (const r of ROLE_TEMPLATES) {
      const perms = r.permissions === '*' ? [...keys] : r.permissions;
      for (const k of perms) {
        const def = PERMISSIONS.find((p) => p.key === k);
        expect(def, `${r.key} → ${k}`).toBeDefined();
        expect(def!.userTypes ?? ['ORGANIZATION_STAFF'], `${r.key} → ${k}`).toContain(r.userType);
      }
    }
  });
  it('seeds all mandated staff and student roles', () => {
    const rk = ROLE_TEMPLATES.map((r) => r.key);
    for (const k of ['ORGANIZATION_ADMIN', 'TPO_HEAD', 'TPO_OFFICER', 'PLACEMENT_COORDINATOR', 'DEPARTMENT_HOD', 'FACULTY_COORDINATOR', 'MENTOR', 'TRAINING_COORDINATOR', 'INTERNSHIP_COORDINATOR', 'STUDENT', 'ALUMNI']) {
      expect(rk).toContain(k);
    }
  });
  it('only ORGANIZATION_ADMIN is protected', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.protected).map((r) => r.key)).toEqual(['ORGANIZATION_ADMIN']);
  });
});
