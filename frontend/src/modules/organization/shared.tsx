import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet, useParams } from 'react-router-dom';
import { LuLock } from 'react-icons/lu';
import { Card } from '@/components/ui/primitives';
import { Checkbox, Field, Select } from '@/components/ui/form-controls';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared';
import { api, ApiError } from '@/lib/api';
import { OrgProvider, orgMeQuery, useOrg } from '@/lib/org';
import type { Batch, Department, RoleSummary, ScopeType } from '@/types/api';
import { ALL_WORKSPACES } from '@/lib/dashboard';
import { Link } from 'react-router-dom';

/** Loads the caller's org context (membership + permissions) before rendering the workspace. */
export function OrgGate() {
  const { orgId = '' } = useParams();
  const q = useQuery({ ...orgMeQuery(orgId), retry: false });
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error) {
    const status = q.error instanceof ApiError ? q.error.status : 0;
    if (status === 404) return <Navigate to={ALL_WORKSPACES} replace />;
    return (
      <Card>
        {status === 403 ? (
          <EmptyState icon={<LuLock />} title="No access to this workspace" description={q.error.message} action={<Button asChild variant="outline"><Link to={ALL_WORKSPACES}>Back to workspaces</Link></Button>} />
        ) : (
          <ErrorState error={q.error} onRetry={q.refetch} />
        )}
      </Card>
    );
  }
  return (
    <OrgProvider me={q.data!}>
      <Outlet />
    </OrgProvider>
  );
}

/** Page-level permission guard (UX only — the API enforces the same rule). */
export function RequirePerm({ perm, children }: { perm: string | string[]; children: React.ReactNode }) {
  const { canAny } = useOrg();
  const perms = Array.isArray(perm) ? perm : [perm];
  if (!canAny(...perms)) {
    return (
      <Card>
        <EmptyState icon={<LuLock />} title="You don’t have access to this page" description="Ask an Organization Admin if you need it." />
      </Card>
    );
  }
  return <>{children}</>;
}

export function useDepartments() {
  const { orgId, canAny } = useOrg();
  return useQuery({
    queryKey: ['org', orgId, 'departments'],
    queryFn: () => api.get<{ items: Department[] }>(`/orgs/${orgId}/departments`).then((r) => r.items),
    enabled: canAny('academics.read', 'academics.manage'),
    staleTime: 60_000,
  });
}

export function useBatches() {
  const { orgId, canAny } = useOrg();
  return useQuery({
    queryKey: ['org', orgId, 'batches'],
    queryFn: () => api.get<{ items: Batch[] }>(`/orgs/${orgId}/batches`).then((r) => r.items),
    enabled: canAny('academics.read', 'academics.manage'),
    staleTime: 60_000,
  });
}

export function useRoles() {
  const { orgId, canAny } = useOrg();
  return useQuery({
    queryKey: ['org', orgId, 'roles'],
    queryFn: () => api.get<{ items: RoleSummary[] }>(`/orgs/${orgId}/roles`).then((r) => r.items),
    enabled: canAny('role.read', 'role.assign', 'membership.invite'),
  });
}

export const SCOPE_LABELS: Record<ScopeType, string> = {
  ORGANIZATION: 'Whole organization',
  DEPARTMENT: 'Selected departments',
  BATCH: 'Selected batches',
  ASSIGNED: 'Assigned people & records',
  OWN: 'Own records only',
};

export interface ScopeValue {
  scopeType: ScopeType;
  departmentIds: string[];
  batchIds: string[];
}

export function ScopeEditor({ value, onChange, lockOrganization }: { value: ScopeValue; onChange: (v: ScopeValue) => void; lockOrganization?: boolean }) {
  const depts = useDepartments();
  const batches = useBatches();
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <div className="space-y-3">
      <Field label="Access scope" htmlFor="scopeType" hint="Limits which records this grant applies to.">
        <Select id="scopeType" value={value.scopeType} disabled={lockOrganization} onChange={(e) => onChange({ ...value, scopeType: e.target.value as ScopeType })}>
          {(Object.keys(SCOPE_LABELS) as ScopeType[]).map((s) => (
            <option key={s} value={s}>{SCOPE_LABELS[s]}</option>
          ))}
        </Select>
      </Field>
      {value.scopeType === 'DEPARTMENT' && (
        <div className="rounded-lg border p-3">
          {!depts.data?.length ? (
            <p className="text-sm text-muted-foreground">No departments yet. Create them under Academic structure.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {depts.data.map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={value.departmentIds.includes(d.id)} onCheckedChange={() => onChange({ ...value, departmentIds: toggle(value.departmentIds, d.id) })} />
                  <span className="font-medium">{d.code}</span> <span className="truncate text-muted-foreground">{d.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {value.scopeType === 'BATCH' && (
        <div className="rounded-lg border p-3">
          {!batches.data?.length ? (
            <p className="text-sm text-muted-foreground">No batches yet. Create them under Academic structure.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {batches.data.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={value.batchIds.includes(b.id)} onCheckedChange={() => onChange({ ...value, batchIds: toggle(value.batchIds, b.id) })} />
                  <span className="truncate">{b.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Human-readable description of a scope using department/batch codes. */
export function useScopeText() {
  const depts = useDepartments();
  const batches = useBatches();
  return (s: { scopeType: ScopeType; departmentIds: string[]; batchIds: string[] }) => {
    if (s.scopeType === 'DEPARTMENT') return s.departmentIds.map((id) => depts.data?.find((d) => d.id === id)?.code ?? '…').join(', ') || 'No departments';
    if (s.scopeType === 'BATCH') return s.batchIds.map((id) => batches.data?.find((b) => b.id === id)?.name ?? '…').join(', ') || 'No batches';
    return SCOPE_LABELS[s.scopeType];
  };
}
