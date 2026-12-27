import { TwoFactorCard } from './TwoFactorCard';
import { useState } from 'react';
import { ALL_WORKSPACES, dashboardPath } from '@/lib/dashboard';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { LuArrowRight, LuBell, LuBriefcase, LuBuilding2, LuCircleCheck, LuClock, LuPlus, LuSearch, LuShieldCheck } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, MemberStatusBadge, PageHeader, Pagination, TableSkeleton } from '@/components/shared';
import { useAuth } from '@/lib/auth';
import { api, ApiError, errorMessage } from '@/lib/api';
import { cn, formatDate, timeAgo } from '@/lib/utils';
import { passwordRule } from '@/modules/auth/AuthPages';
import type { Notification, Paged } from '@/types/api';
import { usePush } from './push';
import { PrivacyCard } from './PrivacyCard';

// ── Workspaces home ──
export function WorkspacesPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const only = dashboardPath(user);
  if (only !== '/app' && !params.has('all')) return <Navigate to={only} replace />;
  return <WorkspaceList />;
}

function WorkspaceList() {
  const { user } = useAuth();
  const memberships = user?.memberships ?? [];
  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.fullName.split(' ')[0] ?? ''}`}
        description="Choose a workspace. Access to an organization opens once your membership is verified."
        actions={
          <Button asChild>
            <Link to="/app/join">
              <LuPlus /> Join an organization
            </Link>
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
        {user?.isPlatformAdmin && (
          <Link to="/app/platform">
            <Card className="h-full border-primary/25 p-5 transition-colors hover:border-primary/50">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <LuShieldCheck className="size-5" />
                </span>
                <div>
                  <div className="font-semibold">Platform console</div>
                  <div className="text-xs text-muted-foreground">Super admin</div>
                </div>
                <LuArrowRight className="ml-auto size-4 text-muted-foreground" />
              </div>
            </Card>
          </Link>
        )}
        {(user?.recruiterAccounts ?? []).map((r) => (
          <Link key={r.id} to={`/app/recruiter/${r.id}`}>
            <Card className="h-full p-5 transition-colors hover:border-primary/40">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                  <LuBriefcase className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{r.company.name}</div>
                  <div className="mt-1 text-xs text-muted-foreground">Recruiter portal · {r.organization.name}</div>
                </div>
                <LuArrowRight className="size-4 text-muted-foreground" />
              </div>
            </Card>
          </Link>
        ))}
        {memberships.map((m) => {
          const usable = m.status === 'ACTIVE' && m.organization.status === 'ACTIVE';
          const inner = (
            <Card className={cn('h-full p-5', usable ? 'transition-colors hover:border-primary/40' : 'opacity-90')}>
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <LuBuilding2 className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{m.organization.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <MemberStatusBadge status={m.status} />
                    {m.organization.status !== 'ACTIVE' && <Badge tone="danger">Organization {m.organization.status.toLowerCase()}</Badge>}
                    <Badge>{m.userType === 'ORGANIZATION_STAFF' ? 'Staff' : 'Student / Alumni'}</Badge>
                  </div>
                  {m.roles.length > 0 && <div className="mt-2 truncate text-xs text-muted-foreground">{m.roles.map((r) => r.name).join(' · ')}</div>}
                  {m.status === 'PENDING_VERIFICATION' && (
                    <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <LuClock className="size-3.5" /> Waiting for the institution to verify your membership
                    </div>
                  )}
                </div>
                {usable && <LuArrowRight className="size-4 text-muted-foreground" />}
              </div>
            </Card>
          );
          return usable ? (
            <Link key={m.id} to={`/app/org/${m.organization.id}`}>
              {inner}
            </Link>
          ) : (
            <div key={m.id}>{inner}</div>
          );
        })}
      </div>
      {memberships.length === 0 && !user?.isPlatformAdmin && !user?.recruiterAccounts?.length && (
        <Card className="mt-2">
          <EmptyState
            icon={<LuBuilding2 />}
            title="You’re not part of an organization yet"
            description="Search for your college and request to join. If you received an invitation email, open the link in it instead."
            action={
              <Button asChild>
                <Link to="/app/join">Find my institution</Link>
              </Button>
            }
          />
        </Card>
      )}
    </>
  );
}

// ── Join organization ──
interface OrgHit { id: string; name: string; shortName: string | null; city: string | null; state: string | null }
interface JoinOptions {
  id: string;
  name: string;
  city: string | null;
  departments: { id: string; code: string; name: string }[];
  batches: { id: string; name: string; departmentId: string | null; graduationYear: number }[];
  policy: { requireStudentId: boolean; allowStaffJoinRequests: boolean; emailDomains: string[] };
}

const joinSchema = z.object({
  userType: z.enum(['STUDENT_ALUMNI', 'ORGANIZATION_STAFF']),
  studentId: z.string().trim().optional(),
  employeeId: z.string().trim().optional(),
  title: z.string().trim().optional(),
  departmentId: z.string().optional(),
  batchId: z.string().optional(),
  note: z.string().trim().max(500).optional(),
});
type JoinForm = z.infer<typeof joinSchema>;

export function JoinOrganizationPage() {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const search = useQuery({
    queryKey: ['public-orgs', q],
    queryFn: () => api.get<{ items: OrgHit[] }>('/public/organizations', { q }),
    enabled: q.trim().length >= 2,
  });
  return (
    <>
      <PageHeader title="Join an organization" description="Find your institution and send a membership request. An authorised member will verify it." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[1fr_1.3fr]">
        <Card>
          <CardHeader>
            <CardTitle>1. Find your institution</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <LuSearch className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8" placeholder="College name or city (min. 2 letters)" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            </div>
            {search.isFetching && <TableSkeleton rows={3} cols={1} />}
            {search.data?.items.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No active institutions match “{q}”.</p>}
            <ul className="space-y-1.5">
              {search.data?.items.map((o) => (
                <li key={o.id}>
                  <button
                    onClick={() => setSelected(o.id)}
                    className={cn('w-full rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-muted/60 cursor-pointer', selected === o.id && 'border-primary bg-primary/5')}
                  >
                    <div className="text-sm font-medium">{o.name}</div>
                    <div className="text-xs text-muted-foreground">{[o.city, o.state].filter(Boolean).join(', ')}</div>
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {selected ? <JoinForm orgId={selected} /> : (
          <Card>
            <EmptyState icon={<LuBuilding2 />} title="Select your institution" description="Membership details appear here once you choose an institution." />
          </Card>
        )}
      </div>
    </>
  );
}

function JoinForm({ orgId }: { orgId: string }) {
  const { reload } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const opts = useQuery({ queryKey: ['join-options', orgId], queryFn: () => api.get<JoinOptions>(`/memberships/join-options/${orgId}`) });
  const { register, handleSubmit, watch, formState } = useForm<JoinForm>({ resolver: zodResolver(joinSchema), defaultValues: { userType: 'STUDENT_ALUMNI' } });
  const userType = watch('userType');
  const deptId = watch('departmentId');

  if (opts.isLoading) return <Card><TableSkeleton rows={5} cols={1} /></Card>;
  if (opts.error) return <Card><ErrorState error={opts.error} onRetry={opts.refetch} /></Card>;
  const o = opts.data!;
  const batches = o.batches.filter((b) => !deptId || !b.departmentId || b.departmentId === deptId);

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    if (v.userType === 'STUDENT_ALUMNI' && o.policy.requireStudentId && !v.studentId) {
      setError('Your student ID / roll number is required by this institution.');
      return;
    }
    try {
      const payload = Object.fromEntries(Object.entries({ ...v, organizationId: orgId }).filter(([, x]) => x !== '' && x !== undefined));
      const r = await api.post<{ status: string }>('/memberships/join', payload);
      await reload();
      toast.success(r.status === 'ACTIVE' ? `You’ve joined ${o.name}` : 'Request sent — you’ll be notified once it’s verified');
      navigate(r.status === 'ACTIVE' ? `/app/org/${orgId}` : ALL_WORKSPACES);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : errorMessage(e));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>2. Membership details — {o.name}</CardTitle>
        {o.policy.emailDomains.length > 0 && (
          <CardDescription>Accounts using {o.policy.emailDomains.map((d) => `@${d}`).join(', ')} are easier for the institution to verify.</CardDescription>
        )}
      </CardHeader>
      <form onSubmit={onSubmit} className="space-y-4 p-5" noValidate>
        <Field label="I am joining as" htmlFor="userType">
          <Select id="userType" {...register('userType')}>
            <option value="STUDENT_ALUMNI">Student or alumnus</option>
            {o.policy.allowStaffJoinRequests && <option value="ORGANIZATION_STAFF">Staff / faculty</option>}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Department" htmlFor="departmentId">
            <Select id="departmentId" {...register('departmentId')}>
              <option value="">Select department</option>
              {o.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
              ))}
            </Select>
          </Field>
          {userType === 'STUDENT_ALUMNI' ? (
            <Field label="Batch" htmlFor="batchId">
              <Select id="batchId" {...register('batchId')}>
                <option value="">Select batch</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Designation" htmlFor="title">
              <Input id="title" placeholder="e.g. Assistant Professor" {...register('title')} />
            </Field>
          )}
        </div>
        {userType === 'STUDENT_ALUMNI' ? (
          <Field label="Student ID / roll number" htmlFor="studentId" required={o.policy.requireStudentId}>
            <Input id="studentId" {...register('studentId')} />
          </Field>
        ) : (
          <Field label="Employee ID" htmlFor="employeeId">
            <Input id="employeeId" {...register('employeeId')} />
          </Field>
        )}
        <Field label="Note for the verifier" htmlFor="note" hint="Optional — anything that helps them confirm who you are.">
          <Textarea id="note" rows={3} {...register('note')} />
        </Field>
        {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" loading={formState.isSubmitting}>Send membership request</Button>
      </form>
    </Card>
  );
}

// ── Notifications ──
export function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['notifications', 'list', page, unreadOnly],
    queryFn: () => api.get<Paged<Notification> & { unread: number }>('/notifications', { page, pageSize: 20, unread: unreadOnly ? 'true' : undefined }),
  });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const markRead = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });

  return (
    <>
      <PageHeader
        title="Notifications"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => { setUnreadOnly((u) => !u); setPage(1); }}>
              {unreadOnly ? 'Show all' : 'Unread only'}
            </Button>
            <Button size="sm" onClick={() => readAll.mutate()} disabled={!q.data?.unread} loading={readAll.isPending}>
              Mark all read
            </Button>
          </>
        }
      />
      <BrowserAlerts />
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? (
          <EmptyState icon={<LuBell />} title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} description="Approvals, role changes and verification updates will appear here." />
        ) : (
          <ul className="divide-y">
            {q.data.items.map((n) => (
              <li key={n.id} className={cn('flex items-start gap-3 px-5 py-4', !n.readAt && 'bg-accent/25')}>
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-teal')} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{n.title}</div>
                  {n.body && <div className="mt-0.5 text-sm text-muted-foreground">{n.body}</div>}
                  <div className="mt-1 text-xs text-muted-foreground">{timeAgo(n.createdAt)}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {n.link && <Button size="sm" variant="ghost" onClick={() => { if (!n.readAt) markRead.mutate(n.id); navigate(n.link!); }}>Open</Button>}
                  {!n.readAt && <Button size="sm" variant="ghost" onClick={() => markRead.mutate(n.id)}>Mark read</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {q.data && <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />}
      </Card>
    </>
  );
}

// ── Account & security ──
const profileSchema = z.object({ fullName: z.string().trim().min(2, 'Enter your name'), phone: z.string().trim().regex(/^[+0-9 ()-]*$/, 'Invalid phone number').optional() });
const pwSchema = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: passwordRule, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function AccountPage() {
  const { user, reload } = useAuth();
  const profile = useForm<z.infer<typeof profileSchema>>({ resolver: zodResolver(profileSchema), values: { fullName: user?.fullName ?? '', phone: user?.phone ?? '' } });
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });

  return (
    <>
      <PageHeader title="Account & security" description="Your account is shared across every organization you belong to." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>
              {user?.email}{' '}
              {user?.emailVerified ? (
                <Badge tone="success" className="ml-1"><LuCircleCheck className="size-3" /> Verified</Badge>
              ) : (
                <Badge tone="warning" className="ml-1">Not verified</Badge>
              )}
            </CardDescription>
          </CardHeader>
          <form
            className="space-y-4 p-5"
            onSubmit={profile.handleSubmit(async (v) => {
              try {
                await api.patch('/auth/me', { fullName: v.fullName, phone: v.phone || null });
                await reload();
                toast.success('Profile updated');
              } catch (e) {
                toast.error(errorMessage(e));
              }
            })}
          >
            <Field label="Full name" htmlFor="fullName" error={profile.formState.errors.fullName?.message}>
              <Input id="fullName" {...profile.register('fullName')} />
            </Field>
            <Field label="Phone" htmlFor="phone" error={profile.formState.errors.phone?.message}>
              <Input id="phone" type="tel" {...profile.register('phone')} />
            </Field>
            <div className="text-xs text-muted-foreground">Member since {formatDate(user?.createdAt)}</div>
            <Button type="submit" loading={profile.formState.isSubmitting}>Save changes</Button>
          </form>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>Changing your password signs you out on all other devices.</CardDescription>
          </CardHeader>
          <form
            className="space-y-4 p-5"
            onSubmit={pw.handleSubmit(async (v) => {
              try {
                await api.post('/auth/change-password', { currentPassword: v.currentPassword, newPassword: v.newPassword });
                pw.reset();
                toast.success('Password changed');
              } catch (e) {
                pw.setError('currentPassword', { message: errorMessage(e) });
              }
            })}
          >
            <Field label="Current password" htmlFor="currentPassword" error={pw.formState.errors.currentPassword?.message}>
              <Input id="currentPassword" type="password" autoComplete="current-password" {...pw.register('currentPassword')} />
            </Field>
            <Field label="New password" htmlFor="newPassword" error={pw.formState.errors.newPassword?.message}>
              <Input id="newPassword" type="password" autoComplete="new-password" {...pw.register('newPassword')} />
            </Field>
            <Field label="Confirm new password" htmlFor="confirmPw" error={pw.formState.errors.confirm?.message}>
              <Input id="confirmPw" type="password" autoComplete="new-password" {...pw.register('confirm')} />
            </Field>
            <Button type="submit" loading={pw.formState.isSubmitting}>Update password</Button>
          </form>
        </Card>
        <TwoFactorCard />
        <PrivacyCard />
      </div>
    </>
  );
}

const PUSH_NOTE: Record<string, string> = {
  unsupported: 'This browser does not support background notifications. On iPhone, add the site to your Home Screen first.',
  'server-off': 'Browser notifications are not enabled on this server yet. Ask your administrator.',
  blocked: 'Notifications are blocked for this site. Allow them in the site settings of your browser, then reload.',
};

function BrowserAlerts() {
  const qc = useQueryClient();
  const push = usePush();
  const prefs = useQuery({ queryKey: ['notifications', 'prefs'], queryFn: () => api.get<{ items: { label: string; push: boolean }[] }>('/notifications/preferences'), enabled: push.state === 'on' });
  const toggle = useMutation({
    mutationFn: (v: { label: string; push: boolean }) => api.put('/notifications/preferences', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', 'prefs'] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ sent: number }>('/notifications/push/test'),
    onSuccess: (r) => (r.sent ? toast.success('Test sent. It should appear in a moment.') : toast.error('Nothing was delivered to this browser.')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = (fn: () => Promise<void>) => fn().catch((e) => toast.error(errorMessage(e)));

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Browser notifications</CardTitle>
        <CardDescription>Get alerts as pop-ups from your browser, even when this tab is closed. They are copies of the notifications below, so nothing is lost if you miss one.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {PUSH_NOTE[push.state] && <p className="text-sm text-muted-foreground">{PUSH_NOTE[push.state]}</p>}
        {push.state === 'off' && <Button size="sm" loading={push.busy} onClick={() => run(push.enable)}><LuBell /> Turn on for this browser</Button>}
        {push.state === 'on' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success">On for this browser</Badge>
              <Button size="sm" variant="outline" loading={test.isPending} onClick={() => test.mutate()}>Send a test</Button>
              <Button size="sm" variant="outline" loading={push.busy} onClick={() => run(push.disable)}>Turn off</Button>
            </div>
            <div>
              <div className="mb-1 text-sm font-medium">Which alerts</div>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-1 sm:grid-cols-2">
                {prefs.data?.items.map((p) => (
                  <label key={p.label} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={p.push} disabled={toggle.isPending} onChange={(e) => toggle.mutate({ label: p.label, push: e.target.checked })} />
                    {p.label}
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
