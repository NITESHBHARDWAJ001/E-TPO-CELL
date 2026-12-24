import { useEffect, useMemo, useState } from 'react';
import { DriveAddonPanel, useStaffDriveAddon } from '../company-drive/OfficePanels';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { LuCalendarPlus, LuClipboardCheck, LuDownload, LuMonitorCheck, LuUserMinus, LuEye, LuEyeOff, LuMessageSquare, LuPencil, LuPlus, LuQrCode, LuSend, LuTrash2, LuUsers } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { ApplicationRow, DriveDetail, DriveStatus, EligibilityRow, InterviewRow, Outcome, Panel } from '@/types/placements';
import { RequirePerm } from '../organization/shared';
import { AppStatusBadge, DriveStatusBadge, EMPLOYMENT_LABEL, formatCtc, OutcomeBadge, RELEASABLE, RuleList, STAGE_KIND_LABEL } from './common';
import { bondLine } from './Bond';
import { OffersTable } from './DrivesPages';
import { ChangeDialog, ExportDialog, RecheckDialog, type Change } from './ApplicantTools';

const OUTCOMES: Outcome[] = ['PENDING', 'PASSED', 'FAILED', 'ABSENT', 'ON_HOLD'];
const OUTCOME_LABEL: Record<Outcome, string> = { PENDING: 'Pending', PASSED: 'Passed', FAILED: 'Not selected', ABSENT: 'Absent', ON_HOLD: 'On hold' };

export function DriveDetailPage() {
  return <RequirePerm perm="placement.drive.read"><DriveDetailInner /></RequirePerm>;
}

function DriveDetailInner() {
  const { driveId = '' } = useParams();
  const { orgId, path } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = ['org', orgId, 'drive', driveId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<DriveDetail>(`/orgs/${orgId}/drives/${driveId}`) });
  const [confirm, setConfirm] = useState<null | DriveStatus | 'DELETE'>(null);
  const [tab, setTab] = useState('overview');
  const addon = useStaffDriveAddon(driveId);
  const pendingUpdates = addon.data?.updates.filter((u) => u.status === 'PENDING').length ?? 0;
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'drives'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'drive-apps', driveId] }); };
  const setStatus = useMutation({
    mutationFn: (status: DriveStatus) => api.post(`/orgs/${orgId}/drives/${driveId}/status`, { status }),
    onSuccess: (_d, s) => { toast.success(s === 'PUBLISHED' ? 'Drive published. Eligible students have been notified.' : `Drive ${humanize(s).toLowerCase()}`); setConfirm(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({ mutationFn: () => api.delete(`/orgs/${orgId}/drives/${driveId}`), onSuccess: () => { toast.success('Drive deleted'); qc.invalidateQueries({ queryKey: ['org', orgId, 'drives'] }); navigate(path('/drives')); }, onError: (e) => toast.error(errorMessage(e)) });

  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const d = q.data;
  const a = d.access;
  const totalApps = Object.values(d.counts).reduce((s, n) => s + (n ?? 0), 0);
  const statusActions: { to: DriveStatus; label: string; variant?: 'default' | 'outline' | 'ghost' }[] = [];
  if (a.manage) {
    if (['DRAFT', 'PROPOSED', 'CLOSED'].includes(d.status)) statusActions.push({ to: 'PUBLISHED', label: d.status === 'CLOSED' ? 'Reopen applications' : 'Publish' });
    if (d.status === 'PUBLISHED') statusActions.push({ to: 'CLOSED', label: 'Close applications', variant: 'outline' });
    if (['PUBLISHED', 'CLOSED'].includes(d.status)) statusActions.push({ to: 'COMPLETED', label: 'Mark completed', variant: 'outline' });
    if (['DRAFT', 'PROPOSED', 'PUBLISHED', 'CLOSED'].includes(d.status)) statusActions.push({ to: 'CANCELLED', label: 'Cancel drive', variant: 'ghost' });
  }
  const confirmText: Record<string, { title: string; body: string }> = {
    PUBLISHED: { title: d.status === 'CLOSED' ? 'Reopen applications?' : 'Publish this drive?', body: 'Students who meet the criteria can see it and apply. Eligible students are notified.' },
    CLOSED: { title: 'Close applications?', body: 'No new applications are accepted. Rounds and results continue as normal.' },
    COMPLETED: { title: 'Mark the drive completed?', body: 'Use this once all rounds are done. Students can no longer withdraw and the drive can’t be edited.' },
    CANCELLED: { title: 'Cancel this drive?', body: 'Applicants are notified. This can’t be undone.' },
    DELETE: { title: 'Delete this drive?', body: 'Only drafts and proposals can be deleted.' },
  };

  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/drives')} className="hover:underline">Placement drives</Link>}
        title={d.title}
        description={<span className="inline-flex flex-wrap items-center gap-2"><Link className="hover:underline" to={path(`/companies/${d.company.id}`)}>{d.company.name}</Link> · {EMPLOYMENT_LABEL[d.employmentType]} · <DriveStatusBadge status={d.status} /></span>}
        actions={
          <>
            {statusActions.map((s) => <Button key={s.to} variant={s.variant ?? 'default'} onClick={() => setConfirm(s.to)}>{s.label}</Button>)}
            {(a.manage || a.interviews) && ['PUBLISHED', 'CLOSED'].includes(d.status) && <Button variant="outline" asChild><Link to={path(`/drives/${d.id}/day`)}><LuMonitorCheck /> Drive day</Link></Button>}
            {a.manage && !['COMPLETED', 'CANCELLED'].includes(d.status) && <Button variant="outline" asChild><Link to={path(`/drives/${d.id}/edit`)}><LuPencil /> Edit</Link></Button>}
            {a.manage && ['DRAFT', 'PROPOSED'].includes(d.status) && <Button variant="ghost" size="icon" aria-label="Delete drive" onClick={() => setConfirm('DELETE')}><LuTrash2 /></Button>}
          </>
        }
      />
      {d.status === 'PROPOSED' && d.proposedBy && (
        <div className="mb-5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">Proposed by recruiter {d.proposedBy.name} ({d.proposedBy.email}). Review the details and eligibility, then publish it or cancel it.</div>
      )}
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <StatCard label="Applicants" value={totalApps} hint={`${(d.counts.APPLIED ?? 0) + (d.counts.IN_PROCESS ?? 0)} active · ${d.counts.WITHDRAWN ?? 0} withdrew`} />
        <StatCard label="Selected" value={d.counts.SELECTED ?? 0} />
        <StatCard label="Live offers" value={d.offers} />
        <StatCard label="Deadline" value={<span className="text-lg">{d.applicationDeadline ? formatDate(d.applicationDeadline) : 'None'}</span>} hint={d.driveDate ? `Drive on ${formatDateTime(d.driveDate)}` : undefined} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="eligible">Eligible students</TabsTrigger>
          {a.applications && <TabsTrigger value="applicants">Applicants & rounds</TabsTrigger>}
          {(a.interviews || a.applications) && <TabsTrigger value="interviews">Interviews</TabsTrigger>}
          {(a.offers || a.applications) && <TabsTrigger value="offers">Offers</TabsTrigger>}
          {addon.data && <TabsTrigger value="updates">Company & updates{pendingUpdates > 0 && <Badge tone="warning">{pendingUpdates}</Badge>}</TabsTrigger>}
        </TabsList>
        <TabsContent value="overview" className="mt-4"><OverviewTab d={d} /></TabsContent>
        {addon.data && <TabsContent value="updates" className="mt-4">{tab === 'updates' && <DriveAddonPanel driveId={d.id} companyName={d.company.name} />}</TabsContent>}
        <TabsContent value="eligible" className="mt-4">{tab === 'eligible' && <EligibleTab d={d} />}</TabsContent>
        {a.applications && <TabsContent value="applicants" className="mt-4">{tab === 'applicants' && <ApplicantsTab d={d} onChanged={refresh} />}</TabsContent>}
        {(a.interviews || a.applications) && <TabsContent value="interviews" className="mt-4">{tab === 'interviews' && <InterviewsTab d={d} onChanged={refresh} />}</TabsContent>}
        {(a.offers || a.applications) && <TabsContent value="offers" className="mt-4">{tab === 'offers' && <DriveOffers d={d} />}</TabsContent>}
      </Tabs>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? confirmText[confirm]!.title : ''}
        description={confirm ? confirmText[confirm]!.body : ''}
        confirmLabel={confirm === 'DELETE' ? 'Delete drive' : confirm ? statusActions.find((s) => s.to === confirm)?.label ?? 'Confirm' : 'Confirm'}
        destructive={confirm === 'CANCELLED' || confirm === 'DELETE'}
        loading={setStatus.isPending || del.isPending}
        onConfirm={() => (confirm === 'DELETE' ? del.mutate() : confirm && setStatus.mutate(confirm))}
      />
    </>
  );
}

function OverviewTab({ d }: { d: DriveDetail }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        <Card>
          <CardHeader><CardTitle>Role</CardTitle></CardHeader>
          <CardContent className="space-y-4 pt-0">
            <p className="whitespace-pre-line text-sm">{d.description}</p>
            <KeyValue items={[
              { label: 'Package', value: formatCtc(d.ctcMinLpa, d.ctcMaxLpa, d.stipendMonthly) },
              { label: 'Compensation note', value: d.compensationNote ?? '—' },
              { label: 'Bond', value: <span className="whitespace-normal">{bondLine(d) ?? 'Not stated'}</span> },
              { label: 'Locations', value: d.locations.join(', ') || '—' },
              { label: 'Openings', value: d.openings ?? '—' },
              { label: 'Venue', value: d.venue ?? '—' },
              { label: 'Skills', value: d.requiredSkills.join(', ') || '—' },
              { label: 'Season', value: d.season?.name ?? '—' },
              { label: 'Résumé', value: d.resumeRequired ? 'Required' : 'Optional' },
              { label: 'Withdrawal', value: d.allowWithdrawal ? 'Allowed while in process' : 'Not allowed' },
            ]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Rounds</CardTitle></CardHeader>
          <Table>
            <THead><TR><TH>#</TH><TH>Round</TH><TH>When</TH><TH className="text-right">At this round</TH><TH className="text-right">Present</TH><TH>Results</TH></TR></THead>
            <TBody>
              {d.stages.map((s, i) => (
                <TR key={s.id}>
                  <TD className="tabular">{i + 1}</TD>
                  <TD className="font-medium">{s.name}<div className="text-xs text-muted-foreground">{STAGE_KIND_LABEL[s.kind]}{s.venue ? ` · ${s.venue}` : ''}</div></TD>
                  <TD className="text-sm">{s.scheduledAt ? formatDateTime(s.scheduledAt) : '—'}</TD>
                  <TD className="text-right tabular">{s.active}</TD>
                  <TD className="text-right tabular">{s.attendance}</TD>
                  <TD>{s.resultsPublishedAt ? <Badge tone="success">Published {formatDate(s.resultsPublishedAt)}</Badge> : <Badge>Not published</Badge>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      </div>
      <div className="space-y-5">
        <Card>
          <CardHeader><CardTitle>Eligibility</CardTitle></CardHeader>
          <CardContent className="space-y-3 pt-0">
            <div><div className="mb-1 text-xs font-medium text-muted-foreground">This drive</div><RuleList rules={d.eligibilityRules} lookup={d.lookup} /></div>
            <div><div className="mb-1 text-xs font-medium text-muted-foreground">Organization policy</div>{d.bypassPolicy ? <p className="text-sm">Bypassed for this drive</p> : <RuleList rules={d.policyRules} empty="No policy rules" />}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recruiter access</CardTitle><CardDescription>{d.activeRecruiters} active recruiter{d.activeRecruiters === 1 ? '' : 's'} at {d.company.name}.</CardDescription></CardHeader>
          <CardContent className="pt-0 text-sm">
            <p className="mb-1 text-xs text-muted-foreground">For released candidates they see name, department, graduation year and:</p>
            {d.releasedFields.length ? <ul className="list-inside list-disc">{RELEASABLE.filter((r) => d.releasedFields.includes(r.value)).map((r) => <li key={r.value}>{r.label}</li>)}</ul> : <p>Nothing else</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function EligibleTab({ d }: { d: DriveDetail }) {
  const { orgId, path, can } = useOrg();
  const [filter, setFilter] = useState<'eligible' | 'ineligible' | 'all'>('eligible');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['org', orgId, 'drive-eligibility', d.id, { filter, q, page }],
    queryFn: () => api.get<Paged<EligibilityRow> & { topBlockers?: { label: string; count: number }[] }>(`/orgs/${orgId}/drives/${d.id}/eligibility`, { filter, q, page, pageSize: 50 }),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Select className="h-9 w-44" aria-label="Filter" value={filter} onChange={(e) => { setFilter(e.target.value as typeof filter); setPage(1); }}>
          <option value="eligible">Eligible</option><option value="ineligible">Not eligible</option><option value="all">Everyone</option>
        </Select>
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search student" className="w-60" />
        <span className="text-xs text-muted-foreground">Evaluated now against the drive criteria and policy, for students in your scope.</span>
      </div>
      {list.isLoading ? <TableSkeleton rows={8} cols={5} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? <EmptyState icon={<LuUsers />} title="No students" /> : (
        <>
          <Table stack>
            <THead><TR><TH>Student</TH><TH>Department</TH><TH>Batch</TH><TH>Eligibility</TH><TH>Application</TH></TR></THead>
            <TBody>
              {list.data.items.map((r) => (
                <TR key={r.membershipId}>
                  <TD className="font-medium">{can('student.profile.read') ? <Link className="hover:underline" to={path(`/students/${r.membershipId}`)}>{r.fullName}</Link> : r.fullName}<div className="text-xs text-muted-foreground">{r.studentId ?? ''}</div></TD>
                  <TD>{r.department ?? '—'}</TD>
                  <TD className="text-sm">{r.batch ?? '—'}</TD>
                  <TD className="text-sm">{r.eligible ? <Badge tone="success">Eligible</Badge> : <ul className="space-y-0.5 text-xs text-destructive">{r.failed.map((f) => <li key={f.label}>{f.reason}</li>)}</ul>}</TD>
                  <TD>{r.applicationStatus ? <AppStatusBadge status={r.applicationStatus} /> : <span className="text-xs text-muted-foreground">Not applied</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

// ───────── Applicants & rounds ─────────

type Draft = Record<string, { outcome: Outcome; score: string; remarks: string }>;

function ApplicantsTab({ d, onChanged }: { d: DriveDetail; onChanged: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const live = ['PUBLISHED', 'CLOSED'].includes(d.status);
  const firstOpen = d.stages.find((s) => !s.resultsPublishedAt) ?? d.stages[0];
  const [stageId, setStageId] = useState<string>(live && firstOpen ? firstOpen.id : '');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<Draft>({});
  const [publishing, setPublishing] = useState(false);
  const [qrStage, setQrStage] = useState<string | null>(null);
  const [tool, setTool] = useState<null | 'export' | 'recheck'>(null);
  const [change, setChange] = useState<Change | null>(null);
  const stage = d.stages.find((s) => s.id === stageId);
  const key = ['org', orgId, 'drive-apps', d.id, { stageId, status, q, page }];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api.get<Paged<ApplicationRow>>(`/orgs/${orgId}/drives/${d.id}/applications`, { stageId: stageId || undefined, status: stageId ? 'ACTIVE' : status || undefined, q, page, pageSize: 100 }),
    placeholderData: keepPreviousData,
  });
  useEffect(() => { setPicked(new Set()); setDraft({}); }, [stageId, status, q, page]);
  const rows = list.data?.items ?? [];
  const resultFor = (r: ApplicationRow) => r.results.find((x) => x.stageId === stageId);
  const value = (r: ApplicationRow) => draft[r.id] ?? { outcome: resultFor(r)?.outcome ?? 'PENDING', score: resultFor(r)?.score?.toString() ?? '', remarks: resultFor(r)?.remarks ?? '' };
  const dirty = Object.keys(draft);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'drive-apps', d.id] }); onChanged(); };

  const saveOutcomes = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/drives/${d.id}/stages/${stageId}/results`, { results: dirty.map((id) => ({ applicationId: id, outcome: draft[id]!.outcome, score: draft[id]!.score === '' ? null : Number(draft[id]!.score), remarks: draft[id]!.remarks || null })) }),
    onSuccess: () => { toast.success('Outcomes saved. Students see them after you publish.'); setDraft({}); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const bulkOutcome = (o: Outcome) => setDraft((x) => { const n = { ...x }; for (const r of rows.filter((r) => picked.has(r.id))) n[r.id] = { ...value(r), outcome: o }; return n; });
  const publish = useMutation({
    mutationFn: () => api.post<{ passed: number; rejected: number; onHold: number; selected: number }>(`/orgs/${orgId}/drives/${d.id}/stages/${stageId}/publish`),
    onSuccess: (r) => { toast.success(`Published: ${r.passed} passed${r.selected ? ` (${r.selected} selected)` : ''}, ${r.rejected} not selected, ${r.onHold} on hold`); setPublishing(false); refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); setPublishing(false); },
  });
  const release = useMutation({
    mutationFn: (rel: boolean) => api.post(`/orgs/${orgId}/drives/${d.id}/release`, { applicationIds: [...picked], release: rel }),
    onSuccess: (_r, rel) => { toast.success(rel ? 'Released to recruiters' : 'Hidden from recruiters'); setPicked(new Set()); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const attend = useMutation({
    mutationFn: (present: boolean) => api.post(`/orgs/${orgId}/drives/${d.id}/stages/${stageId}/attendance`, { applicationIds: [...picked], present }),
    onSuccess: () => { toast.success('Attendance updated'); setPicked(new Set()); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const canRecord = (d.access.manage || d.access.interviews) && live && Boolean(stage);

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Select className="h-9 w-64" aria-label="Round" value={stageId} onChange={(e) => { setStageId(e.target.value); setPage(1); }}>
          <option value="">All applicants</option>
          {d.stages.map((s, i) => <option key={s.id} value={s.id}>Round {i + 1}: {s.name} ({s.active}){s.resultsPublishedAt ? ' · published' : ''}</option>)}
        </Select>
        {!stageId && (
          <Select className="h-9 w-40" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">Any status</option>
            {['APPLIED', 'IN_PROCESS', 'SELECTED', 'REJECTED', 'WITHDRAWN'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
          </Select>
        )}
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search applicant" className="w-56" />
        {stage && live && (d.access.manage || d.access.interviews) && <Button size="sm" variant="outline" onClick={() => setQrStage(stage.id)}><LuQrCode /> Attendance QR</Button>}
        <Button size="sm" variant="outline" onClick={() => setTool('export')}><LuDownload /> Download</Button>
        {live && <Button size="sm" variant="outline" onClick={() => setTool('recheck')}><LuClipboardCheck /> Check again</Button>}
        {stage && live && d.access.publishResults && <Button size="sm" className="ml-auto" onClick={() => setPublishing(true)} disabled={dirty.length > 0} title={dirty.length ? 'Save outcomes first' : undefined}><LuSend /> Publish round results</Button>}
      </div>
      {stage && !live && <p className="border-b px-4 py-2 text-xs text-muted-foreground">Rounds can be run once the drive is published.</p>}
      {picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{picked.size} selected</span>
          {canRecord && <>
            <span className="text-muted-foreground">Set outcome:</span>
            {(['PASSED', 'FAILED', 'ABSENT', 'ON_HOLD'] as const).map((o) => <Button key={o} size="sm" variant="outline" onClick={() => bulkOutcome(o)}>{OUTCOME_LABEL[o]}</Button>)}
            <Button size="sm" variant="outline" loading={attend.isPending} onClick={() => attend.mutate(true)}>Mark present</Button>
            <Button size="sm" variant="ghost" loading={attend.isPending} onClick={() => attend.mutate(false)}>Clear attendance</Button>
          </>}
          {d.access.recruiters && <>
            <Button size="sm" variant="outline" loading={release.isPending} onClick={() => release.mutate(true)}><LuEye /> Release to recruiters</Button>
            <Button size="sm" variant="ghost" loading={release.isPending} onClick={() => release.mutate(false)}><LuEyeOff /> Hide</Button>
          </>}
          {d.access.manage && live && <Button size="sm" variant="ghost" onClick={() => setChange({ kind: 'remove', ids: [...picked] })}><LuUserMinus /> Take out</Button>}
        </div>
      )}
      {list.isLoading ? <TableSkeleton rows={8} cols={6} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !rows.length ? <EmptyState icon={<LuUsers />} title={stageId ? 'No active candidates at this round' : 'No applicants yet'} /> : (
        <>
          <Table stack>
            <THead>
              <TR>
                <TH className="w-8"><input type="checkbox" aria-label="Select all" className="size-4" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></TH>
                <TH>Applicant</TH><TH>Academics</TH><TH>Status</TH>
                {stage ? <><TH>Present</TH><TH>Outcome</TH><TH>Score</TH><TH title="Visible to placement staff only, never to students or recruiters">Remarks <span className="font-normal normal-case text-muted-foreground">(staff only)</span></TH></> : <><TH>Round</TH><TH>Résumé</TH></>}
                <TH>Recruiters</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => {
                const v = value(r);
                const res = resultFor(r);
                return (
                  <TR key={r.id} className={cn(draft[r.id] && 'bg-primary/5')}>
                    <TD><input type="checkbox" aria-label={`Select ${r.fullName}`} className="size-4" checked={picked.has(r.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /></TD>
                    <TD className="font-medium">{r.fullName}<div className="text-xs text-muted-foreground">{[r.studentId, r.department, r.batch].filter(Boolean).join(' · ')}</div></TD>
                    <TD className="text-sm tabular">{r.cgpa != null ? `${r.cgpa} / ${r.cgpaScale ?? 10}` : '—'}{r.activeBacklogs > 0 && <div className="text-xs text-destructive">{r.activeBacklogs} backlog{r.activeBacklogs === 1 ? '' : 's'}</div>}{r.marksVerified && <div className="text-xs text-muted-foreground">college record</div>}</TD>
                    <TD><AppStatusBadge status={r.status} />{r.closedReason && <div className="mt-0.5 max-w-44 text-xs text-muted-foreground">{r.closedReason === 'OFFER_ACCEPTED' ? 'Took another offer' : r.closedNote ?? 'Taken out by the office'}</div>}{r.status === 'WITHDRAWN' && d.access.manage && live && <Button size="sm" variant="ghost" onClick={() => setChange({ kind: 'reinstate', row: r })}>Put back</Button>}{d.access.publishResults && !stage && ['REJECTED', 'SELECTED', 'IN_PROCESS'].includes(r.status) && <CorrectLink d={d} row={r} onPick={(id) => setChange({ kind: 'correct', row: r, stageId: id })} />}</TD>
                    {stage ? (
                      <>
                        <TD>{r.attendedStageIds.includes(stage.id) ? <Badge tone="success">Present</Badge> : <span className="text-xs text-muted-foreground">—</span>}</TD>
                        <TD>
                          {canRecord ? (
                            <Select className="h-8 w-36" aria-label={`Outcome for ${r.fullName}`} value={v.outcome} onChange={(e) => setDraft((x) => ({ ...x, [r.id]: { ...v, outcome: e.target.value as Outcome } }))}>
                              {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
                            </Select>
                          ) : res ? <OutcomeBadge outcome={res.outcome} /> : '—'}
                          {res?.decidedByKind === 'RECRUITER' && !draft[r.id] && <div className="mt-0.5 text-[11px] text-muted-foreground">by recruiter</div>}
                        </TD>
                        <TD>{canRecord ? <Input className="h-8 w-20" aria-label="Score" type="number" value={v.score} onChange={(e) => setDraft((x) => ({ ...x, [r.id]: { ...v, score: e.target.value } }))} /> : res?.score ?? '—'}</TD>
                        <TD>{canRecord ? <Input className="h-8 w-48" aria-label="Remarks (staff only)" placeholder="Internal note" value={v.remarks} onChange={(e) => setDraft((x) => ({ ...x, [r.id]: { ...v, remarks: e.target.value } }))} /> : <span className="text-sm">{res?.remarks ?? '—'}</span>}</TD>
                      </>
                    ) : (
                      <>
                        <TD className="text-sm">{r.currentStage?.name ?? '—'}</TD>
                        <TD>{r.resume ? <Button size="sm" variant="ghost" onClick={() => files.download(`/orgs/${orgId}/files/${r.resume!.fileId}/download`, `resume-v${r.resume!.version}.pdf`).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> v{r.resume.version}</Button> : <span className="text-xs text-muted-foreground">None</span>}</TD>
                      </>
                    )}
                    <TD>{r.releasedToRecruiterAt ? <Badge tone="teal">Released</Badge> : <span className="text-xs text-muted-foreground">Hidden</span>}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
        </>
      )}
      {dirty.length > 0 && (
        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t bg-card px-4 py-3">
          <span className="mr-auto text-sm text-muted-foreground">{dirty.length} unsaved change{dirty.length === 1 ? '' : 's'}</span>
          <Button variant="outline" onClick={() => setDraft({})}>Discard</Button>
          <Button loading={saveOutcomes.isPending} onClick={() => saveOutcomes.mutate()}>Save outcomes</Button>
        </div>
      )}
      <ConfirmDialog
        open={publishing}
        onOpenChange={setPublishing}
        title={`Publish results for “${stage?.name}”?`}
        description={`Students see their outcome. Passed candidates move to ${d.stages[d.stages.findIndex((s) => s.id === stageId) + 1]?.name ?? 'Selected (final round)'}; not selected and absent candidates are closed. Everyone at this round needs an outcome first.`}
        confirmLabel="Publish results"
        loading={publish.isPending}
        onConfirm={() => publish.mutate()}
      />
      {tool === 'export' && <ExportDialog d={d} stageId={stageId} onClose={() => setTool(null)} />}
      {tool === 'recheck' && <RecheckDialog d={d} canRemove={d.access.manage} onClose={() => setTool(null)} onRemove={(ids) => { setTool(null); setChange({ kind: 'remove', ids }); }} />}
      {change && <ChangeDialog d={d} change={change} onClose={() => setChange(null)} onDone={() => { setPicked(new Set()); refresh(); }} />}
      {qrStage && <AttendanceQrDialog driveId={d.id} stageId={qrStage} stageName={d.stages.find((s) => s.id === qrStage)?.name ?? ''} onClose={() => { setQrStage(null); refresh(); }} />}
    </Card>
  );
}

/** Offers to correct the latest published result, which is the only one the server lets anyone change. */
function CorrectLink({ d, row, onPick }: { d: DriveDetail; row: ApplicationRow; onPick: (stageId: string) => void }) {
  const last = [...d.stages].reverse().find((s) => s.resultsPublishedAt && row.results.some((r) => r.stageId === s.id && r.outcome !== 'PENDING'));
  return last ? <Button size="sm" variant="ghost" onClick={() => onPick(last.id)}>Correct result</Button> : null;
}

function AttendanceQrDialog({ driveId, stageId, stageName, onClose }: { driveId: string; stageId: string; stageName: string; onClose: () => void }) {
  const { orgId } = useOrg();
  // A fresh code every 60 s; each one is valid for 90 s, so a scan in progress isn't cut off.
  const q = useQuery({
    queryKey: ['org', orgId, 'attendance-code', stageId],
    queryFn: () => api.post<{ code: string; expiresAt: string; present: number; expected: number }>(`/orgs/${orgId}/drives/${driveId}/stages/${stageId}/attendance-code`),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const url = q.data ? `${window.location.origin}/app/org/${orgId}/attend/${q.data.code}` : '';
  const left = q.data ? Math.max(0, Math.round((new Date(q.data.expiresAt).getTime() - now) / 1000)) : 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Attendance: {stageName}</DialogTitle>
          <DialogDescription>Candidates at this round scan the code with their phone while signed in. The code changes every minute, so a photo shared later won’t work.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-3">
          {q.isLoading ? <p className="py-20 text-sm text-muted-foreground">Generating code…</p> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data && (
            <>
              <div className="rounded-xl bg-white p-4"><QRCodeSVG value={url} size={280} level="M" /></div>
              <div className="text-sm"><span className="font-semibold tabular">{q.data.present}</span> of {q.data.expected} present · code valid for {left}s</div>
            </>
          )}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Interviews ─────────

function InterviewsTab({ d, onChanged }: { d: DriveDetail; onChanged: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [stageId, setStageId] = useState('');
  const [panel, setPanel] = useState<Panel | 'new' | null>(null);
  const [removePanel, setRemovePanel] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [feedbackFor, setFeedbackFor] = useState<InterviewRow | null>(null);
  const key = ['org', orgId, 'drive-interviews', d.id, stageId];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<{ items: InterviewRow[] }>(`/orgs/${orgId}/drives/${d.id}/interviews`, { stageId: stageId || undefined }).then((r) => r.items) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'drive-interviews', d.id] }); onChanged(); };
  const update = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/orgs/${orgId}/drives/${d.id}/interviews/${id}`, { status }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const delPanel = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/drives/${d.id}/panels/${id}`), onSuccess: () => { setRemovePanel(null); onChanged(); }, onError: (e) => toast.error(errorMessage(e)) });
  const manage = d.access.interviews;
  const live = ['PUBLISHED', 'CLOSED'].includes(d.status);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <Select className="h-9 w-56" aria-label="Round" value={stageId} onChange={(e) => setStageId(e.target.value)}>
            <option value="">All rounds</option>
            {d.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          {manage && live && <Button size="sm" className="ml-auto" onClick={() => setScheduling(true)}><LuCalendarPlus /> Schedule interviews</Button>}
        </div>
        {list.isLoading ? <TableSkeleton rows={5} cols={5} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.length ? <EmptyState title="No interviews scheduled" description={live ? 'Schedule slots for candidates at a round.' : 'Interviews can be scheduled once the drive is published.'} /> : (
          <Table>
            <THead><TR><TH>When</TH><TH>Candidate</TH><TH>Round / panel</TH><TH>Where</TH><TH>Status</TH><TH>Feedback</TH><TH /></TR></THead>
            <TBody>
              {list.data.map((i) => (
                <TR key={i.id}>
                  <TD className="text-sm">{formatDateTime(i.scheduledAt)}<div className="text-xs text-muted-foreground">{i.durationMinutes} min</div></TD>
                  <TD className="font-medium">{i.application.membership.user.fullName}<div className="text-xs text-muted-foreground">{i.application.membership.studentId ?? ''}</div></TD>
                  <TD className="text-sm">{i.stage.name}<div className="text-xs text-muted-foreground">{i.panel?.name ?? 'No panel'}</div></TD>
                  <TD className="text-sm">{i.mode === 'ONLINE' ? (i.meetingUrl ? <a className="text-primary hover:underline" href={i.meetingUrl} target="_blank" rel="noreferrer noopener">Online link</a> : 'Online') : i.location ?? '—'}</TD>
                  <TD>
                    {manage ? (
                      <Select className="h-8 w-32" aria-label="Interview status" value={i.status} disabled={update.isPending} onChange={(e) => update.mutate({ id: i.id, status: e.target.value })}>
                        {['SCHEDULED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                      </Select>
                    ) : <Badge>{humanize(i.status)}</Badge>}
                  </TD>
                  <TD className="text-sm">{i.feedback.length ? i.feedback.map((f) => <div key={f.id} className="text-xs">{f.authorName}{f.authorKind === 'RECRUITER' ? ' (recruiter)' : ''}: {f.rating}/5 · {humanize(f.recommendation)}</div>) : <span className="text-xs text-muted-foreground">None</span>}</TD>
                  <TD>{manage && i.status !== 'CANCELLED' && <Button size="sm" variant="ghost" onClick={() => setFeedbackFor(i)}><LuMessageSquare /> Feedback</Button>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Panels</CardTitle>
          {manage && <Button size="sm" variant="outline" onClick={() => setPanel('new')}><LuPlus /> Add</Button>}
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          {!d.panels.length && <p className="text-sm text-muted-foreground">No panels yet.</p>}
          {d.panels.map((p) => (
            <div key={p.id} className="rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{p.name}</span>
                {manage && <span><Button size="icon-sm" variant="ghost" aria-label="Edit panel" onClick={() => setPanel(p)}><LuPencil /></Button><Button size="icon-sm" variant="ghost" aria-label="Delete panel" onClick={() => setRemovePanel(p.id)}><LuTrash2 /></Button></span>}
              </div>
              <ul className="mt-1 text-xs text-muted-foreground">{p.members.map((m, i) => <li key={i}>{m.name}{m.email ? ` · ${m.email}` : ''}</li>)}</ul>
            </div>
          ))}
        </CardContent>
      </Card>
      {panel && <PanelDialog driveId={d.id} panel={panel === 'new' ? null : panel} onClose={() => setPanel(null)} onSaved={onChanged} />}
      {scheduling && <ScheduleDialog d={d} onClose={() => setScheduling(false)} onDone={refresh} />}
      {feedbackFor && <FeedbackDialog driveId={d.id} interview={feedbackFor} onClose={() => setFeedbackFor(null)} onSaved={refresh} />}
      <ConfirmDialog open={Boolean(removePanel)} onOpenChange={(o) => !o && setRemovePanel(null)} title="Delete this panel?" description="Interviews assigned to it keep their time slot but lose the panel." confirmLabel="Delete panel" destructive loading={delPanel.isPending} onConfirm={() => removePanel && delPanel.mutate(removePanel)} />
    </div>
  );
}

function PanelDialog({ driveId, panel, onClose, onSaved }: { driveId: string; panel: Panel | null; onClose: () => void; onSaved: () => void }) {
  const { orgId } = useOrg();
  const [name, setName] = useState(panel?.name ?? '');
  const [members, setMembers] = useState(panel?.members.map((m) => ({ name: m.name, email: m.email ?? '' })) ?? [{ name: '', email: '' }]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name, members: members.filter((m) => m.name.trim()).map((m) => ({ name: m.name.trim(), email: m.email.trim() || null })) };
      return panel ? api.put(`/orgs/${orgId}/drives/${driveId}/panels/${panel.id}`, body) : api.post(`/orgs/${orgId}/drives/${driveId}/panels`, body);
    },
    onSuccess: () => { toast.success('Panel saved'); onSaved(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{panel ? 'Edit panel' : 'New panel'}</DialogTitle><DialogDescription>Interviewers can be your staff or the company’s people.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <Field label="Panel name" htmlFor="p-name" required><Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Panel A" /></Field>
          {members.map((m, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="Interviewer name" placeholder="Name" value={m.name} onChange={(e) => setMembers((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
              <Input aria-label="Interviewer email" placeholder="Email (optional)" value={m.email} onChange={(e) => setMembers((x) => x.map((y, j) => (j === i ? { ...y, email: e.target.value } : y)))} />
              <Button size="icon" variant="ghost" aria-label="Remove interviewer" disabled={members.length === 1} onClick={() => setMembers((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" disabled={members.length >= 12} onClick={() => setMembers((x) => [...x, { name: '', email: '' }])}><LuPlus /> Add interviewer</Button>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={name.trim().length < 2 || !members.some((m) => m.name.trim().length >= 2)} onClick={() => save.mutate()}>Save panel</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScheduleDialog({ d, onClose, onDone }: { d: DriveDetail; onClose: () => void; onDone: () => void }) {
  const { orgId } = useOrg();
  const [stageId, setStageId] = useState(d.stages.find((s) => s.active > 0)?.id ?? d.stages[0]!.id);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [startsAt, setStartsAt] = useState('');
  const [duration, setDuration] = useState('30');
  const [gap, setGap] = useState('30');
  const [mode, setMode] = useState<'IN_PERSON' | 'ONLINE'>('IN_PERSON');
  const [location, setLocation] = useState('');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [panelId, setPanelId] = useState('');
  const cands = useQuery({ queryKey: ['org', orgId, 'drive-apps', d.id, 'schedule', stageId], queryFn: () => api.get<Paged<ApplicationRow>>(`/orgs/${orgId}/drives/${d.id}/applications`, { stageId, status: 'ACTIVE', pageSize: 200 }) });
  useEffect(() => setPicked(new Set()), [stageId]);
  const rows = cands.data?.items ?? [];
  const save = useMutation({
    mutationFn: () => api.post<{ scheduled: number }>(`/orgs/${orgId}/drives/${d.id}/interviews`, {
      stageId, applicationIds: rows.filter((r) => picked.has(r.id)).map((r) => r.id), startsAt: new Date(startsAt).toISOString(), durationMinutes: Number(duration), slotGapMinutes: Number(gap), mode,
      location: mode === 'IN_PERSON' ? location || null : null, meetingUrl: mode === 'ONLINE' ? meetingUrl || null : null, panelId: panelId || null,
    }),
    onSuccess: (r) => { toast.success(`${r.scheduled} interview${r.scheduled === 1 ? '' : 's'} scheduled. Candidates have been notified.`); onDone(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ordered = useMemo(() => rows.filter((r) => picked.has(r.id)), [rows, picked]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Schedule interviews</DialogTitle><DialogDescription>Slots are assigned in the order shown, starting at the first slot.</DialogDescription></DialogHeader>
        <DialogBody className="grid max-h-[65vh] gap-4 overflow-y-auto sm:grid-cols-2">
          <Field label="Round" htmlFor="s-stage"><Select id="s-stage" value={stageId} onChange={(e) => setStageId(e.target.value)}>{d.stages.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.active})</option>)}</Select></Field>
          <Field label="Panel" htmlFor="s-panel"><Select id="s-panel" value={panelId} onChange={(e) => setPanelId(e.target.value)}><option value="">No panel</option>{d.panels.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
          <Field label="First slot" htmlFor="s-start" required><Input id="s-start" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Minutes each" htmlFor="s-dur"><Input id="s-dur" type="number" min={5} max={480} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
            <Field label="Gap between starts" htmlFor="s-gap" hint="0 = same time"><Input id="s-gap" type="number" min={0} max={480} value={gap} onChange={(e) => setGap(e.target.value)} /></Field>
          </div>
          <Field label="Mode" htmlFor="s-mode"><Select id="s-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="IN_PERSON">In person</option><option value="ONLINE">Online</option></Select></Field>
          {mode === 'IN_PERSON' ? <Field label="Location" htmlFor="s-loc"><Input id="s-loc" value={location} onChange={(e) => setLocation(e.target.value)} /></Field> : <Field label="Meeting link" htmlFor="s-url"><Input id="s-url" type="url" placeholder="https://…" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} /></Field>}
          <div className="sm:col-span-2">
            <div className="mb-1.5 flex items-center justify-between text-sm"><span className="font-medium">Candidates ({picked.size} chosen)</span><Button size="sm" variant="ghost" onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}>{picked.size === rows.length ? 'Clear' : 'Choose all'}</Button></div>
            {cands.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !rows.length ? <p className="text-sm text-muted-foreground">No active candidates at this round.</p> : (
              <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
                {rows.map((r) => (
                  <label key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <input type="checkbox" className="size-4" checked={picked.has(r.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
                    {r.fullName} <span className="text-xs text-muted-foreground">{r.studentId ?? ''}</span>
                    {r.interviews.some((i) => i.stageId === stageId) && <Badge className="ml-auto">Already scheduled</Badge>}
                  </label>
                ))}
              </div>
            )}
            {startsAt && ordered.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Last slot starts {formatDateTime(new Date(new Date(startsAt).getTime() + (ordered.length - 1) * Number(gap || 0) * 60_000).toISOString())}.</p>}
          </div>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!startsAt || !picked.size} onClick={() => save.mutate()}>Schedule {picked.size || ''}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FeedbackForm({ initial, onSubmit, busy }: { initial?: { rating: number; recommendation: string; comments: string | null }; onSubmit: (v: { rating: number; recommendation: string; comments: string | null }) => void; busy: boolean }) {
  const [rating, setRating] = useState(initial?.rating ?? 3);
  const [rec, setRec] = useState(initial?.recommendation ?? 'UNDECIDED');
  const [comments, setComments] = useState(initial?.comments ?? '');
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit({ rating, recommendation: rec, comments: comments.trim() || null }); }}>
      <Field label="Rating">
        <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <Button key={n} type="button" size="icon-sm" variant={rating === n ? 'default' : 'outline'} aria-pressed={rating === n} onClick={() => setRating(n)}>{n}</Button>)}</div>
      </Field>
      <Field label="Recommendation" htmlFor="fb-rec">
        <Select id="fb-rec" value={rec} onChange={(e) => setRec(e.target.value)}>{['STRONG_YES', 'YES', 'UNDECIDED', 'NO', 'STRONG_NO'].map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</Select>
      </Field>
      <Field label="Comments" htmlFor="fb-c"><Textarea id="fb-c" rows={4} value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
      <Button type="submit" loading={busy}>Save feedback</Button>
    </form>
  );
}

function FeedbackDialog({ driveId, interview, onClose, onSaved }: { driveId: string; interview: InterviewRow; onClose: () => void; onSaved: () => void }) {
  const { orgId } = useOrg();
  const save = useMutation({
    mutationFn: (v: { rating: number; recommendation: string; comments: string | null }) => api.put(`/orgs/${orgId}/drives/${driveId}/interviews/${interview.id}/feedback`, v),
    onSuccess: () => { toast.success('Feedback saved'); onSaved(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Feedback: {interview.application.membership.user.fullName}</DialogTitle><DialogDescription>{interview.stage.name} · {formatDateTime(interview.scheduledAt)}. Saving again replaces your earlier feedback.</DialogDescription></DialogHeader>
        <DialogBody><FeedbackForm onSubmit={(v) => save.mutate(v)} busy={save.isPending} /></DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function DriveOffers({ d }: { d: DriveDetail }) {
  const { orgId } = useOrg();
  const selected = useQuery({ queryKey: ['org', orgId, 'drive-apps', d.id, 'selected'], queryFn: () => api.get<Paged<ApplicationRow>>(`/orgs/${orgId}/drives/${d.id}/applications`, { status: 'SELECTED', pageSize: 200 }) });
  const awaiting = (selected.data?.items ?? []).filter((a) => !a.offers.some((o) => o.status !== 'REVOKED')).map((a) => ({ membershipId: a.membershipId, fullName: a.fullName }));
  return (
    <div className="space-y-3">
      {awaiting.length > 0 && d.access.offers && <p className="text-sm text-muted-foreground">{awaiting.length} selected student{awaiting.length === 1 ? '' : 's'} without an offer yet.</p>}
      <OffersTable driveId={d.id} selected={awaiting} />
    </div>
  );
}
