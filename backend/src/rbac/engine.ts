/**
 * Pure effective-permission engine. No I/O — fully unit-tested.
 *
 * Precedence (highest first):
 *   1. DENY override   → permission removed entirely
 *   2. GRANT override  → permission added with override scope
 *   3. Role grants     → union of every active role's permissions; scopes merge
 *   4. default         → no access
 */
import type { ScopeKey } from './catalogue.js';

export interface ScopeInput {
  scopeType: ScopeKey;
  departmentIds?: string[];
  batchIds?: string[];
}

export interface RoleGrantInput extends ScopeInput {
  roleKey: string;
  permissions: string[];
}

export interface OverrideInput extends ScopeInput {
  permission: string;
  effect: 'GRANT' | 'DENY';
  expiresAt?: Date | null;
}

export interface EffectiveScope {
  organization: boolean;
  departmentIds: string[];
  batchIds: string[];
  assigned: boolean;
  own: boolean;
}

export type EffectivePermissions = Map<string, EffectiveScope>;

const emptyScope = (): EffectiveScope => ({
  organization: false,
  departmentIds: [],
  batchIds: [],
  assigned: false,
  own: false,
});

function mergeScope(target: EffectiveScope, s: ScopeInput) {
  switch (s.scopeType) {
    case 'ORGANIZATION':
      target.organization = true;
      break;
    case 'DEPARTMENT':
      for (const d of s.departmentIds ?? []) if (!target.departmentIds.includes(d)) target.departmentIds.push(d);
      break;
    case 'BATCH':
      for (const b of s.batchIds ?? []) if (!target.batchIds.includes(b)) target.batchIds.push(b);
      break;
    case 'ASSIGNED':
      target.assigned = true;
      break;
    case 'OWN':
      target.own = true;
      break;
  }
}

/** Normalise: an organization-wide scope subsumes the narrower ones. */
function normalise(s: EffectiveScope): EffectiveScope {
  if (s.organization) return { organization: true, departmentIds: [], batchIds: [], assigned: false, own: false };
  return s;
}

function isEmpty(s: EffectiveScope) {
  return !s.organization && !s.assigned && !s.own && s.departmentIds.length === 0 && s.batchIds.length === 0;
}

export function computeEffectivePermissions(
  roles: RoleGrantInput[],
  overrides: OverrideInput[],
  now: Date = new Date(),
): EffectivePermissions {
  const eff: EffectivePermissions = new Map();
  const add = (perm: string, scope: ScopeInput) => {
    const cur = eff.get(perm) ?? emptyScope();
    mergeScope(cur, scope);
    eff.set(perm, cur);
  };

  for (const r of roles) for (const p of r.permissions) add(p, r);

  const live = overrides.filter((o) => !o.expiresAt || o.expiresAt > now);
  for (const o of live) if (o.effect === 'GRANT') add(o.permission, o);
  for (const o of live) if (o.effect === 'DENY') eff.delete(o.permission);

  for (const [k, v] of eff) {
    const n = normalise(v);
    if (isEmpty(n)) eff.delete(k);
    else eff.set(k, n);
  }
  return eff;
}

/** Resource attributes used for fine-grained scope checks. */
export interface ResourceAttrs {
  departmentId?: string | null;
  batchId?: string | null;
  ownerUserId?: string | null;
  /** Membership ids or user ids the resource is assigned to (mentor, coordinator…) */
  assigneeIds?: string[];
}

export interface Subject {
  userId: string;
  membershipId: string;
}

export function scopeAllows(scope: EffectiveScope, subject: Subject, res: ResourceAttrs): boolean {
  if (scope.organization) return true;
  if (scope.own && res.ownerUserId && res.ownerUserId === subject.userId) return true;
  if (scope.assigned && res.assigneeIds?.some((a) => a === subject.membershipId || a === subject.userId)) return true;
  if (res.departmentId && scope.departmentIds.includes(res.departmentId)) return true;
  if (res.batchId && scope.batchIds.includes(res.batchId)) return true;
  return false;
}

/**
 * True when `held` covers everything in `wanted` — used by the delegation ceiling:
 * you can only hand out what you already have, at most as broadly as you have it.
 */
export function scopeCovers(held: EffectiveScope, wanted: ScopeInput): boolean {
  if (held.organization) return true;
  switch (wanted.scopeType) {
    case 'ORGANIZATION':
      return false;
    case 'DEPARTMENT':
      return (wanted.departmentIds ?? []).every((d) => held.departmentIds.includes(d));
    case 'BATCH':
      return (wanted.batchIds ?? []).every((b) => held.batchIds.includes(b));
    case 'ASSIGNED':
      return held.assigned;
    case 'OWN':
      return held.own || held.assigned || held.departmentIds.length > 0 || held.batchIds.length > 0;
  }
}

export function serialise(eff: EffectivePermissions) {
  return Object.fromEntries([...eff.entries()].sort(([a], [b]) => a.localeCompare(b)));
}
