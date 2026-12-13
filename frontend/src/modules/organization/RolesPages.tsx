import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCheck, LuGrid3X3, LuKeyRound, LuList, LuLock, LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Tooltip } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { cn, formatDate, humanize } from '@/lib/utils';
import type { MembershipUserType, PermissionDef, RoleSummary, ScopeType } from '@/types/api';
import { RequirePerm, SCOPE_LABELS, useRoles, useScopeText } from './shared';
import { RoleHistoryTable } from './MembersPages';

function usePermissionCatalogue() {
  const { orgId } = useOrg();
  return useQuery({ queryKey: ['org', orgId, 'permissions'], queryFn: () => api.get<{ items: PermissionDef[] }>(`/orgs/${orgId}/permissions`).then((r) => r.items), staleTime: 5 * 60_000 });
}

const groupByModule = (perms: PermissionDef[]) =>
  perms.reduce<Record<string, PermissionDef[]>>((acc, p) => {
    (acc[p.module] ??= []).push(p);
    return acc;
  }, {});

// ───────────────────────── Roles list / matrix ─────────────────────────
export function RolesPage() {
  return (
    <RequirePerm perm="role.read">
      <RolesList />
    </RequirePerm>
  );
}

function RolesList() {
  const { path } = useOrg();
  const roles = useRoles();
  const perms = usePermissionCatalogue();
  const navigate = useNavigate();
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const [type, setType] = useState<MembershipUserType>('ORGANIZATION_STAFF');

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="System roles are platform templates and can’t be edited. Create custom roles for responsibilities specific to your institution."
        actions={
          <>
            <div className="flex rounded-md border p-0.5">
              <Button size="sm" variant={view === 'list' ? 'secondary' : 'ghost'} onClick={() => setView('list')}><LuList /> List</Button>
              <Button size="sm" variant={view === 'matrix' ? 'secondary' : 'ghost'} onClick={() => setView('matrix')}><LuGrid3X3 /> Matrix</Button>
            </div>
            <Can perm="role.create"><Button asChild><Link to={path('/roles/new')}><LuPlus /> New role</Link></Button></Can>
          </>
        }
      />
      {roles.isLoading || perms.isLoading ? <Card><TableSkeleton /></Card> : roles.error ? <ErrorState error={roles.error} onRetry={roles.refetch} /> : view === 'list' ? (
        <div className="space-y-6">
          {(['ORGANIZATION_STAFF', 'STUDENT_ALUMNI'] as const).map((t) => {
            const list = roles.data!.filter((r) => r.userType === t);
            return (
              <Card key={t}>
                <CardHeader><CardTitle>{t === 'ORGANIZATION_STAFF' ? 'Staff roles' : 'Student & alumni roles'}</CardTitle></CardHeader>
                <Table>
                  <THead><TR><TH>Role</TH><TH>Default scope</TH><TH className="text-right">Permissions</TH><TH className="text-right">Holders</TH></TR></THead>
                  <TBody>
                    {list.map((r) => (
                      <TR key={r.id} className="cursor-pointer" onClick={() => navigate(path(`/roles/${r.id}`))}>
                        <TD>
                          <div className="flex items-center gap-2 font-medium">
                            {r.name}
                            {r.isSystem ? <Badge>System</Badge> : <Badge tone="teal">Custom</Badge>}
                            {r.isProtected && <Badge tone="primary"><LuLock className="size-3" /> Protected</Badge>}
                          </div>
                          {r.description && <div className="mt-0.5 max-w-xl truncate text-xs text-muted-foreground">{r.description}</div>}
                        </TD>
                        <TD className="text-muted-foreground">{SCOPE_LABELS[r.defaultScope]}</TD>
                        <TD className="text-right tabular">{r.permissions.length}</TD>
                        <TD className="text-right tabular">{r.activeAssignments}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card>
          <div className="flex items-center gap-3 border-b p-3">
            <Select value={type} onChange={(e) => setType(e.target.value as MembershipUserType)} className="w-56" aria-label="Role type">
              <option value="ORGANIZATION_STAFF">Staff roles</option>
              <option value="STUDENT_ALUMNI">Student & alumni roles</option>
            </Select>
            <span className="text-xs text-muted-foreground">Read-only overview. Open a custom role to change it.</span>
          </div>
          <PermissionMatrix roles={roles.data!.filter((r) => r.userType === type)} perms={perms.data!.filter((p) => p.allowedUserTypes.includes(type))} />
        </Card>
      )}
    </>
  );
}

function PermissionMatrix({ roles, perms }: { roles: RoleSummary[]; perms: PermissionDef[] }) {
  const grouped = groupByModule(perms);
  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            <th className="sticky left-0 z-20 min-w-64 border-b bg-card px-4 py-2 text-left text-xs font-semibold text-muted-foreground">Permission</th>
            {roles.map((r) => (
              <th key={r.id} className="border-b px-2 py-2 text-center align-bottom">
                <div className="mx-auto w-20 text-[11px] font-semibold leading-tight">{r.name}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Object.entries(grouped).map(([module, list]) => (
            <ModuleRows key={module} module={module} list={list} roles={roles} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ModuleRows({ module, list, roles }: { module: string; list: PermissionDef[]; roles: RoleSummary[] }) {
  return (
    <>
      <tr>
        <td colSpan={roles.length + 1} className="sticky left-0 border-b bg-muted/60 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{humanize(module)}</td>
      </tr>
      {list.map((p) => (
        <tr key={p.key} className="hover:bg-muted/30">
          <td className="sticky left-0 border-b bg-card px-4 py-1.5">
            <div className="flex items-center gap-1.5"><code className="text-xs">{p.key}</code>{p.isCritical && <Badge tone="danger">Critical</Badge>}</div>
          </td>
          {roles.map((r) => (
            <td key={r.id} className="border-b text-center">
              {r.permissions.includes(p.key) ? <LuCheck className="mx-auto size-4 text-teal" aria-label="granted" /> : <span className="text-muted-foreground/30">·</span>}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

// ───────────────────────── Role editor ─────────────────────────
export function RoleEditorPage() {
  const { roleId } = useParams();
  return (
    <RequirePerm perm={roleId ? 'role.read' : 'role.create'}>
      <RoleEditor roleId={roleId} />
    </RequirePerm>
  );
}

interface RoleDetail extends RoleSummary {
  holders: { id: string; scopeType: ScopeType; departmentIds: string[]; batchIds: string[]; assignedAt: string; membership: { id: string; status: string; user: { fullName: string; email: string } } }[];
}

function RoleEditor({ roleId }: { roleId?: string }) {
  const { orgId, me, can, path } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const catalogue = usePermissionCatalogue();
  const scopeText = useScopeText();
  const role = useQuery({ queryKey: ['org', orgId, 'role', roleId], queryFn: () => api.get<RoleDetail>(`/orgs/${orgId}/roles/${roleId}`), enabled: Boolean(roleId) });
  const isNew = !roleId;
  const readOnly = !isNew && (role.data?.isSystem || !can('role.update'));

  const [draft, setDraft] = useState<{ name: string; description: string; userType: MembershipUserType; defaultScope: ScopeType; permissions: Set<string> } | null>(null);
  const [filter, setFilter] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const current = useMemo(() => {
    if (draft) return draft;
    if (isNew) return { name: '', description: '', userType: 'ORGANIZATION_STAFF' as MembershipUserType, defaultScope: 'ORGANIZATION' as ScopeType, permissions: new Set<string>() };
    if (!role.data) return null;
    return { name: role.data.name, description: role.data.description ?? '', userType: role.data.userType, defaultScope: role.data.defaultScope, permissions: new Set(role.data.permissions) };
  }, [draft, isNew, role.data]);

  const save = useMutation({
    mutationFn: () => {
      const body = { name: current!.name.trim(), description: current!.description.trim() || undefined, defaultScope: current!.defaultScope, permissions: [...current!.permissions] };
      return isNew ? api.post<{ id: string }>(`/orgs/${orgId}/roles`, { ...body, userType: current!.userType }) : api.patch<{ id: string }>(`/orgs/${orgId}/roles/${roleId}`, body);
    },
    onSuccess: (r) => {
      toast.success(isNew ? 'Role created' : 'Role saved');
      qc.invalidateQueries({ queryKey: ['org', orgId] });
      setDraft(null);
      if (isNew) navigate(path(`/roles/${r.id}`), { replace: true });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api.delete(`/orgs/${orgId}/roles/${roleId}`),
    onSuccess: () => { toast.success('Role deleted'); qc.invalidateQueries({ queryKey: ['org', orgId, 'roles'] }); navigate(path('/roles')); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (catalogue.isLoading || (!isNew && role.isLoading) || !current) return <Card><TableSkeleton /></Card>;
  if (catalogue.error || role.error) return <ErrorState error={catalogue.error ?? role.error} />;

  const update = (patch: Partial<typeof current>) => setDraft({ ...current, ...patch });
  const togglePerm = (k: string) => {
    const next = new Set(current.permissions);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    update({ permissions: next });
  };
  const available = catalogue.data!.filter((p) => p.allowedUserTypes.includes(current.userType));
  const filtered = available.filter((p) => !filter || p.key.includes(filter.toLowerCase()) || p.description.toLowerCase().includes(filter.toLowerCase()));
  const grouped = groupByModule(filtered);
  const held = (k: string) => Boolean(me.permissions[k]);
  const dirty = Boolean(draft);

  return (
    <>
      <PageHeader
        title={isNew ? 'New custom role' : current.name}
        eyebrow={isNew ? 'Roles' : role.data?.isSystem ? 'System role · read-only' : 'Custom role'}
        description={readOnly && role.data?.isSystem ? 'System roles are maintained by the platform. Duplicate the idea as a custom role to adjust it.' : 'You can only include permissions you hold yourself. Critical permissions require organization-wide authority.'}
        actions={
          !readOnly && (
            <>
              {!isNew && can('role.update') && <Button variant="outline" onClick={() => setConfirmDelete(true)}><LuTrash2 /> Delete</Button>}
              <Button disabled={!current.name.trim() || current.permissions.size === 0 || (!isNew && !dirty)} loading={save.isPending} onClick={() => save.mutate()}>
                {isNew ? 'Create role' : 'Save changes'}
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-6 xl:grid-cols-[22rem_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <Field label="Name" htmlFor="rname"><Input id="rname" value={current.name} disabled={readOnly} onChange={(e) => update({ name: e.target.value })} placeholder="e.g. CSE Placement Coordinator" /></Field>
              <Field label="Description" htmlFor="rdesc"><Textarea id="rdesc" rows={3} value={current.description} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} /></Field>
              <Field label="Applies to" htmlFor="rtype" hint={!isNew ? 'Cannot be changed after creation.' : undefined}>
                <Select id="rtype" value={current.userType} disabled={!isNew} onChange={(e) => update({ userType: e.target.value as MembershipUserType, permissions: new Set() })}>
                  <option value="ORGANIZATION_STAFF">Staff members</option>
                  <option value="STUDENT_ALUMNI">Students & alumni</option>
                </Select>
              </Field>
              <Field label="Default scope when assigning" htmlFor="rscope" hint="Suggested in the assignment dialog; set per assignment.">
                <Select id="rscope" value={current.defaultScope} disabled={readOnly} onChange={(e) => update({ defaultScope: e.target.value as ScopeType })}>
                  {(Object.keys(SCOPE_LABELS) as ScopeType[]).map((s) => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}
                </Select>
              </Field>
              <div className="rounded-md bg-muted/50 p-3 text-sm"><span className="font-semibold tabular">{current.permissions.size}</span> permissions selected</div>
            </CardContent>
          </Card>
          {!isNew && role.data && (
            <Card>
              <CardHeader><CardTitle>Holders ({role.data.holders.length})</CardTitle><CardDescription>Members with this role in your organization</CardDescription></CardHeader>
              {role.data.holders.length === 0 ? <CardContent className="text-sm text-muted-foreground">Nobody holds this role yet.</CardContent> : (
                <ul className="max-h-80 divide-y overflow-y-auto">
                  {role.data.holders.map((h) => (
                    <li key={h.id} className="px-5 py-2.5 text-sm">
                      <Link to={path(`/members/${h.membership.id}`)} className="font-medium text-primary hover:underline">{h.membership.user.fullName}</Link>
                      <div className="text-xs text-muted-foreground">{scopeText(h)} · since {formatDate(h.assignedAt)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <div><CardTitle>Permissions</CardTitle><CardDescription>Grouped by module</CardDescription></div>
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter permissions" className="w-56" />
          </CardHeader>
          {Object.keys(grouped).length === 0 ? <EmptyState icon={<LuKeyRound />} title="No permissions match" /> : (
            <div className="divide-y">
              {Object.entries(grouped).map(([module, list]) => {
                const selectable = list.filter((p) => held(p.key));
                const allOn = selectable.length > 0 && selectable.every((p) => current.permissions.has(p.key));
                return (
                  <section key={module}>
                    <div className="flex items-center justify-between bg-muted/40 px-5 py-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{humanize(module)}</h4>
                      {!readOnly && selectable.length > 0 && (
                        <button
                          className="text-xs font-medium text-primary hover:underline cursor-pointer"
                          onClick={() => {
                            const next = new Set(current.permissions);
                            for (const p of selectable) allOn ? next.delete(p.key) : next.add(p.key);
                            update({ permissions: next });
                          }}
                        >
                          {allOn ? 'Clear module' : 'Select all I hold'}
                        </button>
                      )}
                    </div>
                    <ul>
                      {list.map((p) => {
                        const disabled = readOnly || (!held(p.key) && !current.permissions.has(p.key));
                        const row = (
                          <label className={cn('flex items-start gap-3 px-5 py-2.5', disabled ? 'opacity-60' : 'cursor-pointer hover:bg-muted/30')}>
                            <Checkbox className="mt-0.5" checked={current.permissions.has(p.key)} disabled={disabled} onCheckedChange={() => togglePerm(p.key)} />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <code className="text-[12.5px]">{p.key}</code>
                                {p.isCritical && <Badge tone="danger">Critical</Badge>}
                                {!p.scopable && <Badge>Organization-wide</Badge>}
                              </span>
                              <span className="block text-xs text-muted-foreground">{p.description}</span>
                            </span>
                          </label>
                        );
                        return <li key={p.key}>{!readOnly && !held(p.key) ? <Tooltip content="You don’t hold this permission, so you can’t delegate it.">{<div>{row}</div>}</Tooltip> : row}</li>;
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </Card>
      </div>
      {!isNew && (
        <div className="mt-6">
          <h2 className="mb-3 text-base font-semibold">Change history</h2>
          <RoleHistoryForRole roleId={roleId!} />
        </div>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${current.name}?`}
        description={role.data?.activeAssignments ? `Revoke it from its ${role.data.activeAssignments} holder(s) first.` : 'This custom role will be removed. History is kept.'}
        confirmLabel="Delete role"
        destructive
        loading={del.isPending}
        onConfirm={() => del.mutate()}
      />
    </>
  );
}

function RoleHistoryForRole({ roleId }: { roleId: string }) {
  // Reuses the generic history table filtered server-side by roleId.
  const { orgId } = useOrg();
  const q = useQuery({
    queryKey: ['org', orgId, 'role-history', 'role', roleId],
    queryFn: () => api.get<{ items: { id: string; action: string; createdAt: string; actor: { fullName: string } | null; targetMembership: { user: { fullName: string } } | null }[] }>(`/orgs/${orgId}/role-history`, { roleId, pageSize: 20 }),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={3} /></Card>;
  if (!q.data?.items.length) return <Card><CardContent className="text-sm text-muted-foreground">No recorded changes for this role yet.</CardContent></Card>;
  return (
    <Card>
      <ul className="divide-y">
        {q.data.items.map((h) => (
          <li key={h.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
            <span><span className="font-medium">{h.actor?.fullName ?? 'System'}</span> <span className="text-muted-foreground">· {humanize(h.action)}{h.targetMembership ? ` · ${h.targetMembership.user.fullName}` : ''}</span></span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatDate(h.createdAt)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export { RoleHistoryTable };
