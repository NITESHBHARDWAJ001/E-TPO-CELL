import type { Me } from '@/types/api';

/** The list itself. A plain /app opens the person's only workspace directly. */
export const ALL_WORKSPACES = '/app?all=1';

/** Where "Dashboard" leads when no particular workspace is open: the person's only workspace, else the list of them. */
export function dashboardPath(user: Me | null | undefined): string {
  if (!user) return '/app';
  const orgs = user.memberships.filter((m) => m.status === 'ACTIVE' && m.organization.status === 'ACTIVE');
  const recruiting = user.recruiterAccounts ?? [];
  const spaces = [
    ...(user.isPlatformAdmin ? ['/app/platform'] : []),
    ...orgs.map((m) => `/app/org/${m.organization.id}`),
    ...recruiting.map((r) => `/app/recruiter/${r.id}`),
  ];
  return spaces.length === 1 ? spaces[0]! : '/app';
}
