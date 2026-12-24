import { FormDialog } from '../students/form';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import {
  LuBuilding2, LuCircleCheck, LuCircleX, LuExternalLink, LuFileClock, LuInbox, LuMessageSquareMore, LuPlugZap, LuSend, LuUsers,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Avatar, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, humanize, timeAgo } from '@/lib/utils';
import type { AuditEntry, OrgStatus, Paged, RegistrationRequest } from '@/types/api';

interface PlatformStats {
  organizations: { total: number; active: number; suspended: number; deactivated: number; pendingRequests: number; infoRequested: number };
  users: { total: number; activeStaffMemberships: number; activeStudentAlumniMemberships: number };
  growth: { month: string; organizations: number; users: number }[];
  integrations: { key: string; name: string; configured: boolean; detail: string }[];
}

export function PlatformDashboard() {
  const q = useQuery({ queryKey: ['platform', 'stats'], queryFn: () => api.get<PlatformStats>('/platform/stats') });
  if (q.isLoading) return <><PageHeader title="Platform overview" /><Card><TableSkeleton /></Card></>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const s = q.data!;
  const monthLabel = (m: string) => new Date(`${m}-01`).toLocaleString('en', { month: 'short' });
  const hasGrowth = s.growth.some((g) => g.organizations || g.users);
  return (
    <>
      <PageHeader title="Platform overview" description="Organizations, users and integration health across the platform." eyebrow="Super admin" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Pending requests" value={s.organizations.pendingRequests} hint={`${s.organizations.infoRequested} awaiting more information`} icon={<LuInbox />} to="/app/platform/requests" />
        <StatCard label="Active organizations" value={s.organizations.active} hint={`${s.organizations.total} total`} icon={<LuBuilding2 />} to="/app/platform/organizations" />
        <StatCard label="Suspended / deactivated" value={s.organizations.suspended + s.organizations.deactivated} hint={`${s.organizations.suspended} suspended · ${s.organizations.deactivated} deactivated`} icon={<LuCircleX />} />
        <StatCard label="Registered users" value={s.users.total} hint={`${s.users.activeStaffMemberships} staff · ${s.users.activeStudentAlumniMemberships} student/alumni memberships`} icon={<LuUsers />} to="/app/platform/users" />
      </div>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Growth — last 6 months</CardTitle>
            <CardDescription>New organizations and user accounts per month</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {hasGrowth ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={s.growth.map((g) => ({ ...g, label: monthLabel(g.month) }))} barGap={4}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} stroke="var(--muted-foreground)" />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} width={32} stroke="var(--muted-foreground)" />
                  <RTooltip cursor={{ fill: 'var(--muted)' }} contentStyle={{ borderRadius: 8, border: '1px solid var(--border)', background: 'var(--popover)', fontSize: 12 }} />
                  <Bar dataKey="organizations" name="Organizations" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="users" name="Users" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState className="h-full py-0" title="No activity in this period" description="Growth appears here as organizations are approved and users sign up." />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Integration health</CardTitle>
            <CardDescription>Optional services configured on the server</CardDescription>
          </CardHeader>
          <ul className="divide-y">
            {s.integrations.map((i) => (
              <li key={i.key} className="flex items-start gap-3 px-5 py-3">
                <LuPlugZap className={i.configured ? 'mt-0.5 size-4 text-success' : 'mt-0.5 size-4 text-muted-foreground'} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{i.name}</div>
                  <div className="text-xs text-muted-foreground">{i.detail}</div>
                </div>
                <Badge tone={i.configured ? 'success' : 'neutral'}>{i.configured ? 'Configured' : 'Not configured'}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

const requestTone: Record<RegistrationRequest['status'], 'warning' | 'primary' | 'success' | 'danger'> = {
  PENDING: 'warning',
  INFO_REQUESTED: 'primary',
  APPROVED: 'success',
  REJECTED: 'danger',
};
const RequestStatus = ({ s }: { s: RegistrationRequest['status'] }) => <Badge tone={requestTone[s]}>{humanize(s)}</Badge>;

export function RequestsPage() {
  const [status, setStatus] = useState<string>('PENDING');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ['platform', 'requests', status, q, page],
    queryFn: () => api.get<Paged<RegistrationRequest>>('/platform/organization-requests', { status: status || undefined, q, page, order: 'desc' }),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Registration requests" description="Review institutions that asked to join the platform." />
      <Card>
        <div className="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-center">
          <div className="flex gap-1 overflow-x-auto">
            {[['PENDING', 'Pending'], ['INFO_REQUESTED', 'Info requested'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['', 'All']].map(([v, l]) => (
              <Button key={v} size="sm" variant={status === v ? 'secondary' : 'ghost'} onClick={() => { setStatus(v!); setPage(1); }}>
                {l}
              </Button>
            ))}
          </div>
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search institution, email, city" className="sm:ml-auto sm:w-72" />
        </div>
        {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState icon={<LuInbox />} title="No requests here" description={status === 'PENDING' ? 'New registration requests will appear here for review.' : 'Try another filter.'} />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Institution</TH>
                <TH>Contact</TH>
                <TH>Submitted</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((r) => (
                <TR key={r.id} className="cursor-pointer" onClick={() => navigate(`/app/platform/requests/${r.id}`)}>
                  <TD>
                    <div className="font-medium">{r.institutionName}</div>
                    <div className="text-xs text-muted-foreground">{r.city}, {r.state} · {humanize(r.institutionType)}</div>
                  </TD>
                  <TD>
                    <div>{r.contactName}</div>
                    <div className="text-xs text-muted-foreground">{r.contactEmail}</div>
                  </TD>
                  <TD className="text-muted-foreground">{timeAgo(r.createdAt)}</TD>
                  <TD><RequestStatus s={r.status} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}

export function RequestDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [action, setAction] = useState<'approve' | 'reject' | 'request-info' | null>(null);
  const [note, setNote] = useState('');
  const q = useQuery({
    queryKey: ['platform', 'request', id],
    queryFn: () => api.get<RegistrationRequest & { possibleDuplicates: { id: string; name: string; city: string | null; status: OrgStatus }[] }>(`/platform/organization-requests/${id}`),
  });
  const decide = useMutation({
    mutationFn: () => api.post<{ organizationId?: string }>(`/platform/organization-requests/${id}/${action}`, { note: note || undefined }),
    onSuccess: (r) => {
      toast.success(action === 'approve' ? 'Organization approved — admin invitation sent' : action === 'reject' ? 'Request rejected' : 'Information requested');
      qc.invalidateQueries({ queryKey: ['platform'] });
      setAction(null);
      setNote('');
      if (action === 'approve' && r.organizationId) navigate(`/app/platform/organizations/${r.organizationId}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <Card><TableSkeleton /></Card>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const r = q.data!;
  const open = r.status === 'PENDING' || r.status === 'INFO_REQUESTED';

  return (
    <>
      <PageHeader
        title={r.institutionName}
        eyebrow={<>Registration request · <RequestStatus s={r.status} /></>}
        description={`Submitted ${formatDateTime(r.createdAt)}`}
        actions={
          open ? (
            <>
              <Button variant="outline" onClick={() => setAction('request-info')}><LuMessageSquareMore /> Request info</Button>
              <Button variant="outline" onClick={() => setAction('reject')}><LuCircleX /> Reject</Button>
              <Button onClick={() => setAction('approve')}><LuCircleCheck /> Approve</Button>
            </>
          ) : r.organizationId ? (
            <Button variant="outline" asChild><Link to={`/app/platform/organizations/${r.organizationId}`}>Open organization</Link></Button>
          ) : null
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Institution</CardTitle></CardHeader>
            <CardContent>
              <KeyValue
                items={[
                  { label: 'Type', value: humanize(r.institutionType) },
                  { label: 'Approx. students', value: r.estimatedStudents?.toLocaleString('en-IN') },
                  { label: 'Website', value: r.website ? <a href={r.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary hover:underline">{r.website}<LuExternalLink className="size-3" /></a> : null },
                  { label: 'Email domain', value: r.officialEmailDomain },
                  { label: 'Affiliation', value: r.affiliation },
                  { label: 'Accreditation', value: r.accreditation },
                  { label: 'Address', value: [r.addressLine, r.city, r.state, r.postalCode, r.country].filter(Boolean).join(', ') },
                ]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Administrator contact</CardTitle></CardHeader>
            <CardContent>
              <KeyValue
                items={[
                  { label: 'Name', value: r.contactName },
                  { label: 'Designation', value: r.contactDesignation },
                  { label: 'Email', value: r.contactEmail },
                  { label: 'Phone', value: r.contactPhone },
                ]}
              />
              {r.message && <p className="mt-4 whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{r.message}</p>}
            </CardContent>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Verification checklist</CardTitle>
              <CardDescription>Confirm before approving</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>• The website and email domain belong to the institution.</p>
              <p>• The contact email is on the institution’s domain or otherwise confirmed.</p>
              <p>• The contact is authorised to administer the institution’s workspace.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Possible duplicates</CardTitle></CardHeader>
            {r.possibleDuplicates.length === 0 ? (
              <CardContent className="text-sm text-muted-foreground">No existing organizations with a similar name.</CardContent>
            ) : (
              <ul className="divide-y">
                {r.possibleDuplicates.map((d) => (
                  <li key={d.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                    <Link to={`/app/platform/organizations/${d.id}`} className="text-primary hover:underline">{d.name}</Link>
                    <span className="text-xs text-muted-foreground">{d.city} · {humanize(d.status)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {r.reviewNote && (
            <Card>
              <CardHeader><CardTitle>Review note</CardTitle><CardDescription>{formatDateTime(r.reviewedAt)}</CardDescription></CardHeader>
              <CardContent className="whitespace-pre-wrap text-sm">{r.reviewNote}</CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={action !== null} onOpenChange={(o) => !o && setAction(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{action === 'approve' ? 'Approve organization' : action === 'reject' ? 'Reject request' : 'Request more information'}</DialogTitle>
            <DialogDescription>
              {action === 'approve'
                ? `Creates the ${r.institutionName} workspace and emails an Organization Admin invitation to ${r.contactEmail}.`
                : action === 'reject'
                  ? 'The contact will be emailed your note.'
                  : 'The contact will be emailed your questions. The request stays open.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label={action === 'approve' ? 'Internal note (optional)' : 'Note to the institution'} htmlFor="note" required={action !== 'approve'} hint={action !== 'approve' ? 'At least 5 characters.' : undefined}>
              <Textarea id="note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)}>Cancel</Button>
            <Button
              variant={action === 'reject' ? 'destructive' : 'default'}
              disabled={action !== 'approve' && note.trim().length < 5}
              loading={decide.isPending}
              onClick={() => decide.mutate()}
            >
              {action === 'approve' ? 'Approve & invite admin' : action === 'reject' ? 'Reject' : 'Send request'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface OrgRow { id: string; name: string; slug: string; city: string | null; state: string | null; status: OrgStatus; createdAt: string; approvedAt: string | null; activeMembers: number }
const orgTone: Record<OrgStatus, 'success' | 'warning' | 'danger'> = { ACTIVE: 'success', SUSPENDED: 'warning', DEACTIVATED: 'danger' };

export function OrganizationsPage() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ['platform', 'orgs', status, q, page],
    queryFn: () => api.get<Paged<OrgRow>>('/platform/organizations', { status: status || undefined, q, page }),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Organizations" description="Every approved institution workspace on the platform." />
      <Card>
        <div className="flex flex-col gap-3 border-b p-3 sm:flex-row">
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="sm:w-48" aria-label="Filter by status">
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="DEACTIVATED">Deactivated</option>
          </Select>
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name or city" className="sm:ml-auto sm:w-72" />
        </div>
        {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState icon={<LuBuilding2 />} title="No organizations" description="Approved registration requests become organizations." action={<Button variant="outline" asChild><Link to="/app/platform/requests">Review requests</Link></Button>} />
        ) : (
          <Table>
            <THead><TR><TH>Organization</TH><TH>Location</TH><TH className="text-right">Active members</TH><TH>Approved</TH><TH>Status</TH></TR></THead>
            <TBody>
              {list.data.items.map((o) => (
                <TR key={o.id} className="cursor-pointer" onClick={() => navigate(`/app/platform/organizations/${o.id}`)}>
                  <TD><div className="font-medium">{o.name}</div><div className="text-xs text-muted-foreground">{o.slug}</div></TD>
                  <TD className="text-muted-foreground">{[o.city, o.state].filter(Boolean).join(', ') || '—'}</TD>
                  <TD className="text-right tabular">{o.activeMembers}</TD>
                  <TD className="text-muted-foreground">{formatDate(o.approvedAt ?? o.createdAt)}</TD>
                  <TD><Badge tone={orgTone[o.status]}>{humanize(o.status)}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}

interface OrgDetail extends OrgRow {
  contactEmail: string; contactPhone: string | null; website: string | null; statusReason: string | null; affiliation: string | null;
  stats: { members: { userType: string; status: string; _count: number }[]; departments: number; pendingInvites: number };
  admins: { id: string; status: string; user: { fullName: string; email: string } }[];
  recentActivity: { id: string; action: string; entityType: string; createdAt: string; actor: { fullName: string } | null }[];
}

export function OrganizationDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [statusTarget, setStatusTarget] = useState<OrgStatus | null>(null);
  const [reason, setReason] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const q = useQuery({ queryKey: ['platform', 'org', id], queryFn: () => api.get<OrgDetail>(`/platform/organizations/${id}`) });
  const setStatus = useMutation({
    mutationFn: () => api.post(`/platform/organizations/${id}/status`, { status: statusTarget, reason }),
    onSuccess: () => {
      toast.success('Organization status updated');
      qc.invalidateQueries({ queryKey: ['platform'] });
      setStatusTarget(null);
      setReason('');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const invite = useMutation({
    mutationFn: () => api.post(`/platform/organizations/${id}/admin-invitations`, { email: inviteEmail }),
    onSuccess: () => {
      toast.success('Admin invitation sent');
      setInviteOpen(false);
      setInviteEmail('');
      qc.invalidateQueries({ queryKey: ['platform', 'org', id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <Card><TableSkeleton /></Card>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const o = q.data!;
  const count = (t: string) => o.stats.members.filter((m) => m.userType === t && m.status === 'ACTIVE').reduce((a, m) => a + m._count, 0);
  const pending = o.stats.members.filter((m) => m.status === 'PENDING_VERIFICATION').reduce((a, m) => a + m._count, 0);

  return (
    <>
      <PageHeader
        title={o.name}
        eyebrow={<>Organization · <Badge tone={orgTone[o.status]}>{humanize(o.status)}</Badge></>}
        description={o.statusReason && o.status !== 'ACTIVE' ? `Reason: ${o.statusReason}` : undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => setInviteOpen(true)}><LuSend /> Invite admin</Button>
            {o.status === 'ACTIVE' ? (
              <Button variant="outline" onClick={() => setStatusTarget('SUSPENDED')}>Suspend</Button>
            ) : (
              <Button onClick={() => setStatusTarget('ACTIVE')}>Reactivate</Button>
            )}
            {o.status !== 'DEACTIVATED' && <Button variant="destructive" onClick={() => setStatusTarget('DEACTIVATED')}>Deactivate</Button>}
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active staff" value={count('ORGANIZATION_STAFF')} />
        <StatCard label="Active students & alumni" value={count('STUDENT_ALUMNI')} />
        <StatCard label="Pending verification" value={pending} />
        <StatCard label="Departments" value={o.stats.departments} hint={`${o.stats.pendingInvites} pending invitations`} />
      </div>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Organization admins</CardTitle></CardHeader>
          {o.admins.length === 0 ? (
            <EmptyState title="No admin yet" description="The initial admin invitation hasn’t been accepted. You can re-send it." action={<Button size="sm" onClick={() => setInviteOpen(true)}>Invite admin</Button>} />
          ) : (
            <ul className="divide-y">
              {o.admins.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                  <Avatar name={a.user.fullName} />
                  <div className="min-w-0"><div className="text-sm font-medium">{a.user.fullName}</div><div className="text-xs text-muted-foreground">{a.user.email}</div></div>
                  <Badge className="ml-auto" tone={a.status === 'ACTIVE' ? 'success' : 'warning'}>{humanize(a.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
          <CardContent className="border-t">
            <KeyValue items={[{ label: 'Contact email', value: o.contactEmail }, { label: 'Phone', value: o.contactPhone }, { label: 'Website', value: o.website }, { label: 'Affiliation', value: o.affiliation }]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
          {o.recentActivity.length === 0 ? <EmptyState icon={<LuFileClock />} title="No activity yet" /> : (
            <ul className="divide-y">
              {o.recentActivity.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <span><span className="font-medium">{a.actor?.fullName ?? 'System'}</span> <span className="text-muted-foreground">· {humanize(a.action)}</span></span>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={statusTarget !== null}
        onOpenChange={(v) => !v && setStatusTarget(null)}
        title={statusTarget === 'ACTIVE' ? 'Reactivate organization' : statusTarget === 'SUSPENDED' ? 'Suspend organization' : 'Deactivate organization'}
        description={statusTarget === 'ACTIVE' ? 'Members regain access immediately.' : 'All members lose access to this workspace immediately. Data is retained.'}
        confirmLabel={statusTarget === 'ACTIVE' ? 'Reactivate' : statusTarget === 'SUSPENDED' ? 'Suspend' : 'Deactivate'}
        destructive={statusTarget !== 'ACTIVE'}
        loading={setStatus.isPending}
        onConfirm={() => (reason.trim().length >= 5 ? setStatus.mutate() : toast.error('Add a reason (at least 5 characters)'))}
      >
        <Field label="Reason" htmlFor="reason" hint="Shared with the organization’s admins.">
          <Textarea id="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </ConfirmDialog>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Invite an Organization Admin</DialogTitle>
            <DialogDescription>Sends a 14-day invitation link. Any earlier pending invitation to the same email is revoked.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Email" htmlFor="inviteEmail"><Input id="inviteEmail" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} /></Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button loading={invite.isPending} disabled={!/\S+@\S+\.\S+/.test(inviteEmail)} onClick={() => invite.mutate()}>Send invitation</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface UserRow {
  id: string; email: string; fullName: string; status: 'ACTIVE' | 'LOCKED' | 'DISABLED'; emailVerifiedAt: string | null; lastLoginAt: string | null; createdAt: string; totpEnabledAt?: string | null;
  platformAdmin: { id: string } | null; memberships: { status: string; userType: string; organization: { id: string; name: string } }[];
}

export function UsersPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<UserRow | null>(null);
  const [reset, setReset] = useState<UserRow | null>(null);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['platform', 'users', q, page], queryFn: () => api.get<Paged<UserRow>>('/platform/users', { q, page }), placeholderData: keepPreviousData });
  const toggle = useMutation({
    mutationFn: (u: UserRow) => api.post(`/platform/users/${u.id}/status`, { status: u.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED' }),
    onSuccess: () => { toast.success('User updated'); setTarget(null); qc.invalidateQueries({ queryKey: ['platform', 'users'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Users" description="All accounts on the platform. Disabling an account signs it out everywhere." />
      <Card>
        <div className="border-b p-3"><SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name or email" className="sm:w-80" /></div>
        {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState icon={<LuUsers />} title="No users found" />
        ) : (
          <Table>
            <THead><TR><TH>User</TH><TH>Memberships</TH><TH>Last sign-in</TH><TH>Status</TH><TH className="w-28" /></TR></THead>
            <TBody>
              {list.data.items.map((u) => (
                <TR key={u.id}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.fullName} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium">{u.fullName}{u.platformAdmin && <Badge tone="primary">Super admin</Badge>}</div>
                        <div className="text-xs text-muted-foreground">{u.email}{!u.emailVerifiedAt && ' · unverified'}</div>
                      </div>
                    </div>
                  </TD>
                  <TD className="max-w-64 truncate text-muted-foreground">{u.memberships.map((m) => m.organization.name).join(', ') || '—'}</TD>
                  <TD className="text-muted-foreground">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'Never'}</TD>
                  <TD><Badge tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>{humanize(u.status)}</Badge>{u.totpEnabledAt && <div className="mt-0.5 text-xs text-muted-foreground">two-step on</div>}</TD>
                  <TD className="text-right">
                    {u.totpEnabledAt && <Button size="sm" variant="ghost" onClick={() => setReset(u)}>Reset two-step</Button>}
                    {!u.platformAdmin && <Button size="sm" variant="ghost" onClick={() => setTarget(u)}>{u.status === 'DISABLED' ? 'Enable' : 'Disable'}</Button>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
      </Card>
      <FormDialog open={!!reset} onOpenChange={(o) => !o && setReset(null)} title={`Turn off two-step sign-in for ${reset?.fullName ?? ''}?`} description="Only do this after checking who is asking, for example in person or on a number you already have. They are signed out and told." fields={[{ name: 'note', label: 'How did you check it was them?', type: 'textarea', required: true }]} submitLabel="Turn off"
        onSubmit={async (v) => { await api.post(`/platform/users/${reset!.id}/two-factor/reset`, v); toast.success('Two-step sign-in turned off'); qc.invalidateQueries({ queryKey: ['platform', 'users'] }); }} />
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title={target?.status === 'DISABLED' ? `Enable ${target?.fullName}?` : `Disable ${target?.fullName}?`}
        description={target?.status === 'DISABLED' ? 'They will be able to sign in again.' : 'They will be signed out of every device and unable to sign in.'}
        destructive={target?.status !== 'DISABLED'}
        confirmLabel={target?.status === 'DISABLED' ? 'Enable' : 'Disable'}
        loading={toggle.isPending}
        onConfirm={() => target && toggle.mutate(target)}
      />
    </>
  );
}

export function AuditLogTable({ endpoint, queryKey, showOrg }: { endpoint: string; queryKey: unknown[]; showOrg?: boolean }) {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const list = useQuery({ queryKey: [...queryKey, action, page], queryFn: () => api.get<Paged<AuditEntry>>(endpoint, { action, page, pageSize: 25 }), placeholderData: keepPreviousData });
  return (
    <Card>
      <div className="border-b p-3"><Input value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} placeholder="Filter by action prefix, e.g. role. or organization." className="sm:w-96" /></div>
      {list.isLoading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
        <EmptyState icon={<LuFileClock />} title="No audit entries" description="Security-relevant actions are recorded here as they happen." />
      ) : (
        <Table>
          <THead><TR><TH>When</TH><TH>Actor</TH><TH>Action</TH>{showOrg && <TH>Organization</TH>}<TH>Entity</TH><TH>IP</TH></TR></THead>
          <TBody>
            {list.data.items.map((a) => (
              <TR key={a.id} className="cursor-pointer" onClick={() => setOpen(a)}>
                <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(a.createdAt)}</TD>
                <TD>{a.actor?.fullName ?? <span className="text-muted-foreground">{humanize(a.actorType)}</span>}</TD>
                <TD><code className="rounded bg-muted px-1.5 py-0.5 text-xs">{a.action}</code></TD>
                {showOrg && <TD className="text-muted-foreground">{a.organization?.name ?? '—'}</TD>}
                <TD className="text-muted-foreground">{a.entityType}</TD>
                <TD className="text-xs text-muted-foreground">{a.ipAddress ?? '—'}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent side="right">
          <DialogHeader><DialogTitle>{open?.action}</DialogTitle><DialogDescription>{formatDateTime(open?.createdAt)}</DialogDescription></DialogHeader>
          <DialogBody>
            <KeyValue items={[
              { label: 'Actor', value: open?.actor ? `${open.actor.fullName} (${open.actor.email})` : open?.actorType },
              { label: 'Entity', value: `${open?.entityType} ${open?.entityId ?? ''}` },
              { label: 'IP address', value: open?.ipAddress },
            ]} />
            <div className="mt-5 text-xs font-medium text-muted-foreground">Metadata</div>
            <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(open?.metadata ?? {}, null, 2)}</pre>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export const PlatformAuditPage = () => (
  <>
    <PageHeader title="Audit log" description="Platform-wide record of security-relevant actions." />
    <AuditLogTable endpoint="/platform/audit-logs" queryKey={['platform', 'audit']} showOrg />
  </>
);
