import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { OrgMe } from '@/types/api';

/**
 * Organization context for the workspace. Permissions here drive navigation and button
 * visibility only — the API enforces every check independently.
 */
interface OrgCtx {
  orgId: string;
  me: OrgMe;
  can: (perm: string) => boolean;
  canAny: (...perms: string[]) => boolean;
  path: (p?: string) => string;
}

const Ctx = createContext<OrgCtx | null>(null);

export const orgMeQuery = (orgId: string) => ({
  queryKey: ['org', orgId, 'me'],
  queryFn: () => api.get<OrgMe>(`/orgs/${orgId}/me`),
  staleTime: 60_000,
});

export function useOrgMe(orgId: string) {
  return useQuery(orgMeQuery(orgId));
}

export function OrgProvider({ me, children }: { me: OrgMe; children: ReactNode }) {
  const orgId = me.organization.id;
  const can = (p: string) => Boolean(me.permissions[p]);
  return (
    <Ctx.Provider
      value={{
        orgId,
        me,
        can,
        canAny: (...ps) => ps.some(can),
        path: (p = '') => `/app/org/${orgId}${p}`,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useOrg() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useOrg must be used inside OrgProvider');
  return c;
}

/** Render children only when the member holds one of the permissions. */
export function Can({ perm, children, fallback = null }: { perm: string | string[]; children: ReactNode; fallback?: ReactNode }) {
  const { canAny } = useOrg();
  const perms = Array.isArray(perm) ? perm : [perm];
  return <>{canAny(...perms) ? children : fallback}</>;
}
