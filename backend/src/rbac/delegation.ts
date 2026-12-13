/**
 * Privilege-escalation guards. Pure functions over the actor's effective permissions;
 * each throws a 403 AppError describing exactly which permission is out of reach.
 */
import { forbidden } from '../lib/errors.js';
import { scopeCovers, type EffectivePermissions, type ScopeInput } from './engine.js';

export interface PermissionMeta {
  key: string;
  isCritical: boolean;
}

/** Actor may define a role containing `perms` only if they hold every one of them. */
export function assertCanDefineRole(actor: EffectivePermissions, perms: PermissionMeta[]) {
  const missing = perms.filter((p) => !actor.has(p.key));
  if (missing.length) {
    throw forbidden(`You cannot add permissions you do not hold: ${missing.map((m) => m.key).join(', ')}`);
  }
  const weakCritical = perms.filter((p) => p.isCritical && !actor.get(p.key)?.organization);
  if (weakCritical.length) {
    throw forbidden(
      `Critical permissions require organization-wide authority: ${weakCritical.map((m) => m.key).join(', ')}`,
    );
  }
}

/**
 * Actor may grant `perms` at `scope` only if each is held with a scope that covers it.
 * Critical permissions may only be granted organization-wide by an org-wide holder.
 */
export function assertCanGrant(actor: EffectivePermissions, perms: PermissionMeta[], scope: ScopeInput) {
  const problems: string[] = [];
  for (const p of perms) {
    const held = actor.get(p.key);
    if (!held) {
      problems.push(`${p.key} (not held)`);
      continue;
    }
    if (p.isCritical) {
      if (scope.scopeType !== 'ORGANIZATION') problems.push(`${p.key} (critical: organization scope only)`);
      else if (!held.organization) problems.push(`${p.key} (critical: you lack organization-wide authority)`);
      continue;
    }
    if (!scopeCovers(held, scope)) problems.push(`${p.key} (scope wider than your own)`);
  }
  if (problems.length) throw forbidden(`Delegation limit exceeded: ${problems.join('; ')}`);
}

export function assertNotSelf(actorMembershipId: string, targetMembershipId: string) {
  if (actorMembershipId === targetMembershipId) {
    throw forbidden('You cannot change your own roles or permissions');
  }
}
