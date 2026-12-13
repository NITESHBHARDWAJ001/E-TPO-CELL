import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCheck, LuMail, LuPlus, LuShieldBan, LuShieldPlus, LuTrash2, LuUserCheck, LuUsers, LuX } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Avatar, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, MemberStatusBadge, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { formatDate, formatDateTime, humanize, timeAgo } from '@/lib/utils';
import type { EffectiveScope, Member, MemberDetail, MembershipStatus, Paged, PermissionDef, RoleHistoryEntry } from '@/types/api';
import { RequirePerm, ScopeEditor, useBatches, useDepartments, useRoles, useScopeText, type ScopeValue } from './shared';

// ───────────────────────── Members list ─────────────────────────
export function MembersPage() {
  return (
    <RequirePerm perm="membership.read">
      <MembersList />
    </RequirePerm>
  );
}

function MembersList() {
  const { orgId, can, path } = useOrg();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const depts = useDepartments();
  const batches = useBatches();
  const status = params.get('status') ?? '';
  const userType = params.get('userType') ?? '';
  const departmentId = params.get('departmentId') ?? '';
  const batchId = params.get('batchId') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const sort = params.get('sort') ?? 'createdAt';
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
    setSelected([]);
  };

  const list = useQuery({
    queryKey: ['org', orgId, 'members', { status, userType, departmentId, batchId, q, page, sort }],
    queryFn: () =>
      api.get<Paged<Member> & { statusCounts: Partial<Record<MembershipStatus, number>> }>(`/orgs/${orgId}/members`, {
        status, userType, departmentId, batchId, q, page, sort: sort === 'createdAt' ? undefined : sort, order: sort === 'name' ? 'asc' : 'desc',
      }),
    placeholderData: keepPreviousData,
  });

  const pendingOnPage = list.data?.items.filter((m) => m.status === 'PENDING_VERIFICATION') ?? [];
  const bulkVerify = async (decision: 'APPROVE' | 'REJECT') => {
    setBulkBusy(true);
    const results = await Promise.allSettled(selected.map((id) => api.post(`/orgs/${orgId}/members/${id}/verify`, { decision })));
    const failed = results.filter((r) => r.status === 'rejected').length;
    setBulkBusy(false);
    setSelected([]);
    qc.invalidateQueries({ queryKey: ['org', orgId] });
    if (failed) toast.error(`${results.length - failed} processed, ${failed} failed (you may lack scope for some members)`);
    else toast.success(`${results.length} request${results.length === 1 ? '' : 's'} ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
  };

  const counts = list.data?.statusCounts ?? {};
  return (
    <>
      <PageHeader
        title="Members"
        description="People in this organization within your access scope."
        actions={
          <Can perm="membership.invite">
            <Button asChild><Link to={path('/invitations?new=1')}><LuPlus /> Invite people</Link></Button>
          </Can>
        }
      />
      <Card>
        <div className="flex gap-1 overflow-x-auto border-b px-3 pt-2">
          {([['', 'All'], ['ACTIVE', 'Active'], ['PENDING_VERIFICATION', 'Pending verification'], ['SUSPENDED', 'Suspended'], ['REJECTED', 'Rejected']] as const).map(([v, l]) => (
            <button
              key={v}
              onClick={() => set('status', v)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium cursor-pointer ${status === v ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {l}
              {v && counts[v as MembershipStatus] ? <span className="rounded bg-muted px-1.5 text-[11px] tabular">{counts[v as MembershipStatus]}</span> : null}
            </button>
          ))}
        </div>
        <div className="grid gap-2 border-b p-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
          <SearchInput value={q} onChange={(v) => set('q', v)} placeholder="Name, email, student or employee ID" />
          <Select value={userType} onChange={(e) => set('userType', e.target.value)} aria-label="Member type">
            <option value="">All types</option>
            <option value="ORGANIZATION_STAFF">Staff</option>
            <option value="STUDENT_ALUMNI">Students & alumni</option>
          </Select>
          <Select value={departmentId} onChange={(e) => set('departmentId', e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}
          </Select>
          <Select value={batchId} onChange={(e) => set('batchId', e.target.value)} aria-label="Batch">
            <option value="">All batches</option>
            {batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select value={sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
            <option value="createdAt">Newest first</option>
            <option value="name">Name A–Z</option>
            <option value="status">Status</option>
          </Select>
        </div>
        {selected.length > 0 && can('membership.verify') && (
          <div className="flex items-center gap-3 border-b bg-accent/40 px-4 py-2 text-sm">
            <span className="font-medium">{selected.length} selected</span>
            <Button size="sm" onClick={() => bulkVerify('APPROVE')} loading={bulkBusy}><LuCheck /> Approve</Button>
            <Button size="sm" variant="outline" onClick={() => bulkVerify('REJECT')} disabled={bulkBusy}><LuX /> Reject</Button>
            <button className="ml-auto text-xs text-muted-foreground hover:text-foreground cursor-pointer" onClick={() => setSelected([])}>Clear</button>
          </div>
        )}
        {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState
            icon={<LuUsers />}
            title={status === 'PENDING_VERIFICATION' ? 'No pending requests' : 'No members match'}
            description={q || userType || departmentId || batchId ? 'Try clearing some filters.' : 'Invite people or share your organization name so they can request to join.'}
          />
        ) : (
          <Table>
            <THead>
              <TR>
                {can('membership.verify') && pendingOnPage.length > 0 && (
                  <TH className="w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all pending on this page"
                      className="accent-[var(--primary)]"
                      checked={pendingOnPage.length > 0 && pendingOnPage.every((m) => selected.includes(m.id))}
                      onChange={(e) => setSelected(e.target.checked ? pendingOnPage.map((m) => m.id) : [])}
                    />
                  </TH>
                )}
                <TH>Member</TH>
                <TH>Type</TH>
                <TH>Department · batch</TH>
                <TH>Roles</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((m) => (
                <TR key={m.id} className="cursor-pointer" data-selected={selected.includes(m.id)} onClick={() => navigate(path(`/members/${m.id}`))}>
                  {can('membership.verify') && pendingOnPage.length > 0 && (
                    <TD onClick={(e) => e.stopPropagation()}>
                      {m.status === 'PENDING_VERIFICATION' && (
                        <input type="checkbox" aria-label={`Select ${m.user.fullName}`} className="accent-[var(--primary)]" checked={selected.includes(m.id)} onChange={() => setSelected((s) => (s.includes(m.id) ? s.filter((x) => x !== m.id) : [...s, m.id]))} />
                      )}
                    </TD>
                  )}
                  <TD>
                    <div className="flex items-center gap-3">
                      <Avatar name={m.user.fullName} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{m.user.fullName}</div>
                        <div className="truncate text-xs text-muted-foreground">{m.user.email}{m.studentId ? ` · ${m.studentId}` : ''}</div>
                      </div>
                    </div>
                  </TD>
                  <TD className="text-muted-foreground">{m.userType === 'ORGANIZATION_STAFF' ? m.title || 'Staff' : 'Student / Alumni'}</TD>
                  <TD className="text-muted-foreground">{[m.department?.code, m.batch?.name].filter(Boolean).join(' · ') || '—'}</TD>
                  <TD>
                    <div className="flex max-w-64 flex-wrap gap-1">
                      {m.roles.length ? m.roles.map((r) => <Badge key={r.id} tone={r.role.isProtected ? 'primary' : 'neutral'}>{r.role.name}</Badge>) : <span className="text-xs text-muted-foreground">—</span>}
                    </div>
                  </TD>
                  <TD><MemberStatusBadge status={m.status} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={(p) => set('page', String(p))} />}
      </Card>
    </>
  );
}

// ───────────────────────── Member detail ─────────────────────────
export function MemberDetailPage() {
  return (
    <RequirePerm perm="membership.read">
      <MemberDetail />
    </RequirePerm>
  );
}

function MemberDetail() {
  const { membershipId } = useParams();
  const { orgId, me, can } = useOrg();
  const qc = useQueryClient();
  const scopeText = useScopeText();
  const q = useQuery({ queryKey: ['org', orgId, 'member', membershipId], queryFn: () => api.get<MemberDetail>(`/orgs/${orgId}/members/${membershipId}`) });
  const [verifyOpen, setVerifyOpen] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [statusOpen, setStatusOpen] = useState<'ACTIVE' | 'SUSPENDED' | null>(null);
  const [note, setNote] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [editScope, setEditScope] = useState<{ id: string; scope: ScopeValue; name: string } | null>(null);
  const [revoke, setRevoke] = useState<{ id: string; name: string } | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const isSelf = q.data?.id === me.membershipId;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['org', orgId, 'member', membershipId] });
    qc.invalidateQueries({ queryKey: ['org', orgId, 'members'] });
    qc.invalidateQueries({ queryKey: ['org', orgId, 'effective', membershipId] });
    qc.invalidateQueries({ queryKey: ['org', orgId, 'role-history'] });
  };
  const verify = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/members/${membershipId}/verify`, { decision: verifyOpen, note: note || undefined }),
    onSuccess: () => { toast.success(verifyOpen === 'APPROVE' ? 'Membership approved' : 'Membership rejected'); setVerifyOpen(null); setNote(''); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setStatus = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/members/${membershipId}/status`, { status: statusOpen, reason: note }),
    onSuccess: () => { toast.success('Member status updated'); setStatusOpen(null); setNote(''); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const updateScope = useMutation({
    mutationFn: () => api.patch(`/orgs/${orgId}/members/${membershipId}/roles/${editScope!.id}`, editScope!.scope),
    onSuccess: () => { toast.success('Scope updated'); setEditScope(null); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revokeRole = useMutation({
    mutationFn: () => api.delete(`/orgs/${orgId}/members/${membershipId}/roles/${revoke!.id}`, { reason: note || undefined }),
    onSuccess: () => { toast.success('Role revoked'); setRevoke(null); setNote(''); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeOverride = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/members/${membershipId}/overrides/${id}`),
    onSuccess: () => { toast.success('Override removed'); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <Card><TableSkeleton /></Card>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const m = q.data!;
  const canAssign = can('role.assign') && !isSelf && m.status === 'ACTIVE';

  return (
    <>
      <PageHeader
        title={m.user.fullName}
        eyebrow={<span className="flex items-center gap-2">{m.userType === 'ORGANIZATION_STAFF' ? 'Staff member' : 'Student / Alumni'} <MemberStatusBadge status={m.status} />{isSelf && <Badge tone="teal">You</Badge>}</span>}
        description={m.user.email}
        actions={
          <>
            {m.status === 'PENDING_VERIFICATION' && can('membership.verify') && !isSelf && (
              <>
                <Button variant="outline" onClick={() => setVerifyOpen('REJECT')}><LuX /> Reject</Button>
                <Button onClick={() => setVerifyOpen('APPROVE')}><LuUserCheck /> Approve</Button>
              </>
            )}
            {m.status === 'ACTIVE' && can('membership.manage') && !isSelf && <Button variant="outline" onClick={() => setStatusOpen('SUSPENDED')}><LuShieldBan /> Suspend</Button>}
            {m.status === 'SUSPENDED' && can('membership.manage') && !isSelf && <Button onClick={() => setStatusOpen('ACTIVE')}>Reactivate</Button>}
          </>
        }
      />
      <Tabs defaultValue="access">
        <TabsList className="mb-5">
          <TabsTrigger value="access">Roles & access</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
          {can('role.read') && <TabsTrigger value="effective">Effective permissions</TabsTrigger>}
          {can('role.read') && <TabsTrigger value="history">History</TabsTrigger>}
        </TabsList>

        <TabsContent value="access" className="space-y-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Assigned roles</CardTitle>
                <CardDescription>Permissions from all roles combine. Each assignment has its own scope.</CardDescription>
              </div>
              {canAssign && <Button size="sm" onClick={() => setAssignOpen(true)}><LuPlus /> Assign role</Button>}
            </CardHeader>
            {isSelf && <div className="border-b bg-muted/40 px-5 py-2 text-xs text-muted-foreground">You can’t change your own roles. Another authorised member must do it.</div>}
            {m.roles.length === 0 ? (
              <EmptyState title="No roles" description={m.status === 'ACTIVE' ? 'This member has no permissions until a role is assigned.' : 'Roles can be assigned once the membership is active.'} />
            ) : (
              <Table>
                <THead><TR><TH>Role</TH><TH>Scope</TH><TH>Assigned</TH><TH className="w-40" /></TR></THead>
                <TBody>
                  {m.roles.map((r) => (
                    <TR key={r.id}>
                      <TD><span className="font-medium">{r.role.name}</span> {r.role.isProtected && <Badge tone="primary">Protected</Badge>} {!r.role.isSystem && <Badge>Custom</Badge>}</TD>
                      <TD className="text-muted-foreground">{scopeText(r)}</TD>
                      <TD className="text-muted-foreground">{formatDate(r.assignedAt)}</TD>
                      <TD className="text-right">
                        {can('role.assign') && !isSelf && (
                          <div className="flex justify-end gap-1">
                            {!r.role.isProtected && <Button size="sm" variant="ghost" onClick={() => setEditScope({ id: r.id, name: r.role.name, scope: { scopeType: r.scopeType, departmentIds: r.departmentIds, batchIds: r.batchIds } })}>Scope</Button>}
                            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRevoke({ id: r.id, name: r.role.name })}>Revoke</Button>
                          </div>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Permission overrides</CardTitle>
                <CardDescription>Exceptions to role permissions. DENY always wins over any role or GRANT.</CardDescription>
              </div>
              {canAssign && <Button size="sm" variant="outline" onClick={() => setOverrideOpen(true)}><LuShieldPlus /> Add override</Button>}
            </CardHeader>
            {m.overrides.length === 0 ? (
              <CardContent className="text-sm text-muted-foreground">No overrides. Roles alone define this member’s access.</CardContent>
            ) : (
              <Table>
                <THead><TR><TH>Permission</TH><TH>Effect</TH><TH>Scope</TH><TH>Reason</TH><TH>Expires</TH><TH className="w-12" /></TR></THead>
                <TBody>
                  {m.overrides.map((o) => (
                    <TR key={o.id}>
                      <TD><code className="text-xs">{o.permission.key}</code></TD>
                      <TD><Badge tone={o.effect === 'DENY' ? 'danger' : 'success'}>{o.effect}</Badge></TD>
                      <TD className="text-muted-foreground">{scopeText(o)}</TD>
                      <TD className="max-w-52 truncate text-muted-foreground" title={o.reason}>{o.reason}</TD>
                      <TD className="text-muted-foreground">{o.expiresAt ? formatDate(o.expiresAt) : 'Never'}</TD>
                      <TD>{can('role.assign') && !isSelf && <Button size="icon-sm" variant="ghost" aria-label="Remove override" onClick={() => removeOverride.mutate(o.id)}><LuTrash2 /></Button>}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="details">
          <MemberDetailsCard m={m} editable={can('membership.manage') && !isSelf} onSaved={invalidate} />
        </TabsContent>
        <TabsContent value="effective"><EffectivePermissions membershipId={m.id} /></TabsContent>
        <TabsContent value="history"><RoleHistoryTable membershipId={m.id} /></TabsContent>
      </Tabs>

      {/* Dialogs */}
      <ConfirmDialog
        open={verifyOpen !== null}
        onOpenChange={(o) => !o && setVerifyOpen(null)}
        title={verifyOpen === 'APPROVE' ? `Approve ${m.user.fullName}?` : `Reject ${m.user.fullName}?`}
        description={verifyOpen === 'APPROVE' ? (m.userType === 'STUDENT_ALUMNI' ? 'They’ll receive the Student role and access to this workspace.' : 'They’ll get access; assign staff roles afterwards.') : 'They won’t get access. They’ll be notified.'}
        confirmLabel={verifyOpen === 'APPROVE' ? 'Approve' : 'Reject'}
        destructive={verifyOpen === 'REJECT'}
        loading={verify.isPending}
        onConfirm={() => verify.mutate()}
      >
        <Field label="Note (optional)" htmlFor="vnote"><Textarea id="vnote" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={statusOpen !== null}
        onOpenChange={(o) => !o && setStatusOpen(null)}
        title={statusOpen === 'SUSPENDED' ? 'Suspend member' : 'Reactivate member'}
        description={statusOpen === 'SUSPENDED' ? 'They lose access to this organization immediately. Their roles are kept.' : 'They regain access with their existing roles.'}
        confirmLabel={statusOpen === 'SUSPENDED' ? 'Suspend' : 'Reactivate'}
        destructive={statusOpen === 'SUSPENDED'}
        loading={setStatus.isPending}
        onConfirm={() => (note.trim().length >= 5 ? setStatus.mutate() : toast.error('Add a reason (at least 5 characters)'))}
      >
        <Field label="Reason" htmlFor="snote"><Textarea id="snote" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!revoke}
        onOpenChange={(o) => !o && setRevoke(null)}
        title={`Revoke ${revoke?.name}?`}
        description="The member loses this role’s permissions immediately. This is recorded in the assignment history."
        confirmLabel="Revoke role"
        destructive
        loading={revokeRole.isPending}
        onConfirm={() => revokeRole.mutate()}
      >
        <Field label="Reason (optional)" htmlFor="rnote"><Input id="rnote" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </ConfirmDialog>
      <Dialog open={!!editScope} onOpenChange={(o) => !o && setEditScope(null)}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>Change scope — {editScope?.name}</DialogTitle></DialogHeader>
          <DialogBody>{editScope && <ScopeEditor value={editScope.scope} onChange={(scope) => setEditScope({ ...editScope, scope })} />}</DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditScope(null)}>Cancel</Button>
            <Button loading={updateScope.isPending} onClick={() => updateScope.mutate()}>Save scope</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AssignRoleDialog open={assignOpen} onOpenChange={setAssignOpen} member={m} onDone={invalidate} />
      <OverrideDialog open={overrideOpen} onOpenChange={setOverrideOpen} member={m} onDone={invalidate} />
    </>
  );
}

function MemberDetailsCard({ m, editable, onSaved }: { m: MemberDetail; editable: boolean; onSaved: () => void }) {
  const { orgId } = useOrg();
  const depts = useDepartments();
  const batches = useBatches();
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ departmentId: m.department?.id ?? '', batchId: m.batch?.id ?? '', title: m.title ?? '', studentId: m.studentId ?? '', employeeId: m.employeeId ?? '' });
  const save = useMutation({
    mutationFn: () => api.patch(`/orgs/${orgId}/members/${m.id}`, {
      departmentId: form.departmentId || null, batchId: form.batchId || null, title: form.title || null, studentId: form.studentId || null, employeeId: form.employeeId || null,
    }),
    onSuccess: () => { toast.success('Member updated'); setEdit(false); onSaved(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Membership details</CardTitle>
        {editable && !edit && <Button size="sm" variant="outline" onClick={() => setEdit(true)}>Edit</Button>}
      </CardHeader>
      <CardContent>
        {edit ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Department" htmlFor="d"><Select id="d" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}><option value="">None</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}</Select></Field>
            <Field label="Batch" htmlFor="b"><Select id="b" value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })}><option value="">None</option>{batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
            {m.userType === 'STUDENT_ALUMNI' ? (
              <Field label="Student ID" htmlFor="sid"><Input id="sid" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} /></Field>
            ) : (
              <>
                <Field label="Designation" htmlFor="t"><Input id="t" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
                <Field label="Employee ID" htmlFor="eid"><Input id="eid" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} /></Field>
              </>
            )}
            <div className="flex gap-2 sm:col-span-2">
              <Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
              <Button variant="outline" onClick={() => setEdit(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <KeyValue
            items={[
              { label: 'Department', value: m.department ? `${m.department.code} — ${m.department.name}` : null },
              { label: 'Batch', value: m.batch?.name },
              { label: m.userType === 'STUDENT_ALUMNI' ? 'Student ID' : 'Employee ID', value: m.userType === 'STUDENT_ALUMNI' ? m.studentId : m.employeeId },
              { label: 'Designation', value: m.title },
              { label: 'Email verified', value: m.user.emailVerifiedAt ? 'Yes' : 'No' },
              { label: 'Last sign-in', value: m.user.lastLoginAt ? timeAgo(m.user.lastLoginAt) : 'Never' },
              { label: 'Requested', value: formatDateTime(m.requestedAt) },
              { label: 'Verified', value: m.verifiedAt ? `${formatDateTime(m.verifiedAt)} · ${humanize(m.verificationMethod ?? '')}` : null },
              { label: 'Applicant note', value: m.verificationNote },
            ]}
          />
        )}
      </CardContent>
    </Card>
  );
}

function AssignRoleDialog({ open, onOpenChange, member, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; member: Member; onDone: () => void }) {
  const { orgId } = useOrg();
  const roles = useRoles();
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState<ScopeValue>({ scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] });
  const held = new Set(member.roles.map((r) => r.role.id));
  const options = roles.data?.filter((r) => r.userType === member.userType && !held.has(r.id)) ?? [];
  const role = options.find((r) => r.id === roleId);
  const assign = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/members/${member.id}/roles`, { roleId, ...scope }),
    onSuccess: () => { toast.success(`${role?.name} assigned`); onOpenChange(false); setRoleId(''); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Assign a role to {member.user.fullName}</DialogTitle>
          <DialogDescription>You can only grant permissions you hold yourself, at most as broadly as you hold them.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Field label="Role" htmlFor="role">
            <Select id="role" value={roleId} onChange={(e) => {
              setRoleId(e.target.value);
              const r = options.find((x) => x.id === e.target.value);
              if (r) setScope({ scopeType: r.isProtected ? 'ORGANIZATION' : r.defaultScope, departmentIds: member.department && r.defaultScope === 'DEPARTMENT' ? [member.department.id] : [], batchIds: [] });
            }}>
              <option value="">Select a role</option>
              {options.map((r) => <option key={r.id} value={r.id}>{r.name}{r.isSystem ? '' : ' (custom)'}</option>)}
            </Select>
          </Field>
          {role && (
            <>
              <p className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">{role.description ?? 'Custom role'} · {role.permissions.length} permissions</p>
              <ScopeEditor value={scope} onChange={setScope} lockOrganization={role.isProtected} />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!roleId} loading={assign.isPending} onClick={() => assign.mutate()}>Assign role</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OverrideDialog({ open, onOpenChange, member, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; member: Member; onDone: () => void }) {
  const { orgId, can } = useOrg();
  const perms = useQuery({ queryKey: ['org', orgId, 'permissions'], queryFn: () => api.get<{ items: PermissionDef[] }>(`/orgs/${orgId}/permissions`).then((r) => r.items), enabled: open && can('role.read') });
  const [key, setKey] = useState('');
  const [effect, setEffect] = useState<'GRANT' | 'DENY'>('GRANT');
  const [reason, setReason] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [scope, setScope] = useState<ScopeValue>({ scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] });
  const options = perms.data?.filter((p) => p.allowedUserTypes.includes(member.userType)) ?? [];
  const selected = options.find((p) => p.key === key);
  const save = useMutation({
    mutationFn: () => api.put(`/orgs/${orgId}/members/${member.id}/overrides`, {
      permissionKey: key, effect, reason, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null, ...(effect === 'DENY' ? { scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] } : scope),
    }),
    onSuccess: () => { toast.success('Override saved'); onOpenChange(false); setKey(''); setReason(''); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Permission override</DialogTitle>
          <DialogDescription>Precedence: DENY override → GRANT override → role permissions.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field label="Permission" htmlFor="perm">
              <Select id="perm" value={key} onChange={(e) => setKey(e.target.value)}>
                <option value="">Select a permission</option>
                {options.map((p) => <option key={p.key} value={p.key}>{p.key}</option>)}
              </Select>
            </Field>
            <Field label="Effect" htmlFor="effect">
              <Select id="effect" value={effect} onChange={(e) => setEffect(e.target.value as 'GRANT' | 'DENY')}>
                <option value="GRANT">Grant</option>
                <option value="DENY">Deny</option>
              </Select>
            </Field>
          </div>
          {selected && <p className="text-xs text-muted-foreground">{selected.description}{selected.isCritical && ' · Critical: organization scope only'}</p>}
          {effect === 'GRANT' && selected?.scopable && <ScopeEditor value={scope} onChange={setScope} />}
          <Field label="Reason" htmlFor="oreason" hint="Required — recorded in the audit history."><Input id="oreason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Field label="Expires (optional)" htmlFor="oexp"><Input id="oexp" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} min={new Date().toISOString().slice(0, 10)} /></Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant={effect === 'DENY' ? 'destructive' : 'default'} disabled={!key || reason.trim().length < 5} loading={save.isPending} onClick={() => save.mutate()}>Save override</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EffectivePermissions({ membershipId }: { membershipId: string }) {
  const { orgId } = useOrg();
  const scopeText = useScopeText();
  const q = useQuery({ queryKey: ['org', orgId, 'effective', membershipId], queryFn: () => api.get<Record<string, EffectiveScope>>(`/orgs/${orgId}/members/${membershipId}/effective-permissions`) });
  if (q.isLoading) return <Card><TableSkeleton /></Card>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const entries = Object.entries(q.data!);
  const describe = (s: EffectiveScope) =>
    s.organization ? 'Whole organization' : [
      s.departmentIds.length ? `Departments: ${scopeText({ scopeType: 'DEPARTMENT', departmentIds: s.departmentIds, batchIds: [] })}` : null,
      s.batchIds.length ? `Batches: ${scopeText({ scopeType: 'BATCH', departmentIds: [], batchIds: s.batchIds })}` : null,
      s.assigned ? 'Assigned' : null,
      s.own ? 'Own' : null,
    ].filter(Boolean).join(' · ');
  return (
    <Card>
      <CardHeader><CardTitle>Effective permissions ({entries.length})</CardTitle><CardDescription>Computed from active roles and overrides — exactly what the server enforces.</CardDescription></CardHeader>
      {entries.length === 0 ? <EmptyState title="No effective permissions" description="Inactive memberships or members without roles have no access." /> : (
        <Table>
          <THead><TR><TH>Permission</TH><TH>Scope</TH></TR></THead>
          <TBody>{entries.map(([k, s]) => <TR key={k}><TD><code className="text-xs">{k}</code></TD><TD className="text-muted-foreground">{describe(s)}</TD></TR>)}</TBody>
        </Table>
      )}
    </Card>
  );
}

export function RoleHistoryTable({ membershipId }: { membershipId?: string }) {
  const { orgId, path } = useOrg();
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['org', orgId, 'role-history', membershipId, page],
    queryFn: () => api.get<Paged<RoleHistoryEntry>>(`/orgs/${orgId}/role-history`, { membershipId, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
  });
  const fmt = (v: unknown) => {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.permissions)) return `${o.permissions.length} permissions`;
    if (o.scopeType) return humanize(String(o.scopeType));
    if (o.reason) return `Reason: ${o.reason}`;
    if (o.via) return `via ${humanize(String(o.via))}`;
    return null;
  };
  return (
    <Card>
      {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? (
        <EmptyState title="No role changes recorded yet" />
      ) : (
        <Table>
          <THead><TR><TH>When</TH><TH>Action</TH><TH>Role / permission</TH>{!membershipId && <TH>Member</TH>}<TH>By</TH><TH>Details</TH></TR></THead>
          <TBody>
            {q.data.items.map((h) => (
              <TR key={h.id}>
                <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(h.createdAt)}</TD>
                <TD><Badge tone={h.action.includes('REVOK') || h.action.includes('DELETED') || h.action.includes('REMOVED') ? 'danger' : h.action.includes('ASSIGN') || h.action.includes('CREATED') || h.action.includes('GRANTED') ? 'success' : 'neutral'}>{humanize(h.action)}</Badge></TD>
                <TD><code className="text-xs">{h.roleKey ?? h.permissionKey ?? '—'}</code></TD>
                {!membershipId && <TD>{h.targetMembership ? <Link className="text-primary hover:underline" to={path(`/members/${h.targetMembership.id}`)}>{h.targetMembership.user.fullName}</Link> : '—'}</TD>}
                <TD className="text-muted-foreground">{h.actor?.fullName ?? 'System'}</TD>
                <TD className="text-xs text-muted-foreground">{fmt(h.after) ?? fmt(h.before) ?? '—'}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {q.data && <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />}
    </Card>
  );
}

export function RoleHistoryPage() {
  return (
    <RequirePerm perm="role.read">
      <PageHeader title="Assignment history" description="Every role creation, change, assignment, revocation and permission override in this organization." />
      <RoleHistoryTable />
    </RequirePerm>
  );
}

// ───────────────────────── Invitations ─────────────────────────
interface InvitationRow { id: string; email: string; userType: Member['userType']; status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED'; expiresAt: string; createdAt: string; acceptedAt: string | null; roles: string[]; invitedBy: { fullName: string } | null }

export function InvitationsPage() {
  return (
    <RequirePerm perm="membership.invite">
      <Invitations />
    </RequirePerm>
  );
}

function Invitations() {
  const { orgId, can } = useOrg();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const [revoke, setRevoke] = useState<InvitationRow | null>(null);
  const qc = useQueryClient();
  const open = params.get('new') === '1';
  const setOpen = (o: boolean) => setParams(o ? { new: '1' } : {}, { replace: true });
  const list = useQuery({
    queryKey: ['org', orgId, 'invitations', status, page],
    queryFn: () => api.get<Paged<InvitationRow>>(`/orgs/${orgId}/invitations`, { status: status || undefined, page }),
    placeholderData: keepPreviousData,
  });
  const doRevoke = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/invitations/${id}`),
    onSuccess: () => { toast.success('Invitation revoked'); setRevoke(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'invitations'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const tone = { PENDING: 'warning', ACCEPTED: 'success', REVOKED: 'neutral', EXPIRED: 'neutral' } as const;
  return (
    <>
      <PageHeader title="Invitations" description="Invited people join verified — no approval queue needed." actions={<Button onClick={() => setOpen(true)}><LuMail /> Invite</Button>} />
      <Card>
        <div className="flex gap-1 border-b p-3">
          {[['PENDING', 'Pending'], ['ACCEPTED', 'Accepted'], ['REVOKED', 'Revoked'], ['', 'All']].map(([v, l]) => (
            <Button key={v} size="sm" variant={status === v ? 'secondary' : 'ghost'} onClick={() => { setStatus(v!); setPage(1); }}>{l}</Button>
          ))}
        </div>
        {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState icon={<LuMail />} title="No invitations" action={<Button variant="outline" onClick={() => setOpen(true)}>Invite someone</Button>} />
        ) : (
          <Table>
            <THead><TR><TH>Email</TH><TH>Type</TH><TH>Roles</TH><TH>Invited by</TH><TH>Expires</TH><TH>Status</TH><TH className="w-20" /></TR></THead>
            <TBody>
              {list.data.items.map((i) => (
                <TR key={i.id}>
                  <TD className="font-medium">{i.email}</TD>
                  <TD className="text-muted-foreground">{i.userType === 'ORGANIZATION_STAFF' ? 'Staff' : 'Student / Alumni'}</TD>
                  <TD className="text-muted-foreground">{i.roles.join(', ') || '—'}</TD>
                  <TD className="text-muted-foreground">{i.invitedBy?.fullName ?? 'Platform team'}</TD>
                  <TD className="text-muted-foreground">{i.status === 'ACCEPTED' ? `Accepted ${formatDate(i.acceptedAt)}` : formatDate(i.expiresAt)}</TD>
                  <TD><Badge tone={tone[i.status]}>{humanize(i.status)}</Badge></TD>
                  <TD>{i.status === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => setRevoke(i)}>Revoke</Button>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
      </Card>
      <InviteDialog open={open} onOpenChange={setOpen} canAssignRoles={can('role.assign')} />
      <ConfirmDialog open={!!revoke} onOpenChange={(o) => !o && setRevoke(null)} title={`Revoke invitation to ${revoke?.email}?`} description="The link stops working immediately." confirmLabel="Revoke" destructive loading={doRevoke.isPending} onConfirm={() => revoke && doRevoke.mutate(revoke.id)} />
    </>
  );
}

function InviteDialog({ open, onOpenChange, canAssignRoles }: { open: boolean; onOpenChange: (o: boolean) => void; canAssignRoles: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const roles = useRoles();
  const depts = useDepartments();
  const batches = useBatches();
  const [email, setEmail] = useState('');
  const [userType, setUserType] = useState<Member['userType']>('ORGANIZATION_STAFF');
  const [departmentId, setDepartmentId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState<ScopeValue>({ scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] });
  const roleOptions = roles.data?.filter((r) => r.userType === userType) ?? [];
  const role = roleOptions.find((r) => r.id === roleId);
  const send = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/invitations`, {
      email, userType, departmentId: departmentId || null, batchId: batchId || null, roleGrants: roleId ? [{ roleId, ...scope }] : [],
    }),
    onSuccess: () => {
      toast.success(`Invitation sent to ${email}`);
      qc.invalidateQueries({ queryKey: ['org', orgId, 'invitations'] });
      setEmail(''); setRoleId('');
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to the organization</DialogTitle>
          <DialogDescription>They must sign in or register with this exact email to accept. Links expire after 7 days.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Field label="Email" htmlFor="iemail"><Input id="iemail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Membership type" htmlFor="itype">
              <Select id="itype" value={userType} onChange={(e) => { setUserType(e.target.value as Member['userType']); setRoleId(''); }}>
                <option value="ORGANIZATION_STAFF">Staff</option>
                <option value="STUDENT_ALUMNI">Student / Alumni</option>
              </Select>
            </Field>
            <Field label="Department" htmlFor="idept"><Select id="idept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">None</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</Select></Field>
            <Field label="Batch" htmlFor="ibatch"><Select id="ibatch" value={batchId} onChange={(e) => setBatchId(e.target.value)}><option value="">None</option>{batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
          </div>
          {canAssignRoles ? (
            <>
              <Field label="Role on acceptance (optional)" htmlFor="irole">
                <Select id="irole" value={roleId} onChange={(e) => {
                  setRoleId(e.target.value);
                  const r = roleOptions.find((x) => x.id === e.target.value);
                  if (r) setScope({ scopeType: r.isProtected ? 'ORGANIZATION' : r.defaultScope, departmentIds: departmentId && r.defaultScope === 'DEPARTMENT' ? [departmentId] : [], batchIds: [] });
                }}>
                  <option value="">No role — assign later</option>
                  {roleOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
              </Field>
              {role && <ScopeEditor value={scope} onChange={setScope} lockOrganization={role.isProtected} />}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Roles can be assigned after they join by someone with role-assignment permission.</p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!/\S+@\S+\.\S+/.test(email)} loading={send.isPending} onClick={() => send.mutate()}>Send invitation</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
