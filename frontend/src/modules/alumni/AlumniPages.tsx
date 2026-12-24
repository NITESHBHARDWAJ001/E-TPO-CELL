import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  LuBriefcase, LuCalendarDays, LuDownload, LuExternalLink, LuHandshake, LuLinkedin, LuMapPin, LuMegaphone, LuPencil, LuPlus, LuTrash2, LuUsers,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { Avatar, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { AlumniEvent, AlumniProfile, DirectoryEntry, Mentorship, MentorshipStatus, ProfileResponse, Referral, ReferralDetail } from '@/types/students';
import { RequirePerm, useDepartments } from '../organization/shared';
import { FormDialog, type FieldDef } from '../students/form';

const opt = (...vals: string[]) => vals.map((v) => ({ value: v, label: humanize(v) }));

// ───────────────────────── My alumni profile ─────────────────────────

const ALUMNI_FIELDS: FieldDef[] = [
  { name: 'currentTitle', label: 'Current title', type: 'text' },
  { name: 'currentCompany', label: 'Current company', type: 'text' },
  { name: 'industry', label: 'Industry', type: 'text' },
  { name: 'location', label: 'Location', type: 'text' },
  { name: 'linkedinUrl', label: 'LinkedIn URL', type: 'url', full: true },
  { name: 'bio', label: 'Bio', type: 'textarea' },
  { name: 'mentorshipTopics', label: 'Topics you can help with', type: 'tags', full: true, placeholder: 'e.g. Backend, Interview prep, Higher studies' },
  { name: 'openToMentor', label: 'Students can ask me for mentorship', type: 'checkbox' },
  { name: 'openToReferrals', label: 'I can refer students to roles at my company', type: 'checkbox' },
  { name: 'directoryVisible', label: 'Show me in the alumni directory', type: 'checkbox' },
];
const EMPLOYMENT_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true },
  { name: 'company', label: 'Company', type: 'text', required: true },
  { name: 'location', label: 'Location', type: 'text' },
  { name: 'startDate', label: 'Start', type: 'date', required: true },
  { name: 'isCurrent', label: 'Current position', type: 'checkbox' },
  { name: 'endDate', label: 'End', type: 'date', showIf: (v) => !v.isCurrent },
];

export function AlumniProfilePage() {
  return (
    <RequirePerm perm="alumni.profile.update.own">
      <AlumniProfileInner />
    </RequirePerm>
  );
}

function AlumniProfileInner() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'alumni', 'me'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<AlumniProfile>(`/orgs/${orgId}/alumni/me`) });
  const [dialog, setDialog] = useState<null | 'profile' | 'job'>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const confirm = useMutation({ mutationFn: () => api.post(`/orgs/${orgId}/alumni/me/confirm`), onSuccess: () => { toast.success('Thanks for keeping it current'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/alumni/me/employments/${id}`), onSuccess: () => { setRemoving(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const p = q.data;
  const stale = !p.confirmedAt || Date.now() - new Date(p.confirmedAt).getTime() > 180 * 86_400_000;
  return (
    <>
      <PageHeader title="My alumni profile" description="What students and staff see about you in the alumni network. Your email is shared only inside an accepted mentorship." actions={<Button variant="outline" asChild><Link to={path('/profile')}>Student record</Link></Button>} />
      <Card className="mb-5"><CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm"><div><div className="font-medium">{stale ? 'Is this still right?' : 'Your details are up to date'}</div><p className="text-muted-foreground">{p.confirmedAt ? `You last confirmed this on ${formatDate(p.confirmedAt)}.` : 'You haven’t confirmed this yet.'} Juniors and the college rely on it.</p></div><Button size="sm" variant={stale ? 'default' : 'outline'} loading={confirm.isPending} onClick={() => confirm.mutate()}>Yes, still right</Button></CardContent></Card>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between space-y-0">
              <div><CardTitle>Profile</CardTitle><CardDescription>Class of {p.graduationYear ?? '—'}</CardDescription></div>
              <Button size="sm" variant="outline" onClick={() => setDialog('profile')}><LuPencil /> Edit</Button>
            </CardHeader>
            <CardContent className="pt-0">
              {p.bio && <p className="mb-4 whitespace-pre-line text-sm">{p.bio}</p>}
              <KeyValue items={[
                { label: 'Current role', value: [p.currentTitle, p.currentCompany].filter(Boolean).join(' at ') || '—' },
                { label: 'Industry', value: p.industry ?? '—' },
                { label: 'Location', value: p.location ?? '—' },
                { label: 'LinkedIn', value: p.linkedinUrl ? <a className="text-primary hover:underline" href={p.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow">{p.linkedinUrl}</a> : '—' },
                { label: 'Mentorship topics', value: p.mentorshipTopics.length ? p.mentorshipTopics.join(', ') : '—' },
              ]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-start justify-between space-y-0">
              <div><CardTitle>Career history</CardTitle><CardDescription>Adding a current position updates your headline.</CardDescription></div>
              <Button size="sm" variant="outline" onClick={() => setDialog('job')}><LuPlus /> Add</Button>
            </CardHeader>
            <CardContent className="pt-0">
              {!p.employments.length ? <p className="text-sm text-muted-foreground">No positions yet.</p> : (
                <ul className="divide-y">
                  {p.employments.map((e) => (
                    <li key={e.id} className="flex items-start justify-between gap-3 py-3 text-sm first:pt-0">
                      <div>
                        <div className="font-medium">{e.title} <span className="font-normal text-muted-foreground">· {e.company}</span></div>
                        <div className="text-[12.5px] text-muted-foreground">{formatDate(e.startDate, { month: 'short', year: 'numeric' })} – {e.isCurrent ? 'Present' : e.endDate ? formatDate(e.endDate, { month: 'short', year: 'numeric' }) : '—'}{e.location ? ` · ${e.location}` : ''}</div>
                      </div>
                      <Button size="icon-sm" variant="ghost" aria-label="Delete position" onClick={() => setRemoving(e.id)}><LuTrash2 /></Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader><CardTitle>Visibility</CardTitle></CardHeader>
          <CardContent className="space-y-2 pt-0 text-sm">
            <div className="flex items-center justify-between">Directory {p.directoryVisible ? <Badge tone="success">Visible</Badge> : <Badge>Hidden</Badge>}</div>
            <div className="flex items-center justify-between">Mentorship {p.openToMentor ? <Badge tone="success">Open</Badge> : <Badge>Closed</Badge>}</div>
            <div className="flex items-center justify-between">Referrals {p.openToReferrals ? <Badge tone="success">Open</Badge> : <Badge>Closed</Badge>}</div>
          </CardContent>
        </Card>
      </div>
      <FormDialog open={dialog === 'profile'} onOpenChange={(o) => !o && setDialog(null)} title="Edit alumni profile" fields={ALUMNI_FIELDS} initial={p as unknown as Record<string, unknown>}
        onSubmit={(v) => api.patch(`/orgs/${orgId}/alumni/me`, v).then(refresh)} />
      <FormDialog open={dialog === 'job'} onOpenChange={(o) => !o && setDialog(null)} title="Add a position" fields={EMPLOYMENT_FIELDS}
        onSubmit={(v) => api.post(`/orgs/${orgId}/alumni/me/employments`, v).then(refresh)} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Delete this position?" destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} />
    </>
  );
}

// ───────────────────────── Directory ─────────────────────────

export function AlumniDirectoryPage() {
  return (
    <RequirePerm perm="alumni.read">
      <Directory />
    </RequirePerm>
  );
}

interface Health { total: number; confirmed: number; mentors: number; referrers: number; freshDays: number; years: { year: number | null; total: number; confirmed: number; withCompany: number }[] }

/** How much of the alumni record can be trusted, and a nudge for those who have gone quiet. */
function DetailsHealth({ canAsk }: { canAsk: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [asking, setAsking] = useState<number | 'all' | null>(null);
  const q = useQuery({ queryKey: ['org', orgId, 'alumni-health'], queryFn: () => api.get<Health>(`/orgs/${orgId}/alumni/details-health`) });
  const ask = useMutation({
    mutationFn: () => api.post<{ sent: number; recentlyAsked: number }>(`/orgs/${orgId}/alumni/ask-to-confirm`, asking === 'all' ? {} : { graduationYear: asking }),
    onSuccess: (r) => { toast.success(r.sent ? `Asked ${r.sent} graduate${r.sent === 1 ? '' : 's'}${r.recentlyAsked ? `. ${r.recentlyAsked} were asked recently and left alone.` : ''}` : 'Nobody to ask: everyone has confirmed or was asked recently'); setAsking(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'alumni-health'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const h = q.data;
  if (!h?.total) return null;
  return (
    <Card className="mb-5">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0"><div><CardTitle>How current are these details?</CardTitle><CardDescription>{h.confirmed} of {h.total} graduates confirmed theirs in the last {h.freshDays} days. {h.mentors} will mentor, {h.referrers} can refer.</CardDescription></div>{canAsk && h.confirmed < h.total && <Button size="sm" variant="outline" onClick={() => setAsking('all')}>Ask everyone else</Button>}</CardHeader>
      <CardContent className="pt-0"><ul className="divide-y text-sm">{h.years.map((y) => <li key={y.year ?? 'none'} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><span className="font-medium">{y.year ? `Class of ${y.year}` : 'Year not set'}</span><span className="block text-xs text-muted-foreground">{y.confirmed} of {y.total} confirmed, {y.withCompany} with a company on record</span></span>{canAsk && y.year && y.confirmed < y.total && <Button size="sm" variant="ghost" onClick={() => setAsking(y.year)}>Ask this class</Button>}</li>)}</ul></CardContent>
      <ConfirmDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)} title={asking === 'all' ? 'Ask everyone who hasn’t confirmed?' : `Ask the class of ${asking}?`} description="They get a notification in the app. Anyone asked recently is skipped." confirmLabel="Ask them" loading={ask.isPending} onConfirm={() => ask.mutate()} />
    </Card>
  );
}

function Directory() {
  const { orgId, can, me } = useOrg();
  const depts = useDepartments();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Number(params.get('page') ?? 1);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setParams(n, { replace: true });
  };
  const f = { q: get('q'), graduationYear: get('graduationYear'), departmentId: get('departmentId'), mentorsOnly: get('mentorsOnly'), referralsOnly: get('referralsOnly') };
  const list = useQuery({ queryKey: ['org', orgId, 'alumni-dir', f, page], queryFn: () => api.get<Paged<DirectoryEntry>>(`/orgs/${orgId}/alumni/directory`, { ...f, page }), placeholderData: keepPreviousData });
  const [asking, setAsking] = useState<DirectoryEntry | null>(null);
  const years = Array.from({ length: 30 }, (_, i) => new Date().getFullYear() + 1 - i);
  return (
    <>
      <PageHeader title="Alumni directory" description="Graduates who chose to be listed. Contact happens through mentorship requests and referrals, not by email." />
      {me.userType === 'ORGANIZATION_STAFF' && <DetailsHealth canAsk={can('announcement.create')} />}
      <Card className="mb-5">
        <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_auto_auto]">
          <SearchInput value={f.q} onChange={(v) => set('q', v)} placeholder="Name, company, title or industry" />
          <Select value={f.graduationYear} onChange={(e) => set('graduationYear', e.target.value)} aria-label="Graduation year">
            <option value="">Any year</option>
            {years.map((y) => <option key={y} value={y}>Class of {y}</option>)}
          </Select>
          <Select value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}
          </Select>
          <label className="flex items-center gap-2 px-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={f.mentorsOnly === 'true'} onChange={(e) => set('mentorsOnly', e.target.checked ? 'true' : '')} /> Mentors</label>
          <label className="flex items-center gap-2 px-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={f.referralsOnly === 'true'} onChange={(e) => set('referralsOnly', e.target.checked ? 'true' : '')} /> Refers</label>
        </div>
      </Card>
      {list.isLoading ? <Card><TableSkeleton rows={6} /></Card> : list.error ? <Card><ErrorState error={list.error} onRetry={list.refetch} /></Card> : !list.data?.items.length ? (
        <Card><EmptyState icon={<LuUsers />} title="No alumni found" description={Object.values(f).some(Boolean) ? 'Try clearing some filters.' : 'Alumni appear here after graduating students are moved to alumni and choose to be listed.'} /></Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {list.data.items.map((a) => (
              <Card key={a.membershipId} className="flex flex-col p-4">
                <div className="flex items-start gap-3">
                  <Avatar name={a.fullName} />
                  <div className="min-w-0">
                    <div className="font-semibold">{a.fullName}{a.isSelf && <span className="ml-1 text-[12px] font-normal text-muted-foreground">(you)</span>}</div>
                    <div className="truncate text-[13px] text-muted-foreground">{[a.currentTitle, a.currentCompany].filter(Boolean).join(' at ') || 'Role not shared'}</div>
                    <div className="text-[12.5px] text-muted-foreground">{a.department?.code ?? ''}{a.graduationYear ? ` · Class of ${a.graduationYear}` : ''}</div>
                  </div>
                </div>
                {a.bio && <p className="mt-3 line-clamp-3 text-[13px] text-muted-foreground">{a.bio}</p>}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {a.openToMentor && <Badge tone="teal">Mentors</Badge>}
                  {a.openToReferrals && <Badge tone="primary">Refers</Badge>}
                  {a.mentorshipTopics.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4 text-[13px]">
                  {a.location && <span className="flex items-center gap-1 text-muted-foreground"><LuMapPin className="size-3.5" />{a.location}</span>}
                  {a.linkedinUrl && <a href={a.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 text-primary hover:underline"><LuLinkedin className="size-3.5" /> LinkedIn</a>}
                  {a.openToMentor && !a.isSelf && can('mentorship.request') && (
                    <Button size="sm" className="ml-auto" onClick={() => setAsking(a)}><LuHandshake /> Ask for mentorship</Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
          <Card className="mt-4"><Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={(p) => set('page', String(p))} /></Card>
        </>
      )}
      <FormDialog
        open={!!asking}
        onOpenChange={(o) => !o && setAsking(null)}
        title={`Ask ${asking?.fullName ?? ''} for mentorship`}
        description="Be specific about what you need help with. You can have up to 3 pending requests."
        fields={[
          { name: 'topic', label: 'Topic', type: 'text', required: true, full: true, placeholder: 'e.g. Preparing for backend interviews' },
          { name: 'message', label: 'Message', type: 'textarea', required: true, hint: 'At least 20 characters.' },
        ]}
        submitLabel="Send request"
        onSubmit={(v) => api.post(`/orgs/${orgId}/alumni/mentorships`, { ...v, mentorMembershipId: asking!.membershipId }).then(() => toast.success('Request sent'))}
      />
    </>
  );
}

// ───────────────────────── Mentorship ─────────────────────────

const M_TONE: Record<MentorshipStatus, 'warning' | 'success' | 'danger' | 'neutral' | 'primary'> = { PENDING: 'warning', ACCEPTED: 'success', DECLINED: 'danger', COMPLETED: 'primary', CANCELLED: 'neutral' };

export function MentorshipPage() {
  const { orgId, can, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'mentorships'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ asMentee: Mentorship[]; asMentor: Mentorship[] }>(`/orgs/${orgId}/alumni/mentorships`) });
  const [respond, setRespond] = useState<{ m: Mentorship; action: 'ACCEPT' | 'DECLINE' | 'COMPLETE' } | null>(null);
  const [note, setNote] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const respondM = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/alumni/mentorships/${respond!.m.id}/respond`, { action: respond!.action, note: note.trim() || null }),
    onSuccess: () => { setRespond(null); setNote(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const cancel = useMutation({ mutationFn: (id: string) => api.post(`/orgs/${orgId}/alumni/mentorships/${id}/cancel`), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const mentor = can('alumni.mentor');
  const mentee = can('mentorship.request');
  if (!mentor && !mentee) return <RequirePerm perm={['alumni.mentor', 'mentorship.request']}>{null}</RequirePerm>;

  const Row = ({ m, side }: { m: Mentorship; side: 'mentor' | 'mentee' }) => {
    const other = side === 'mentor' ? m.mentee : m.mentor;
    return (
      <li className="space-y-2 px-5 py-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-medium">{other.user.fullName}</span>
            {side === 'mentor' ? <span className="text-muted-foreground">{[m.mentee.department?.code, m.mentee.batch?.name].filter(Boolean).join(' · ')}</span>
              : <span className="text-muted-foreground">{[m.mentor.alumniProfile?.currentTitle, m.mentor.alumniProfile?.currentCompany].filter(Boolean).join(' at ')}</span>}
            <Badge tone={M_TONE[m.status]}>{humanize(m.status)}</Badge>
          </div>
          <span className="text-[12.5px] text-muted-foreground">{formatDateTime(m.createdAt)}</span>
        </div>
        <div><span className="font-medium">{m.topic}</span><p className="mt-0.5 whitespace-pre-line text-muted-foreground">{m.message}</p></div>
        {m.responseNote && <p className="text-[13px]"><span className="text-muted-foreground">Reply:</span> {m.responseNote}</p>}
        {m.counterpartEmail && <p className="text-[13px]">Contact: <a className="text-primary hover:underline" href={`mailto:${m.counterpartEmail}`}>{m.counterpartEmail}</a></p>}
        <div className="flex flex-wrap gap-2">
          {side === 'mentor' && m.status === 'PENDING' && (
            <>
              <Button size="sm" onClick={() => setRespond({ m, action: 'ACCEPT' })}>Accept</Button>
              <Button size="sm" variant="outline" onClick={() => setRespond({ m, action: 'DECLINE' })}>Decline</Button>
            </>
          )}
          {side === 'mentor' && m.status === 'ACCEPTED' && <Button size="sm" variant="outline" onClick={() => setRespond({ m, action: 'COMPLETE' })}>Mark completed</Button>}
          {side === 'mentee' && (m.status === 'PENDING' || m.status === 'ACCEPTED') && <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate(m.id)}>Cancel request</Button>}
        </div>
      </li>
    );
  };

  return (
    <>
      <PageHeader title="Mentorship" description="Requests between students and alumni mentors. Email addresses are shared only once a request is accepted." actions={mentee && <Button variant="outline" asChild><Link to={path('/alumni/directory?mentorsOnly=true')}>Find a mentor</Link></Button>} />
      {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : (
        <Tabs defaultValue={mentor ? 'mentor' : 'mentee'}>
          <TabsList>
            {mentor && <TabsTrigger value="mentor">Requests to me ({q.data!.asMentor.filter((m) => m.status === 'PENDING').length} pending)</TabsTrigger>}
            {mentee && <TabsTrigger value="mentee">My requests</TabsTrigger>}
          </TabsList>
          {mentor && (
            <TabsContent value="mentor" className="mt-4">
              <Card>{!q.data!.asMentor.length ? <EmptyState icon={<LuHandshake />} title="No requests yet" description="Students find mentors in the alumni directory. You’re listed as a mentor while “Students can ask me for mentorship” and directory visibility are on in your alumni profile." action={<Button variant="outline" asChild><Link to={path('/alumni/me')}>Alumni profile</Link></Button>} /> : <ul className="divide-y">{q.data!.asMentor.map((m) => <Row key={m.id} m={m} side="mentor" />)}</ul>}</Card>
            </TabsContent>
          )}
          {mentee && (
            <TabsContent value="mentee" className="mt-4">
              <Card>{!q.data!.asMentee.length ? <EmptyState icon={<LuHandshake />} title="You haven’t asked anyone yet" action={<Button asChild><Link to={path('/alumni/directory?mentorsOnly=true')}>Browse mentors</Link></Button>} /> : <ul className="divide-y">{q.data!.asMentee.map((m) => <Row key={m.id} m={m} side="mentee" />)}</ul>}</Card>
            </TabsContent>
          )}
        </Tabs>
      )}
      <Dialog open={!!respond} onOpenChange={(o) => !o && setRespond(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{respond?.action === 'ACCEPT' ? 'Accept request' : respond?.action === 'DECLINE' ? 'Decline request' : 'Mark mentorship completed'}</DialogTitle>
            <DialogDescription>{respond?.action === 'ACCEPT' ? 'Accepting shares your email address with the student so you can arrange a time.' : 'The student is notified.'}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Note to the student (optional)" htmlFor="m-note"><Textarea id="m-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRespond(null)}>Cancel</Button>
            <Button loading={respondM.isPending} onClick={() => respondM.mutate()}>Confirm</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ───────────────────────── Referrals ─────────────────────────

const REFERRAL_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Role title', type: 'text', required: true },
  { name: 'company', label: 'Company', type: 'text', required: true },
  { name: 'location', label: 'Location', type: 'text' },
  { name: 'closesAt', label: 'Accepting requests until', type: 'date' },
  { name: 'jobUrl', label: 'Job posting URL', type: 'url', full: true },
  { name: 'description', label: 'Description', type: 'textarea', required: true, hint: 'What the role is and who would be a good fit (20+ characters).' },
];

export function ReferralsPage() {
  return (
    <RequirePerm perm="alumni.read">
      <Referrals />
    </RequirePerm>
  );
}

function Referrals() {
  const { orgId, path, can } = useOrg();
  const qc = useQueryClient();
  const [mine, setMine] = useState(false);
  const [posting, setPosting] = useState(false);
  const q = useQuery({ queryKey: ['org', orgId, 'referrals', mine], queryFn: () => api.get<{ items: Referral[] }>(`/orgs/${orgId}/alumni/referrals`, { mine: mine || undefined }).then((r) => r.items) });
  return (
    <>
      <PageHeader
        title="Referrals"
        description="Roles alumni can refer students to. Your résumé is shared only with the alumnus you send a request to."
        actions={can('alumni.referral.post') && <Button onClick={() => setPosting(true)}><LuPlus /> Post a referral</Button>}
      />
      {can('alumni.referral.post') && (
        <div className="mb-4 flex gap-1">
          <Button size="sm" variant={mine ? 'ghost' : 'secondary'} onClick={() => setMine(false)}>Open referrals</Button>
          <Button size="sm" variant={mine ? 'secondary' : 'ghost'} onClick={() => setMine(true)}>Posted by me</Button>
        </div>
      )}
      {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data?.length ? (
        <Card><EmptyState icon={<LuBriefcase />} title={mine ? 'You haven’t posted any referrals' : 'No open referrals'} description={mine ? undefined : 'Alumni can post roles at their companies here.'} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {q.data.map((r) => (
            <Card key={r.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link to={path(`/alumni/referrals/${r.id}`)} className="font-semibold hover:text-primary hover:underline">{r.title}</Link>
                  <div className="text-[13px] text-muted-foreground">{r.company}{r.location ? ` · ${r.location}` : ''}</div>
                </div>
                {r.status === 'CLOSED' ? <Badge>Closed</Badge> : r.myRequest ? <Badge tone="primary">{humanize(r.myRequest.status)}</Badge> : null}
              </div>
              <p className="mt-2 line-clamp-3 text-[13px] text-muted-foreground">{r.description}</p>
              <div className="mt-auto flex items-center justify-between pt-3 text-[12.5px] text-muted-foreground">
                <span>By {r.postedBy.user.fullName}</span>
                <span>{r.isMine ? `${r._count?.requests ?? 0} request${r._count?.requests === 1 ? '' : 's'}` : r.closesAt ? `Until ${formatDate(r.closesAt)}` : formatDate(r.createdAt)}</span>
              </div>
            </Card>
          ))}
        </div>
      )}
      <FormDialog open={posting} onOpenChange={setPosting} title="Post a referral" fields={REFERRAL_FIELDS} submitLabel="Post"
        onSubmit={(v) => api.post(`/orgs/${orgId}/alumni/referrals`, v).then(() => { toast.success('Referral posted'); qc.invalidateQueries({ queryKey: ['org', orgId, 'referrals'] }); })} />
    </>
  );
}

export function ReferralDetailPage() {
  const { orgId, path, can, me } = useOrg();
  const { referralId = '' } = useParams();
  const qc = useQueryClient();
  const key = ['org', orgId, 'referral', referralId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<ReferralDetail>(`/orgs/${orgId}/alumni/referrals/${referralId}`) });
  const myProfile = useQuery({
    queryKey: ['org', orgId, 'student', 'me'],
    queryFn: () => api.get<ProfileResponse>(`/orgs/${orgId}/students/me`),
    enabled: can('alumni.referral.request') && me.userType === 'STUDENT_ALUMNI',
  });
  const [requestOpen, setRequestOpen] = useState(false);
  const [note, setNote] = useState('');
  const [resumeId, setResumeId] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const send = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/alumni/referrals/${referralId}/requests`, { note, resumeId: resumeId || null }),
    onSuccess: () => { toast.success('Request sent'); setRequestOpen(false); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const withdraw = useMutation({ mutationFn: () => api.post(`/orgs/${orgId}/alumni/referrals/${referralId}/requests/withdraw`), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const close = useMutation({ mutationFn: () => api.post(`/orgs/${orgId}/alumni/referrals/${referralId}/close`), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const decide = useMutation({
    mutationFn: (v: { requestId: string; status: 'REFERRED' | 'DECLINED' }) => api.post(`/orgs/${orgId}/alumni/referrals/${referralId}/requests/${v.requestId}/decision`, { status: v.status }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const r = q.data;
  const resumes = myProfile.data?.profile?.resumes ?? [];
  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/alumni/referrals')} className="hover:underline">Referrals</Link>}
        title={r.title}
        description={`${r.company}${r.location ? ` · ${r.location}` : ''} · posted by ${r.postedBy.user.fullName}`}
        actions={
          <>
            {r.jobUrl && <Button variant="outline" asChild><a href={r.jobUrl} target="_blank" rel="noopener noreferrer nofollow"><LuExternalLink /> Job posting</a></Button>}
            {r.isMine && r.status === 'OPEN' && <Button variant="outline" loading={close.isPending} onClick={() => close.mutate()}>Close referral</Button>}
            {!r.isMine && r.status === 'OPEN' && can('alumni.referral.request') && !r.myRequest && <Button onClick={() => { setResumeId(resumes.find((x) => x.isPrimary)?.id ?? ''); setRequestOpen(true); }}>Request a referral</Button>}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_320px]">
        <Card><CardContent><p className="whitespace-pre-line text-sm">{r.description}</p></CardContent></Card>
        <Card>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span>{r.status === 'OPEN' ? <Badge tone="success">Open</Badge> : <Badge>Closed</Badge>}</div>
            {r.closesAt && <div className="flex justify-between"><span className="text-muted-foreground">Requests until</span>{formatDate(r.closesAt)}</div>}
            {r.myRequest && (
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Your request</span>
                <span className="flex items-center gap-2"><Badge tone="primary">{humanize(r.myRequest.status)}</Badge>{r.myRequest.status === 'PENDING' && <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {r.isMine && (
        <Card className="mt-5">
          <CardHeader><CardTitle>Requests ({r.requests.length})</CardTitle><CardDescription>Students who asked you for this referral.</CardDescription></CardHeader>
          {!r.requests.length ? <CardContent className="pt-0 text-sm text-muted-foreground">No requests yet.</CardContent> : (
            <ul className="divide-y border-t">
              {r.requests.map((x) => (
                <li key={x.id} className="space-y-2 px-5 py-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2"><span className="font-medium">{x.requester.user.fullName}</span><span className="text-muted-foreground">{[x.requester.department?.code, x.requester.batch?.name].filter(Boolean).join(' · ')}</span><Badge tone={x.status === 'REFERRED' ? 'success' : x.status === 'PENDING' ? 'warning' : 'neutral'}>{humanize(x.status)}</Badge></div>
                    <span className="text-[12.5px] text-muted-foreground">{formatDateTime(x.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-line text-muted-foreground">{x.note}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a className="text-[13px] text-primary hover:underline" href={`mailto:${x.requester.user.email}`}>{x.requester.user.email}</a>
                    {x.resume && <Button size="sm" variant="outline" onClick={() => files.download(`/orgs/${orgId}/files/${x.resume!.fileId}/download`, 'resume.pdf').catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Résumé v{x.resume.version}</Button>}
                    {x.status === 'PENDING' && (
                      <>
                        <Button size="sm" onClick={() => decide.mutate({ requestId: x.id, status: 'REFERRED' })}>Mark referred</Button>
                        <Button size="sm" variant="ghost" onClick={() => decide.mutate({ requestId: x.id, status: 'DECLINED' })}>Decline</Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <Dialog open={requestOpen} onOpenChange={setRequestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request a referral</DialogTitle>
            <DialogDescription>{r.postedBy.user.fullName} will see your note, your email and the résumé you attach.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <Field label="Why you’re a good fit" htmlFor="ref-note" required hint="At least 20 characters."><Textarea id="ref-note" rows={5} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Field label="Attach a résumé" htmlFor="ref-resume" hint={!resumes.length ? <>You have no résumé uploaded. <Link className="text-primary hover:underline" to={path('/profile')}>Upload one</Link>.</> : undefined}>
              <Select id="ref-resume" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
                <option value="">Don’t attach</option>
                {resumes.map((x) => <option key={x.id} value={x.id}>Version {x.version}{x.label ? ` · ${x.label}` : ''}{x.isPrimary ? ' (primary)' : ''}</option>)}
              </Select>
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRequestOpen(false)}>Cancel</Button>
            <Button disabled={note.trim().length < 20} loading={send.isPending} onClick={() => send.mutate()}>Send request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ───────────────────────── Events ─────────────────────────

const EVENT_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true, full: true },
  { name: 'kind', label: 'Type', type: 'select', required: true, options: opt('TALK', 'WEBINAR', 'WORKSHOP', 'MEETUP', 'REUNION', 'OTHER') },
  { name: 'audience', label: 'Who can register', type: 'select', required: true, options: [{ value: 'ALL', label: 'Students and alumni' }, { value: 'STUDENTS', label: 'Students only' }, { value: 'ALUMNI', label: 'Alumni only' }] },
  { name: 'startsAt', label: 'Starts', type: 'datetime', required: true },
  { name: 'endsAt', label: 'Ends', type: 'datetime' },
  { name: 'location', label: 'Venue', type: 'text' },
  { name: 'onlineUrl', label: 'Online link', type: 'url' },
  { name: 'capacity', label: 'Capacity', type: 'number', min: 1, hint: 'Leave empty for unlimited.' },
  { name: 'description', label: 'Description', type: 'textarea', required: true },
];

export function EventsPage() {
  const { orgId, can, canAny } = useOrg();
  const qc = useQueryClient();
  const manage = can('alumni.manage');
  const key = ['org', orgId, 'events', manage];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ items: AlumniEvent[] }>(`/orgs/${orgId}/alumni/events`, { drafts: manage || undefined }).then((r) => r.items), enabled: canAny('alumni.manage', 'alumni.read', 'alumni.event.register') });
  const [editing, setEditing] = useState<AlumniEvent | 'new' | null>(null);
  const [regsFor, setRegsFor] = useState<AlumniEvent | null>(null);
  const [cancelling, setCancelling] = useState<AlumniEvent | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'events'] });
  const status = useMutation({ mutationFn: (v: { id: string; status: string }) => api.patch(`/orgs/${orgId}/alumni/events/${v.id}`, { status: v.status }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const register = useMutation({ mutationFn: (v: { id: string; register: boolean }) => api.post(`/orgs/${orgId}/alumni/events/${v.id}/registration`, { register: v.register }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  if (!canAny('alumni.manage', 'alumni.read', 'alumni.event.register')) return <RequirePerm perm="alumni.read">{null}</RequirePerm>;
  const now = Date.now();
  const upcoming = q.data?.filter((e) => new Date(e.startsAt).getTime() >= now) ?? [];
  const past = q.data?.filter((e) => new Date(e.startsAt).getTime() < now) ?? [];

  const EventCard = ({ e }: { e: AlumniEvent }) => {
    const full = e.capacity != null && e.registered >= e.capacity;
    const started = new Date(e.startsAt).getTime() < now;
    return (
      <Card className="flex flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold">{e.title}</div>
            <div className="text-[13px] text-muted-foreground">{humanize(e.kind)} · {formatDateTime(e.startsAt)}</div>
          </div>
          {e.status !== 'PUBLISHED' && <Badge tone={e.status === 'CANCELLED' ? 'danger' : 'warning'}>{humanize(e.status)}</Badge>}
        </div>
        <p className="mt-2 line-clamp-3 whitespace-pre-line text-[13px] text-muted-foreground">{e.description}</p>
        <div className="mt-2 space-y-0.5 text-[12.5px] text-muted-foreground">
          {e.location && <div className="flex items-center gap-1"><LuMapPin className="size-3.5" />{e.location}</div>}
          {e.onlineUrl && e.myRegistration === 'REGISTERED' && <a className="flex items-center gap-1 text-primary hover:underline" href={e.onlineUrl} target="_blank" rel="noopener noreferrer nofollow"><LuExternalLink className="size-3.5" />Join online</a>}
          <div>{e.registered} registered{e.capacity != null ? ` of ${e.capacity}` : ''} · {e.audience === 'ALL' ? 'Students & alumni' : `${humanize(e.audience)} only`}</div>
        </div>
        <div className="mt-auto flex flex-wrap gap-2 pt-3">
          {e.status === 'PUBLISHED' && !started && can('alumni.event.register') && (
            e.myRegistration === 'REGISTERED'
              ? <Button size="sm" variant="outline" loading={register.isPending} onClick={() => register.mutate({ id: e.id, register: false })}>Cancel registration</Button>
              : <Button size="sm" disabled={full} loading={register.isPending} onClick={() => register.mutate({ id: e.id, register: true })}>{full ? 'Full' : 'Register'}</Button>
          )}
          {manage && e.status !== 'CANCELLED' && (
            <>
              {e.status === 'DRAFT' && <Button size="sm" onClick={() => status.mutate({ id: e.id, status: 'PUBLISHED' })}><LuMegaphone /> Publish</Button>}
              <Button size="sm" variant="outline" onClick={() => setEditing(e)}><LuPencil /> Edit</Button>
              <Button size="sm" variant="ghost" onClick={() => setRegsFor(e)}>Registrations</Button>
              <Button size="sm" variant="ghost" onClick={() => setCancelling(e)}>Cancel event</Button>
            </>
          )}
        </div>
      </Card>
    );
  };

  return (
    <>
      <PageHeader title="Events" description="Talks, workshops and meetups with alumni." actions={manage && <Button onClick={() => setEditing('new')}><LuPlus /> New event</Button>} />
      {q.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data?.length ? (
        <Card><EmptyState icon={<LuCalendarDays />} title="No events yet" description={manage ? 'Create an event as a draft, then publish it when it’s ready.' : 'Published events will appear here.'} /></Card>
      ) : (
        <div className="space-y-6">
          {upcoming.length > 0 && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{upcoming.map((e) => <EventCard key={e.id} e={e} />)}</div>}
          {past.length > 0 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Past events</h2>
              <div className="grid gap-4 opacity-80 md:grid-cols-2 xl:grid-cols-3">{past.map((e) => <EventCard key={e.id} e={e} />)}</div>
            </div>
          )}
        </div>
      )}
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === 'new' ? 'New event (saved as draft)' : 'Edit event'}
        fields={EVENT_FIELDS}
        initial={editing === 'new' ? { kind: 'TALK', audience: 'ALL' } : (editing as unknown as Record<string, unknown>)}
        onSubmit={async (v) => {
          if (editing === 'new') await api.post(`/orgs/${orgId}/alumni/events`, v);
          else if (editing) await api.patch(`/orgs/${orgId}/alumni/events/${editing.id}`, v);
          refresh();
        }}
      />
      <RegistrationsDialog event={regsFor} onClose={() => setRegsFor(null)} />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel “${cancelling?.title ?? ''}”?`}
        description="The event stays listed as cancelled and nobody can register. This can’t be undone."
        destructive
        confirmLabel="Cancel event"
        loading={status.isPending}
        onConfirm={() => cancelling && status.mutate({ id: cancelling.id, status: 'CANCELLED' }, { onSuccess: () => setCancelling(null) })}
      />
    </>
  );
}

function RegistrationsDialog({ event, onClose }: { event: AlumniEvent | null; onClose: () => void }) {
  const { orgId } = useOrg();
  const q = useQuery({
    queryKey: ['org', orgId, 'event-regs', event?.id],
    queryFn: () => api.get<{ items: { id: string; createdAt: string; membership: { user: { fullName: string; email: string }; department: { code: string } | null; batch: { name: string } | null } }[] }>(`/orgs/${orgId}/alumni/events/${event!.id}/registrations`).then((r) => r.items),
    enabled: !!event,
  });
  const exportCsv = () => {
    const rows = [['Name', 'Email', 'Department', 'Batch', 'Registered at'], ...(q.data ?? []).map((r) => [r.membership.user.fullName, r.membership.user.email, r.membership.department?.code ?? '', r.membership.batch?.name ?? '', r.createdAt])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `registrations-${event?.title.replace(/\W+/g, '-').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Dialog open={!!event} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Registrations · {event?.title}</DialogTitle></DialogHeader>
        <DialogBody className="max-h-[55vh] overflow-y-auto">
          {q.isLoading ? <TableSkeleton rows={4} cols={2} /> : !q.data?.length ? <p className="text-sm text-muted-foreground">No registrations yet.</p> : (
            <ul className="divide-y rounded-lg border text-sm">
              {q.data.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span>{r.membership.user.fullName} <span className="text-muted-foreground">{[r.membership.department?.code, r.membership.batch?.name].filter(Boolean).join(' · ')}</span></span>
                  <span className="text-[12.5px] text-muted-foreground">{formatDate(r.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={!q.data?.length} onClick={exportCsv}><LuDownload /> Export CSV</Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
