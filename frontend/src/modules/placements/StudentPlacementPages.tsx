import { useEffect, useRef, useState } from 'react';
import { StudentTestsCard } from '../company-drive/StudentTest';
import { JourneyCard } from '../company-drive/JourneyCard';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { QRCodeSVG } from 'qrcode.react';
import { LuBriefcase, LuCalendarPlus, LuCircleCheck, LuCircleX, LuCopy, LuDownload, LuExternalLink, LuLoaderCircle, LuMapPin, LuTrophy } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { ProfileResponse } from '@/types/students';
import type { FitResponse, Offer, Opportunity, OpportunityListItem } from '@/types/placements';
import { RequirePerm } from '../organization/shared';
import { DriveQuestions } from '../ask/AskPages';
import { BondDetails } from './Bond';
import { MyOfferReports, ReportOfferDialog } from './OfferReports';
import { downloadCalendar } from './PlanPage';
import { AppStatusBadge, EMPLOYMENT_LABEL, formatCtc, OfferStatusBadge, OutcomeBadge, STAGE_KIND_LABEL } from './common';

// ───────────────────────── Opportunities ─────────────────────────

export function OpportunitiesPage() {
  return <RequirePerm perm="placement.application.apply"><OpportunitiesInner /></RequirePerm>;
}

type Sort = 'closing' | 'newest' | 'pay' | 'skills';
const pay = (o: OpportunityListItem) => o.ctcMaxLpa ?? o.ctcMinLpa ?? (o.stipendMonthly ? (o.stipendMonthly * 12) / 100_000 : -1);
const skillShare = (o: OpportunityListItem) => (o.fit ? o.fit.matched.length / (o.fit.matched.length + o.fit.missing.length) : -1);
/** Search and order for the list already on the page. The server's own order is "closing soonest". */
export function arrange(list: OpportunityListItem[], find: string, sort: Sort) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = list.filter((o) => { const text = [o.title, o.company.name, ...o.locations, ...o.requiredSkills].join(' ').toLowerCase(); return words.every((w) => text.includes(w)); });
  if (sort === 'newest') return hits.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  if (sort === 'pay') return hits.sort((a, b) => pay(b) - pay(a));
  if (sort === 'skills') return hits.sort((a, b) => skillShare(b) - skillShare(a));
  return hits;
}

function OpportunitiesInner() {
  const { orgId, path } = useOrg();
  const [tab, setTab] = useState<'open' | 'applied' | 'past'>('open');
  const [onlyEligible, setOnlyEligible] = useState(false);
  const q = useQuery({ queryKey: ['org', orgId, 'opportunities', tab], queryFn: () => api.get<{ items: OpportunityListItem[] }>(`/orgs/${orgId}/opportunities`, { tab }).then((r) => r.items) });
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort>('closing');
  const items = arrange(q.data ?? [], find, tab === 'open' ? sort : 'closing').filter((o) => tab !== 'open' || !onlyEligible || o.eligible);
  return (
    <>
      <PageHeader title="Drives" description="Placement drives from your placement office. Eligibility is checked against your verified profile." actions={<><Button variant="outline" onClick={() => downloadCalendar(orgId)}><LuCalendarPlus /> Save my dates</Button><Button variant="outline" asChild><Link to={path('/my-offers')}><LuTrophy /> My offers</Link></Button></>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList><TabsTrigger value="open">Open</TabsTrigger><TabsTrigger value="applied">My applications</TabsTrigger><TabsTrigger value="past">Past</TabsTrigger></TabsList>
        </Tabs>
        {tab === 'open' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={onlyEligible} onChange={(e) => setOnlyEligible(e.target.checked)} /> Only drives I’m eligible for</label>}
      </div>
      <div className="mb-4 flex flex-wrap gap-3">
        <SearchInput value={find} onChange={setFind} placeholder="Search company, role, place or skill" className="w-full sm:w-80" />
        {tab === 'open' && <div className="w-full sm:w-52"><Select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}><option value="closing">Closing soonest</option><option value="newest">Newest first</option><option value="pay">Highest pay</option><option value="skills">Best skill match</option></Select></div>}
      </div>
      {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !items.length ? (
        <Card><EmptyState icon={<LuBriefcase />} title={find ? 'Nothing matches your search' : tab === 'applied' ? 'No applications yet' : tab === 'past' ? 'No past drives' : 'No open drives right now'} description={tab === 'open' ? 'You’ll get a notification when a drive you’re eligible for is published.' : undefined} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {items.map((o) => (
            <Link key={o.id} to={path(`/opportunities/${o.id}`)}>
              <Card className="h-full p-4 transition-colors hover:border-primary/30">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{o.title}</div>
                    <div className="text-sm text-muted-foreground">{o.company.name} · {EMPLOYMENT_LABEL[o.employmentType]}</div>
                  </div>
                  {o.application ? <AppStatusBadge status={o.application.status} /> : o.eligible ? <Badge tone="success">Eligible</Badge> : <Badge tone="danger">Not eligible</Badge>}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span>{formatCtc(o.ctcMinLpa, o.ctcMaxLpa, o.stipendMonthly)}</span>
                  {Boolean(o.bondMonths) && <Badge tone="warning">Has a bond</Badge>}
                  {o.locations.length > 0 && <span className="inline-flex items-center gap-1 text-muted-foreground"><LuMapPin className="size-3.5" />{o.locations.join(', ')}</span>}
                </div>
                <div className={cn('mt-2 text-xs', o.deadlinePassed ? 'text-muted-foreground' : 'text-foreground')}>{o.applicationDeadline ? `${o.deadlinePassed ? 'Closed' : 'Apply by'} ${formatDateTime(o.applicationDeadline)}` : 'No deadline'}{o.application?.stage && ` · Current round: ${o.application.stage}`}</div>
                {o.fit && <div className="mt-2 text-xs"><Badge tone={o.fit.level === 'STRONG' ? 'success' : o.fit.level === 'PARTIAL' ? 'warning' : 'neutral'}>Skills {o.fit.matched.length}/{o.fit.matched.length + o.fit.missing.length}</Badge></div>}
                {!o.eligible && !o.application && o.failedChecks.length > 0 && <div className="mt-2 text-xs text-destructive">{o.failedChecks[0]}{o.failedChecks.length > 1 ? ` (+${o.failedChecks.length - 1} more)` : ''}</div>}
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

export function OpportunityDetailPage() {
  return <RequirePerm perm="placement.application.apply"><OpportunityInner /></RequirePerm>;
}

function OpportunityInner() {
  const { driveId = '' } = useParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'opportunity', driveId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Opportunity>(`/orgs/${orgId}/opportunities/${driveId}`) });
  const [applying, setApplying] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'opportunities'] }); };
  const withdraw = useMutation({ mutationFn: () => api.post(`/orgs/${orgId}/opportunities/${driveId}/withdraw`), onSuccess: () => { toast.success('Application withdrawn'); setWithdrawing(false); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const o = q.data;
  const app = o.application;
  const deadlinePassed = Boolean(o.applicationDeadline && new Date(o.applicationDeadline) < new Date());
  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/opportunities')} className="hover:underline">Drives</Link>}
        title={o.title}
        description={`${o.company.name} · ${EMPLOYMENT_LABEL[o.employmentType]}`}
        actions={
          <>
            {o.canApply && <Button onClick={() => setApplying(true)}>Apply</Button>}
            {app?.canWithdraw && <Button variant="outline" onClick={() => setWithdrawing(true)}>Withdraw</Button>}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          {app && ['APPLIED', 'IN_PROCESS'].includes(app.status) && <PlaceCard driveId={o.id} />}
          {app?.closedReason && app.status === 'WITHDRAWN' && <p role="status" className="rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">{app.closedReason === 'OFFER_ACCEPTED' ? 'This application closed when you accepted an offer. If that offer is withdrawn, it opens again by itself.' : `The placement office took you out of this drive${app.closedNote ? `: ${app.closedNote}` : '.'}`}</p>}
          {app && <JourneyCard driveId={o.id} />}
          {app && <StudentTestsCard driveId={o.id} />}
          <SkillFitCard driveId={o.id} />
          {app && (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2">Your application <AppStatusBadge status={app.status} /></CardTitle><CardDescription>Applied {formatDateTime(app.appliedAt)}{app.withdrawnAt ? ` · withdrew ${formatDateTime(app.withdrawnAt)}` : ''}</CardDescription></CardHeader>
              <CardContent className="pt-0">
                <ol className="relative space-y-4 border-l pl-5">
                  {o.stages.map((s) => {
                    const r = app.results.find((x) => x.stageId === s.id);
                    const current = app.currentStageId === s.id && ['APPLIED', 'IN_PROCESS'].includes(app.status);
                    const interviews = app.interviews.filter((i) => i.stageId === s.id);
                    const attended = app.attendance.some((x) => x.stageId === s.id);
                    return (
                      <li key={s.id}>
                        <span className={cn('absolute -left-[5px] mt-1.5 size-2.5 rounded-full border', r?.outcome === 'PASSED' ? 'bg-success' : r ? 'bg-destructive' : current ? 'bg-primary' : 'bg-muted')} />
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{s.name} {r ? <OutcomeBadge outcome={r.outcome} /> : current ? <Badge tone="primary">Current round</Badge> : null} {attended && <Badge tone="teal">Attended</Badge>}</div>
                        <div className="text-xs text-muted-foreground">{[STAGE_KIND_LABEL[s.kind] !== s.name ? STAGE_KIND_LABEL[s.kind] : null, s.scheduledAt ? formatDateTime(s.scheduledAt) : null, s.venue].filter(Boolean).join(' · ')}</div>
                        {interviews.map((i) => (
                          <div key={i.id} className="mt-1 rounded-md bg-muted/50 px-2 py-1 text-xs">
                            Interview {formatDateTime(i.scheduledAt)} ({i.durationMinutes} min) · {i.mode === 'ONLINE' ? (i.meetingUrl ? <a href={i.meetingUrl} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">Join online</a> : 'Online') : i.location ?? 'In person'} · {humanize(i.status)}
                          </div>
                        ))}
                      </li>
                    );
                  })}
                </ol>
                {app.offers.length > 0 && (
                  <div className="mt-4 rounded-lg border border-success/30 bg-success/5 p-3 text-sm">
                    {app.offers.map((x) => <div key={x.id} className="flex items-center gap-2">Offer: {x.title}{x.ctcLpa != null ? ` · ${x.ctcLpa} LPA` : ''} <OfferStatusBadge status={x.status} /></div>)}
                    <Link to={path('/my-offers')} className="mt-1 inline-block text-primary hover:underline">Respond in My offers</Link>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle>About the role</CardTitle></CardHeader>
            <CardContent className="space-y-4 pt-0">
              <p className="whitespace-pre-line text-sm">{o.description}</p>
              <KeyValue items={[
                { label: 'Package', value: formatCtc(o.ctcMinLpa, o.ctcMaxLpa, o.stipendMonthly) },
                { label: 'Compensation note', value: o.compensationNote ?? '—' },
                { label: 'Locations', value: o.locations.join(', ') || '—' },
                { label: 'Openings', value: o.openings ?? '—' },
                { label: 'Apply by', value: o.applicationDeadline ? formatDateTime(o.applicationDeadline) : 'No deadline' },
                { label: 'Drive date', value: o.driveDate ? formatDateTime(o.driveDate) : '—' },
                { label: 'Venue', value: o.venue ?? '—' },
                { label: 'Skills', value: o.requiredSkills.join(', ') || '—' },
              ]} />
              <BondDetails b={o} />
            </CardContent>
          </Card>
          <DriveQuestions driveId={o.id} name={`${o.company.name}: ${o.title}`} />
          <Card>
            <CardHeader><CardTitle>Prepare for this company</CardTitle><CardDescription>Past rounds here, and what earlier students were asked.</CardDescription></CardHeader>
            <CardContent className="pt-0"><Button size="sm" variant="outline" asChild><Link to={path(`/experiences/${o.company.id}`)}>See {o.company.name}’s history</Link></Button></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{o.company.name}</CardTitle><CardDescription>{[o.company.industry, o.company.headquarters].filter(Boolean).join(' · ')}</CardDescription></CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              {o.company.description && <p className="whitespace-pre-line">{o.company.description}</p>}
              <div className="flex gap-4">
                {o.company.website && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={o.company.website} target="_blank" rel="noreferrer noopener">Website <LuExternalLink className="size-3" /></a>}
                {o.company.careersUrl && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={o.company.careersUrl} target="_blank" rel="noreferrer noopener">Careers <LuExternalLink className="size-3" /></a>}
              </div>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">{o.eligibility.eligible ? <><LuCircleCheck className="text-success" /> You’re eligible</> : <><LuCircleX className="text-destructive" /> Not eligible</>}</CardTitle>
              <CardDescription>Checked now against your profile. Policy rules come from your placement office.</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {!o.eligibility.checks.length ? <p className="text-sm text-muted-foreground">This drive is open to all enrolled students.</p> : (
                <ul className="space-y-2 text-sm">
                  {o.eligibility.checks.map((c, i) => (
                    <li key={i} className="flex gap-2">
                      {c.passed ? <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" /> : <LuCircleX className="mt-0.5 size-4 shrink-0 text-destructive" />}
                      <div><div>{c.label} {c.source === 'POLICY' && <Badge>Policy</Badge>}</div>{!c.passed && <div className="text-xs text-muted-foreground">{c.reason}</div>}</div>
                    </li>
                  ))}
                </ul>
              )}
              {!o.eligibility.eligible && !app && <p className="mt-3 text-xs text-muted-foreground">If your details are out of date, update your <Link className="text-primary hover:underline" to={path('/profile')}>profile</Link> and ask for re-verification.</p>}
              {!app && !o.canApply && o.eligibility.eligible && <p className="mt-3 text-sm text-muted-foreground">{o.status !== 'PUBLISHED' ? 'Applications are closed.' : deadlinePassed ? 'The deadline has passed.' : ''}</p>}
            </CardContent>
          </Card>
          {o.stages.length > 0 && !app && (
            <Card>
              <CardHeader><CardTitle>Selection process</CardTitle></CardHeader>
              <CardContent className="pt-0"><ol className="list-inside list-decimal space-y-1 text-sm">{o.stages.map((s) => <li key={s.id}>{s.name}{s.scheduledAt ? <span className="text-muted-foreground"> · {formatDate(s.scheduledAt)}</span> : null}</li>)}</ol></CardContent>
            </Card>
          )}
        </div>
      </div>
      {applying && <ApplyDialog o={o} onClose={() => setApplying(false)} onDone={refresh} />}
      <ConfirmDialog open={withdrawing} onOpenChange={setWithdrawing} title="Withdraw your application?" description="You won’t be able to apply to this drive again." confirmLabel="Withdraw" destructive loading={withdraw.isPending} onConfirm={() => withdraw.mutate()} />
    </>
  );
}

/** Where the student stands in the line on drive day. Asks again every 20 seconds while they are waiting. */
function PlaceCard({ driveId }: { driveId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'my-place', driveId], queryFn: () => api.get<{ place: { state: string; room: string | null; ahead: number | null } | null }>(`/orgs/${orgId}/opportunities/${driveId}/place`), refetchInterval: (s) => (['WAITING', 'CALLED'].includes(s.state.data?.place?.state ?? '') ? 20_000 : 60_000) });
  const p = q.data?.place;
  if (!p || !['WAITING', 'CALLED', 'IN_ROOM'].includes(p.state)) return null;
  return (
    <Card role="status" aria-live="polite" className={cn(p.state === 'CALLED' && 'border-primary bg-primary/5')}>
      <CardContent className="py-5 text-center">
        <div className="font-display text-2xl font-bold">{p.state === 'CALLED' ? `It’s your turn${p.room ? `: ${p.room}` : ''}` : p.state === 'IN_ROOM' ? 'Your interview is on' : p.ahead ? `${p.ahead} ahead of you` : 'You’re next'}</div>
        {p.state === 'WAITING' && <p className="mt-1 text-sm text-muted-foreground">You’re marked as here. This updates by itself, so there is no need to stand in the corridor.</p>}
      </CardContent>
    </Card>
  );
}

function ApplyDialog({ o, onClose, onDone }: { o: Opportunity; onClose: () => void; onDone: () => void }) {
  const { orgId, path } = useOrg();
  const profile = useQuery({ queryKey: ['org', orgId, 'students', 'me'], queryFn: () => api.get<ProfileResponse>(`/orgs/${orgId}/students/me`) });
  const resumes = profile.data?.profile?.resumes ?? [];
  const [resumeId, setResumeId] = useState('');
  useEffect(() => { if (!resumeId && resumes.length) setResumeId((resumes.find((r) => r.isPrimary) ?? resumes[0]!).id); }, [resumes, resumeId]);
  const apply = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/opportunities/${o.id}/apply`, { resumeId: resumeId || null }),
    onSuccess: () => { toast.success('Application submitted'); onDone(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const missing = o.resumeRequired && !resumes.length;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Apply to {o.title}</DialogTitle><DialogDescription>{o.company.name}. The placement office sees your profile; the company sees only what the office releases to them.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <BondDetails b={o} />
          {profile.isLoading ? <p className="text-sm text-muted-foreground">Loading your résumés…</p> : missing ? (
            <p className="text-sm">This drive needs a résumé. <Link className="text-primary hover:underline" to={path('/profile')}>Upload one, or make one from your profile</Link>, first.</p>
          ) : (
            <Field label={o.resumeRequired ? 'Résumé' : 'Résumé (optional)'} htmlFor="ap-res">
              <Select id="ap-res" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
                {!o.resumeRequired && <option value="">Don’t attach a résumé</option>}
                {resumes.map((r) => <option key={r.id} value={r.id}>v{r.version}{r.label ? ` · ${r.label}` : ''}{r.isPrimary ? ' (primary)' : ''} · {r.file.originalName}</option>)}
              </Select>
            </Field>
          )}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={apply.isPending} disabled={missing || profile.isLoading} onClick={() => apply.mutate()}>Submit application</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── My offers ─────────────────────────

export function MyOffersPage() {
  return <RequirePerm perm="placement.application.apply"><MyOffersInner /></RequirePerm>;
}

function MyOffersInner() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'my-offers'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ items: Offer[] }>(`/orgs/${orgId}/my-offers`).then((r) => r.items) });
  const [sharing, setSharing] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [bondRead, setBondRead] = useState(false);
  const [respond, setRespond] = useState<{ offer: Offer; decision: 'ACCEPT' | 'DECLINE' } | null>(null);
  const m = useMutation({
    mutationFn: () => api.post<{ closed?: { offers: number; applications: number } }>(`/orgs/${orgId}/my-offers/${respond!.offer.id}/respond`, { decision: respond!.decision, ...(respond!.decision === 'ACCEPT' && bondRead ? { bondKey: respond!.offer.bondKey } : {}) }),
    onSuccess: () => { toast.success(respond?.decision === 'ACCEPT' ? 'Offer accepted. Congratulations!' : 'Offer declined'); setRespond(null); qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'opportunities'] }); },
    // The offer may have changed on the server, so close it and show the fresh details.
    onError: (e) => { toast.error(errorMessage(e)); setRespond(null); qc.invalidateQueries({ queryKey: key }); },
  });
  const bondFirst = respond?.decision === 'ACCEPT' && Boolean(respond.offer.bondKey);
  const start = (offer: Offer, decision: 'ACCEPT' | 'DECLINE') => { setBondRead(false); setRespond({ offer, decision }); };
  return (
    <>
      <PageHeader title="My offers" description="Offers recorded by your placement office. Before you accept, you’ll see what else it closes." actions={<Button variant="outline" onClick={() => setReporting(true)}>Report an offer</Button>} />
      <MyOfferReports />
      {q.isLoading ? <Card><TableSkeleton rows={3} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data?.length ? <Card><EmptyState icon={<LuTrophy />} title="No offers yet" description="When a company makes you an offer, it appears here. Got one on your own? Use “Report an offer”." /></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.map((o) => (
            <Card key={o.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div><div className="font-semibold">{o.title}{o.kind === 'INTERNSHIP' && <Badge className="ml-2">Internship</Badge>}</div><div className="text-sm text-muted-foreground">{o.company.name}{o.drive ? ` · ${o.drive.title}` : ''}{o.isOffCampus ? ' · off-campus' : ''}</div></div>
                <OfferStatusBadge status={o.status} />
              </div>
              <div className="mt-3 space-y-0.5 text-sm">
                <div>{formatCtc(o.ctcLpa, null, o.stipendMonthly)}</div>
                {o.location && <div className="text-muted-foreground">{o.location}</div>}
                {o.joiningDate && <div className="text-muted-foreground">Joining {formatDate(o.joiningDate)}</div>}
                {o.status === 'EXTENDED' && o.replyBy && <div className="font-medium text-warning">Reply by {formatDateTime(o.replyBy)}</div>}
                {o.status === 'EXTENDED' && o.ifAccepted?.blockedBy && <div className="text-muted-foreground">You already hold a job with {o.ifAccepted.blockedBy}, and your college allows one per student. Talk to the placement office if you want to change.</div>}
                {o.status === 'EXPIRED' && <div className="text-muted-foreground">The reply date passed. Ask the placement office if it can be reopened.</div>}
                {o.closedReason && <div className="text-muted-foreground">{o.closedReason === 'OTHER_OFFER_ACCEPTED' ? 'Closed when you accepted another offer.' : o.closedReason}</div>}
                <BondDetails b={o} className="mt-2" />
                {o.notes && <p className="pt-1 text-muted-foreground">{o.notes}</p>}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {o.offerLetter && <Button size="sm" variant="outline" onClick={() => files.download(`/orgs/${orgId}/files/${o.offerLetter!.id}/download`, o.offerLetter!.originalName).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Offer letter</Button>}
                {['ACCEPTED', 'JOINED'].includes(o.status) && <Button size="sm" variant="outline" onClick={() => setSharing(o.id)}>Proof of offer</Button>}
                {o.status === 'EXTENDED' && <>
                  <Button size="sm" disabled={Boolean(o.ifAccepted?.blockedBy)} onClick={() => start(o, 'ACCEPT')}>Accept</Button>
                  <Button size="sm" variant="ghost" onClick={() => start(o, 'DECLINE')}>Decline</Button>
                </>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {sharing && q.data?.some((o) => o.id === sharing) && <ShareOfferDialog offer={q.data.find((o) => o.id === sharing)!} onClose={() => setSharing(null)} onChange={() => qc.invalidateQueries({ queryKey: key })} />}
      {reporting && <ReportOfferDialog onClose={() => setReporting(false)} />}
      <Dialog open={bondFirst} onOpenChange={(v) => !v && setRespond(null)}>
        {bondFirst && <DialogContent>
          <DialogHeader><DialogTitle>Accept the {respond!.offer.company.name} offer?</DialogTitle><DialogDescription>{closes(respond!.offer)}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-4"><BondDetails b={respond!.offer} /><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={bondRead} onChange={(e) => setBondRead(e.target.checked)} /> I have read the bond details and agree to them</label></DialogBody>
          <DialogFooter><Button variant="outline" onClick={() => setRespond(null)}>Not now</Button><Button disabled={!bondRead} loading={m.isPending} onClick={() => m.mutate()}>Accept offer</Button></DialogFooter>
        </DialogContent>}
      </Dialog>
      <ConfirmDialog
        open={Boolean(respond) && !bondFirst}
        onOpenChange={(v) => !v && setRespond(null)}
        title={respond?.decision === 'ACCEPT' ? `Accept the ${respond.offer.company.name} offer?` : `Decline the ${respond?.offer.company.name} offer?`}
        description={respond?.decision === 'ACCEPT' ? closes(respond.offer) : 'This can’t be undone from the app. Talk to your placement office if you change your mind.'}
        confirmLabel={respond?.decision === 'ACCEPT' ? 'Accept offer' : 'Decline offer'}
        destructive={respond?.decision === 'DECLINE'}
        loading={m.isPending}
        onConfirm={() => m.mutate()}
      />
    </>
  );
}

const closes = (o: Offer) => {
  const offers = o.ifAccepted?.offers ?? [], apps = o.ifAccepted?.applications ?? [];
  if (!offers.length && !apps.length) return 'Your placement office is told. Nothing else you have open closes.';
  return `Your college’s rules mean accepting also ${[offers.length && `declines ${offers.join(', ')}`, apps.length && `closes your application${apps.length === 1 ? '' : 's'} to ${apps.join(', ')}`].filter(Boolean).join(' and ')}. If this offer is later withdrawn, those applications open again.`;
};

function ShareOfferDialog({ offer, onClose, onChange }: { offer: Offer; onClose: () => void; onChange: () => void }) {
  const { orgId } = useOrg();
  const m = useMutation({ mutationFn: (on: boolean) => api.post(`/orgs/${orgId}/my-offers/${offer.id}/share`, { on }), onSuccess: onChange, onError: (e) => toast.error(errorMessage(e)) });
  const link = offer.verifyCode ? `${location.origin}/verify-offer/${offer.verifyCode}` : null;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Proof of your {offer.company.name} offer</DialogTitle><DialogDescription>Anyone with the link sees your name, department, the company, the role and the offer’s status. Pay and contact details are never shown.</DialogDescription></DialogHeader>
      <DialogBody>{link ? <div className="flex flex-col items-center gap-3"><div className="rounded-lg bg-white p-3"><QRCodeSVG value={link} size={168} /></div><p className="break-all text-center text-xs text-muted-foreground">{link}</p><Button variant="outline" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success('Link copied'), () => toast.error('Could not copy. Select the link and copy it.'))}><LuCopy /> Copy link</Button></div> : <p className="text-sm">Useful for a bank loan, a visa or a landlord. You can switch it off whenever you like.</p>}</DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button><Button variant={link ? 'destructive' : 'default'} loading={m.isPending} onClick={() => m.mutate(!link)}>{link ? 'Stop sharing' : 'Make a link'}</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

// ───────────────────────── QR attendance ─────────────────────────

export function AttendPage() {
  const { code = '' } = useParams();
  const { orgId, path, can } = useOrg();
  const sent = useRef(false);
  const m = useMutation({ mutationFn: () => api.post<{ drive: string; company: string; stage: string }>(`/orgs/${orgId}/attendance`, { code }) });
  useEffect(() => {
    if (!sent.current && can('placement.application.apply') && /^[A-Za-z0-9_-]{16,64}$/.test(code)) { sent.current = true; m.mutate(); }
  }, [code, can, m]);
  const valid = /^[A-Za-z0-9_-]{16,64}$/.test(code);
  return (
    <div className="mx-auto max-w-md pt-10">
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          {!can('placement.application.apply') ? (
            <><LuCircleX className="size-10 text-destructive" /><p className="font-semibold">Only students can mark attendance</p></>
          ) : !valid ? (
            <><LuCircleX className="size-10 text-destructive" /><p className="font-semibold">This link isn’t a valid attendance code</p></>
          ) : m.isPending || m.isIdle ? (
            <><LuLoaderCircle className="size-10 animate-spin text-muted-foreground" /><p>Marking your attendance…</p></>
          ) : m.isSuccess ? (
            <><LuCircleCheck className="size-10 text-success" /><p className="text-lg font-semibold">You’re marked present</p><p className="text-sm text-muted-foreground">{m.data.stage} · {m.data.drive} ({m.data.company})</p></>
          ) : (
            <><LuCircleX className="size-10 text-destructive" /><p className="font-semibold">Attendance not recorded</p><p className="text-sm text-muted-foreground">{errorMessage(m.error)}</p></>
          )}
          <Button variant="outline" asChild className="mt-2"><Link to={path('/opportunities')}>Go to opportunities</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}

/** Explains how the student's profile skills compare with the drive's, and where to close the gaps. */
function SkillFitCard({ driveId }: { driveId: string }) {
  const { orgId, path } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'opportunity-fit', driveId], queryFn: () => api.get<FitResponse>(`/orgs/${orgId}/opportunities/${driveId}/fit`) });
  if (q.isLoading || q.error || !q.data) return null;
  const { fit, gaps, note } = q.data;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2">How your skills compare {fit && <Badge tone={fit.level === 'STRONG' ? 'success' : fit.level === 'PARTIAL' ? 'warning' : 'neutral'}>{fit.percent}% of listed skills</Badge>}</CardTitle><CardDescription>{note}</CardDescription></CardHeader>
      {fit && (
        <CardContent className="space-y-4 pt-0">
          {fit.matched.length > 0 && <div><div className="mb-1 text-sm font-medium">You have</div><div className="flex flex-wrap gap-1.5">{fit.matched.map((s) => <Badge key={s} tone="success">{s}</Badge>)}</div></div>}
          {gaps.length > 0 && (
            <div>
              <div className="mb-1 text-sm font-medium">To work on</div>
              <ul className="space-y-2">
                {gaps.map((g) => (
                  <li key={g.skill} className="rounded-md border p-2 text-sm">
                    <div className="font-medium">{g.skill}</div>
                    {g.onResumeNotProfile && <div className="text-xs text-muted-foreground">This skill is in your résumé but not on your profile. Add it from the résumé review on <Link to={path('/profile')} className="text-primary hover:underline">your profile</Link>.</div>}
                    {g.programmes.length > 0 ? <div className="mt-1 flex flex-wrap gap-2 text-xs">{g.programmes.map((p) => <Link key={p.id} to={path(`/learning/${p.id}`)} className="rounded-full border px-2 py-0.5 text-primary hover:bg-muted">{p.title}</Link>)}</div> : <div className="text-xs text-muted-foreground">No matching programme from your college yet.</div>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {gaps.length === 0 && <p className="text-sm text-muted-foreground">You have every skill this drive lists.</p>}
        </CardContent>
      )}
    </Card>
  );
}
