import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuBriefcase, LuCalendarRange, LuDownload, LuFileSpreadsheet, LuFileUp, LuHeartHandshake, LuPlus, LuTrash2, LuTrophy, LuUsers } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage, files } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { formatDate, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { StudentRow } from '@/types/students';
import type { CompanyListItem, DriveDetail, DriveListItem, DriveStatus, EligibilityPreview, EligibilityRule, EmploymentType, Offer, OfferStatus, PlacementPolicy, PlacementStats, ReleasableField, StageKind } from '@/types/placements';
import { CAREER_PATH_LABEL, type CareerPath } from '@/types/students';
import { bondFieldDefs, bondFromPayload, BondInputs, bondInitial, bondLine, bondProblem, emptyBond, fromBond, toBond, type BondForm } from './Bond';
import { ReportedOffers, useReportsWaiting } from './OfferReports';
import { downloadSeasonReport, useSeasons } from './SeasonsPage';
import { RequirePerm, useBatches, useDepartments } from '../organization/shared';
import { FormDialog } from '../students/form';
import { DriveStatusBadge, EMPLOYMENT_LABEL, EMPLOYMENT_TYPES, formatCtc, OfferStatusBadge, RELEASABLE, RuleBuilder, RuleList, ruleProblem, STAGE_KINDS, STAGE_KIND_LABEL } from './common';

// ───────────────────────── Drives list ─────────────────────────

export function DrivesPage() {
  return <RequirePerm perm="placement.drive.read"><DrivesInner /></RequirePerm>;
}

function DrivesInner() {
  const { orgId, path, me } = useOrg();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<DriveStatus | ''>('');
  const [page, setPage] = useState(1);
  const staff = me.userType === 'ORGANIZATION_STAFF';
  const list = useQuery({
    queryKey: ['org', orgId, 'drives', { q, status, page }],
    queryFn: () => api.get<Paged<DriveListItem>>(`/orgs/${orgId}/drives`, { q, status, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
    enabled: staff,
  });
  if (!staff) return <EmptyState title="Placement drives" description="Students see drives under Opportunities." action={<Button asChild><Link to={path('/opportunities')}>Open opportunities</Link></Button>} />;
  return (
    <>
      <PageHeader title="Placement drives" description="Recruitment drives, their eligibility, rounds and outcomes." actions={<Can perm="placement.drive.create"><Button asChild><Link to={path('/drives/new')}><LuPlus /> New drive</Link></Button></Can>} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b p-3">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search title or company" className="w-72" />
          <Select className="h-9 w-44" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value as DriveStatus | ''); setPage(1); }}>
            <option value="">All statuses</option>
            {(['DRAFT', 'PROPOSED', 'PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED'] as const).map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
          </Select>
        </div>
        {list.isLoading ? <TableSkeleton rows={8} cols={6} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
          <EmptyState icon={<LuBriefcase />} title={q || status ? 'No drives match' : 'No drives yet'} description={q || status ? undefined : 'Create a drive for a company in your database, or review drives recruiters propose.'} />
        ) : (
          <>
            <Table>
              <THead><TR><TH>Drive</TH><TH>Status</TH><TH>Package</TH><TH>Deadline</TH><TH className="text-right">Applicants</TH><TH className="text-right">Selected</TH><TH className="text-right">Offers</TH></TR></THead>
              <TBody>
                {list.data.items.map((d) => (
                  <TR key={d.id} className="cursor-pointer" onClick={() => navigate(path(`/drives/${d.id}`))}>
                    <TD><Link to={path(`/drives/${d.id}`)} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{d.title}</Link><div className="text-xs text-muted-foreground">{d.company.name} · {EMPLOYMENT_LABEL[d.employmentType]}</div></TD>
                    <TD><DriveStatusBadge status={d.status} /></TD>
                    <TD className="text-sm">{formatCtc(d.ctcMinLpa, d.ctcMaxLpa, d.stipendMonthly)}</TD>
                    <TD className="text-sm">{d.applicationDeadline ? formatDate(d.applicationDeadline) : '—'}</TD>
                    <TD className="text-right tabular">{d.applications}</TD>
                    <TD className="text-right tabular">{d.selected}</TD>
                    <TD className="text-right tabular">{d.offers}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ───────────────────────── Drive editor ─────────────────────────

interface StageDraft { id?: string; name: string; kind: StageKind; scheduledAt: string; venue: string }
interface DriveFormState {
  companyId: string;
  /** undefined = let the server use the current season */
  seasonId?: string;
  title: string;
  description: string;
  employmentType: EmploymentType;
  locations: string;
  ctcMinLpa: string;
  ctcMaxLpa: string;
  stipendMonthly: string;
  compensationNote: string;
  bond: BondForm;
  requiredSkills: string;
  openings: string;
  applicationDeadline: string;
  driveDate: string;
  venue: string;
  bypassPolicy: boolean;
  resumeRequired: boolean;
  allowWithdrawal: boolean;
  releasedFields: ReleasableField[];
  eligibilityRules: EligibilityRule[];
  stages: StageDraft[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (v: string | null | undefined) => {
  if (!v) return '';
  const d = new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function emptyForm(companyId = ''): DriveFormState {
  return {
    companyId, title: '', description: '', employmentType: 'FULL_TIME', locations: '', ctcMinLpa: '', ctcMaxLpa: '', stipendMonthly: '', compensationNote: '', bond: emptyBond, requiredSkills: '',
    openings: '', applicationDeadline: '', driveDate: '', venue: '', bypassPolicy: false, resumeRequired: true, allowWithdrawal: true, releasedFields: ['ACADEMICS', 'SKILLS', 'RESUME'], eligibilityRules: [],
    stages: [{ name: 'Online assessment', kind: 'ASSESSMENT', scheduledAt: '', venue: '' }, { name: 'Technical interview', kind: 'TECHNICAL_INTERVIEW', scheduledAt: '', venue: '' }, { name: 'HR interview', kind: 'HR_INTERVIEW', scheduledAt: '', venue: '' }],
  };
}

function fromDrive(d: DriveDetail): DriveFormState {
  return {
    companyId: d.company.id, seasonId: d.season?.id ?? '', title: d.title, description: d.description, employmentType: d.employmentType, locations: d.locations.join(', '),
    ctcMinLpa: d.ctcMinLpa?.toString() ?? '', ctcMaxLpa: d.ctcMaxLpa?.toString() ?? '', stipendMonthly: d.stipendMonthly?.toString() ?? '', compensationNote: d.compensationNote ?? '', bond: fromBond(d),
    requiredSkills: d.requiredSkills.join(', '), openings: d.openings?.toString() ?? '', applicationDeadline: toLocal(d.applicationDeadline), driveDate: toLocal(d.driveDate), venue: d.venue ?? '',
    bypassPolicy: d.bypassPolicy, resumeRequired: d.resumeRequired, allowWithdrawal: d.allowWithdrawal, releasedFields: d.releasedFields, eligibilityRules: d.eligibilityRules,
    stages: d.stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind, scheduledAt: toLocal(s.scheduledAt), venue: s.venue ?? '' })),
  };
}

export function DriveEditorPage() {
  const { driveId } = useParams();
  return <RequirePerm perm={driveId ? 'placement.drive.manage' : 'placement.drive.create'}><DriveEditor driveId={driveId} /></RequirePerm>;
}

function DriveEditor({ driveId }: { driveId?: string }) {
  const { orgId, path, can } = useOrg();
  const [params] = useSearchParams();
  const existing = useQuery({ queryKey: ['org', orgId, 'drive', driveId], queryFn: () => api.get<DriveDetail>(`/orgs/${orgId}/drives/${driveId}`), enabled: Boolean(driveId) });
  if (driveId && existing.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (driveId && (existing.error || !existing.data)) return <Card><ErrorState error={existing.error} onRetry={existing.refetch} /></Card>;
  return <DriveForm key={driveId ?? 'new'} initial={existing.data ? fromDrive(existing.data) : emptyForm(params.get('companyId') ?? '')} driveId={driveId} status={existing.data?.status} canRelease={can('recruiter.manage')} back={driveId ? path(`/drives/${driveId}`) : path('/drives')} companyName={existing.data?.company.name} />;
}

function DriveForm({ initial, driveId, status, canRelease, back, companyName }: { initial: DriveFormState; driveId?: string; status?: DriveStatus; canRelease: boolean; back: string; companyName?: string }) {
  const { orgId, path, can } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState<DriveFormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [companyQ, setCompanyQ] = useState('');
  const set = <K extends keyof DriveFormState>(k: K, v: DriveFormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const depts = useDepartments();
  const batches = useBatches();
  const seasons = useSeasons(can('placement.application.read'));
  const companies = useQuery({
    queryKey: ['org', orgId, 'companies', 'picker', companyQ],
    queryFn: () => api.get<Paged<CompanyListItem>>(`/orgs/${orgId}/companies`, { q: companyQ, pageSize: 50 }),
    enabled: !driveId,
    placeholderData: keepPreviousData,
  });
  const preselected = useQuery({
    queryKey: ['org', orgId, 'company-name', initial.companyId],
    queryFn: () => api.get<{ id: string; name: string }>(`/orgs/${orgId}/companies/${initial.companyId}`),
    enabled: Boolean(!driveId && initial.companyId),
  });

  // Live eligibility preview (debounced)
  const rulesValid = f.eligibilityRules.every((r) => !ruleProblem(r));
  const previewKey = JSON.stringify([f.eligibilityRules, f.bypassPolicy, f.ctcMinLpa, f.ctcMaxLpa]);
  const [debouncedKey, setDebouncedKey] = useState(previewKey);
  useEffect(() => { const t = setTimeout(() => setDebouncedKey(previewKey), 450); return () => clearTimeout(t); }, [previewKey]);
  const preview = useQuery({
    queryKey: ['org', orgId, 'eligibility-preview', debouncedKey],
    queryFn: () => {
      const [rules, bypass, min, max] = JSON.parse(debouncedKey) as [EligibilityRule[], boolean, string, string];
      return api.post<EligibilityPreview>(`/orgs/${orgId}/placements/eligibility-preview`, { eligibilityRules: rules, bypassPolicy: bypass, ctcMinLpa: numOrNull(min), ctcMaxLpa: numOrNull(max) });
    },
    enabled: rulesValid,
    placeholderData: keepPreviousData,
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!f.companyId) errs.companyId = 'Choose a company';
    if (f.title.trim().length < 2) errs.title = 'Required';
    if (f.description.trim().length < 20) errs.description = 'Describe the role in at least 20 characters';
    if (!f.stages.length) errs.stages = 'Add at least one round';
    if (f.stages.some((s) => s.name.trim().length < 2)) errs.stages = 'Every round needs a name';
    const bondError = bondProblem(f.bond);
    if (bondError) errs.bond = bondError;
    if (!rulesValid) errs.eligibilityRules = 'Complete or remove the highlighted criteria';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body: Record<string, unknown> = {
      title: f.title.trim(), description: f.description.trim(), employmentType: f.employmentType, locations: list(f.locations),
      ctcMinLpa: numOrNull(f.ctcMinLpa), ctcMaxLpa: numOrNull(f.ctcMaxLpa), stipendMonthly: numOrNull(f.stipendMonthly), compensationNote: f.compensationNote.trim() || null, ...toBond(f.bond),
      requiredSkills: list(f.requiredSkills), openings: numOrNull(f.openings),
      applicationDeadline: f.applicationDeadline ? new Date(f.applicationDeadline).toISOString() : null, driveDate: f.driveDate ? new Date(f.driveDate).toISOString() : null,
      venue: f.venue.trim() || null, bypassPolicy: f.bypassPolicy, resumeRequired: f.resumeRequired, allowWithdrawal: f.allowWithdrawal, eligibilityRules: f.eligibilityRules,
      ...(canRelease ? { releasedFields: f.releasedFields } : {}), ...(f.seasonId !== undefined ? { seasonId: f.seasonId || null } : {}),
    };
    const stages = f.stages.map((s) => ({ id: s.id, name: s.name.trim(), kind: s.kind, scheduledAt: s.scheduledAt ? new Date(s.scheduledAt).toISOString() : null, venue: s.venue.trim() || null }));
    setBusy(true);
    try {
      if (driveId) {
        const r = await api.patch<{ warning?: string }>(`/orgs/${orgId}/drives/${driveId}`, body);
        await api.put(`/orgs/${orgId}/drives/${driveId}/stages`, { stages });
        if (r.warning) toast.warning(r.warning);
        toast.success('Drive saved');
        qc.invalidateQueries({ queryKey: ['org', orgId, 'drive', driveId] });
        qc.invalidateQueries({ queryKey: ['org', orgId, 'drives'] });
        navigate(path(`/drives/${driveId}`));
      } else {
        const r = await api.post<{ id: string }>(`/orgs/${orgId}/drives`, { ...body, companyId: f.companyId, stages: stages.map(({ id: _i, ...s }) => s) });
        toast.success('Drive created as a draft');
        qc.invalidateQueries({ queryKey: ['org', orgId, 'drives'] });
        navigate(path(`/drives/${r.id}`));
      }
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const companyOptions = companies.data?.items ?? [];
  const deptOpts = (depts.data ?? []).map((d) => ({ id: d.id, label: d.code }));
  const batchOpts = (batches.data ?? []).map((b) => ({ id: b.id, label: b.name }));
  const moveStage = (i: number, d: -1 | 1) => setF((s) => { const n = [...s.stages]; [n[i], n[i + d]] = [n[i + d]!, n[i]!]; return { ...s, stages: n }; });

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader
        eyebrow={<Link to={path('/drives')} className="hover:underline">Placement drives</Link>}
        title={driveId ? 'Edit drive' : 'New drive'}
        description={driveId ? (status === 'PUBLISHED' ? 'This drive is live. Eligibility changes apply to new applications only.' : undefined) : 'Drives start as drafts. Students see them once you publish.'}
        actions={<><Button type="button" variant="outline" asChild><Link to={back}>Cancel</Link></Button><Button type="submit" loading={busy}>{driveId ? 'Save changes' : 'Create draft'}</Button></>}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Role</CardTitle></CardHeader>
            <CardContent className="grid gap-4 pt-0 sm:grid-cols-2">
              <Field label="Company" required error={errors.companyId} className="sm:col-span-2">
                {driveId ? <Input value={companyName ?? ''} disabled aria-label="Company" /> : (
                  <div className="flex gap-2">
                    <SearchInput value={companyQ} onChange={setCompanyQ} placeholder="Search companies" className="w-56" />
                    <Select aria-label="Company" value={f.companyId} onChange={(e) => set('companyId', e.target.value)}>
                      <option value="">Choose…</option>
                      {preselected.data && !companyOptions.some((c) => c.id === preselected.data!.id) && <option value={preselected.data.id}>{preselected.data.name}</option>}
                      {companyOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                  </div>
                )}
              </Field>
              <Field label="Title" required error={errors.title} htmlFor="d-title"><Input id="d-title" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Graduate Software Engineer" /></Field>
              <Field label="Type" htmlFor="d-type"><Select id="d-type" value={f.employmentType} onChange={(e) => set('employmentType', e.target.value as EmploymentType)}>{EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABEL[t]}</option>)}</Select></Field>
              {Boolean(seasons.data?.items.length) && (
                <Field label="Season" htmlFor="d-season" className="sm:col-span-2"><Select id="d-season" value={f.seasonId ?? seasons.data!.items.find((s) => s.isCurrent)?.id ?? ''} onChange={(e) => set('seasonId', e.target.value)}><option value="">No season</option>{seasons.data!.items.filter((s) => !s.closedAt || s.id === f.seasonId).map((s) => <option key={s.id} value={s.id}>{s.name}{s.isCurrent ? ' (current)' : ''}</option>)}</Select></Field>
              )}
              <Field label="Description" required error={errors.description} htmlFor="d-desc" className="sm:col-span-2"><Textarea id="d-desc" rows={6} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Responsibilities, team, selection process…" /></Field>
              <Field label="Locations" htmlFor="d-loc" hint="Comma separated"><Input id="d-loc" value={f.locations} onChange={(e) => set('locations', e.target.value)} /></Field>
              <Field label="Openings" htmlFor="d-open"><Input id="d-open" type="number" min={1} value={f.openings} onChange={(e) => set('openings', e.target.value)} /></Field>
              <Field label="CTC from (LPA)" htmlFor="d-min" error={errors.ctcMinLpa}><Input id="d-min" type="number" step="0.1" min={0} value={f.ctcMinLpa} onChange={(e) => set('ctcMinLpa', e.target.value)} /></Field>
              <Field label="CTC up to (LPA)" htmlFor="d-max" error={errors.ctcMaxLpa}><Input id="d-max" type="number" step="0.1" min={0} value={f.ctcMaxLpa} onChange={(e) => set('ctcMaxLpa', e.target.value)} /></Field>
              <Field label="Monthly stipend (₹)" htmlFor="d-stip"><Input id="d-stip" type="number" min={0} value={f.stipendMonthly} onChange={(e) => set('stipendMonthly', e.target.value)} /></Field>
              <Field label="Compensation note" htmlFor="d-cnote"><Input id="d-cnote" value={f.compensationNote} onChange={(e) => set('compensationNote', e.target.value)} placeholder="e.g. includes joining bonus" /></Field>
              <BondInputs id="d" value={f.bond} onChange={(b) => set('bond', b)} error={errors.bond} />
              <Field label="Skills mentioned" htmlFor="d-skills" hint="Shown to students. Use an eligibility criterion to require them." className="sm:col-span-2"><Input id="d-skills" value={f.requiredSkills} onChange={(e) => set('requiredSkills', e.target.value)} /></Field>
              <Field label="Application deadline" htmlFor="d-dl"><Input id="d-dl" type="datetime-local" value={f.applicationDeadline} onChange={(e) => set('applicationDeadline', e.target.value)} /></Field>
              <Field label="Drive date" htmlFor="d-date"><Input id="d-date" type="datetime-local" value={f.driveDate} onChange={(e) => set('driveDate', e.target.value)} /></Field>
              <Field label="Venue" htmlFor="d-venue" className="sm:col-span-2"><Input id="d-venue" value={f.venue} onChange={(e) => set('venue', e.target.value)} /></Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Eligibility</CardTitle><CardDescription>Criteria for this drive. Your organization’s placement policy is applied on top unless you bypass it.</CardDescription></CardHeader>
            <CardContent className="space-y-3 pt-0">
              <RuleBuilder rules={f.eligibilityRules} onChange={(r) => set('eligibilityRules', r)} departments={deptOpts} batches={batchOpts} />
              {errors.eligibilityRules && <p className="text-xs text-destructive">{errors.eligibilityRules}</p>}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.bypassPolicy} onChange={(e) => set('bypassPolicy', e.target.checked)} /> Bypass the organization placement policy for this drive</label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Recruitment rounds</CardTitle><CardDescription>In order. Students move to the next round when you publish a round’s results.</CardDescription></CardHeader>
            <CardContent className="space-y-2 pt-0">
              {f.stages.map((s, i) => (
                <div key={s.id ?? `n${i}`} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-2 2xl:grid-cols-[1fr_170px_190px_1fr_auto]">
                  <Input aria-label="Round name" value={s.name} onChange={(e) => setF((x) => ({ ...x, stages: x.stages.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) }))} />
                  <Select aria-label="Round type" value={s.kind} onChange={(e) => setF((x) => ({ ...x, stages: x.stages.map((y, j) => (j === i ? { ...y, kind: e.target.value as StageKind } : y)) }))}>{STAGE_KINDS.map((k) => <option key={k} value={k}>{STAGE_KIND_LABEL[k]}</option>)}</Select>
                  <Input aria-label="Round date" type="datetime-local" value={s.scheduledAt} onChange={(e) => setF((x) => ({ ...x, stages: x.stages.map((y, j) => (j === i ? { ...y, scheduledAt: e.target.value } : y)) }))} />
                  <Input aria-label="Round venue" placeholder="Venue / link" value={s.venue} onChange={(e) => setF((x) => ({ ...x, stages: x.stages.map((y, j) => (j === i ? { ...y, venue: e.target.value } : y)) }))} />
                  <div className="flex">
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => moveStage(i, -1)}>↑</Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === f.stages.length - 1} onClick={() => moveStage(i, 1)}>↓</Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove round" onClick={() => setF((x) => ({ ...x, stages: x.stages.filter((_, j) => j !== i) }))}><LuTrash2 /></Button>
                  </div>
                </div>
              ))}
              {errors.stages && <p className="text-xs text-destructive">{errors.stages}</p>}
              <Button type="button" size="sm" variant="outline" disabled={f.stages.length >= 12} onClick={() => setF((x) => ({ ...x, stages: [...x.stages, { name: '', kind: 'OTHER', scheduledAt: '', venue: '' }] }))}><LuPlus /> Add round</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Applications and recruiter access</CardTitle></CardHeader>
            <CardContent className="space-y-3 pt-0 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={f.resumeRequired} onChange={(e) => set('resumeRequired', e.target.checked)} /> Students must attach a résumé</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={f.allowWithdrawal} onChange={(e) => set('allowWithdrawal', e.target.checked)} /> Students may withdraw while in process</label>
              <div>
                <div className="mb-1.5 font-medium">Shared with the company’s recruiters, for candidates you release</div>
                <p className="mb-2 text-xs text-muted-foreground">Name, department and graduation year are always shown. Nothing is visible until you release a candidate.</p>
                {!canRelease && <p className="mb-2 text-xs text-muted-foreground">You need recruiter-management access to change this.</p>}
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {RELEASABLE.map((r) => (
                    <label key={r.value} className="flex items-center gap-2">
                      <input type="checkbox" className="size-4" disabled={!canRelease} checked={f.releasedFields.includes(r.value)} onChange={(e) => set('releasedFields', e.target.checked ? [...f.releasedFields, r.value] : f.releasedFields.filter((x) => x !== r.value))} />
                      {r.label}
                    </label>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardHeader><CardTitle>Who qualifies</CardTitle><CardDescription>Live count of enrolled students in your scope who meet these criteria and the policy.</CardDescription></CardHeader>
            <CardContent className="space-y-3 pt-0">
              {!rulesValid ? <p className="text-sm text-muted-foreground">Complete the criteria to see a count.</p> : preview.isLoading ? <p className="text-sm text-muted-foreground">Calculating…</p> : preview.error ? <p className="text-sm text-destructive">{errorMessage(preview.error)}</p> : preview.data && (
                <>
                  <div className="font-display text-3xl font-bold tabular">{preview.data.eligible}<span className="text-base font-normal text-muted-foreground"> / {preview.data.students}</span></div>
                  <p className="text-xs text-muted-foreground">students eligible</p>
                  {preview.data.rules.length > 0 && (
                    <ul className="space-y-1.5 border-t pt-3 text-sm">
                      {preview.data.rules.map((r) => (
                        <li key={`${r.source}${r.label}`} className="flex justify-between gap-2">
                          <span>{r.label} {r.source === 'POLICY' && <Badge>Policy</Badge>}</span>
                          <span className="shrink-0 tabular text-muted-foreground">{r.failed ? `−${r.failed}` : '✓'}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {preview.data.students === 0 && <p className="text-xs text-muted-foreground">No enrolled students are in your scope yet.</p>}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  );
}

// ───────────────────────── Placement policy ─────────────────────────

export function PlacementPolicyPage() {
  return <RequirePerm perm={['placement.policy.manage', 'placement.drive.read']}><PolicyInner /></RequirePerm>;
}

function PolicyInner() {
  const { orgId, can, me } = useOrg();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['org', orgId, 'placement-policy'], queryFn: () => api.get<PlacementPolicy>(`/orgs/${orgId}/placements/policy`) });
  const depts = useDepartments();
  const batches = useBatches();
  const [rules, setRules] = useState<EligibilityRule[] | null>(null);
  const save = useMutation({
    mutationFn: (r: EligibilityRule[]) => api.put(`/orgs/${orgId}/placements/policy`, { ...settingsOf(q.data!), rules: r }),
    onSuccess: () => { toast.success('Placement policy saved'); setRules(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'placement-policy'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={4} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const editing = rules ?? q.data.rules;
  const manage = can('placement.policy.manage');
  const lookup = { departments: Object.fromEntries((depts.data ?? []).map((d) => [d.id, d.code])), batches: Object.fromEntries((batches.data ?? []).map((b) => [b.id, b.name])) };
  return (
    <>
      <PageHeader title="Placement policy" description="Rules applied to every drive unless a drive explicitly bypasses them. Typical uses: one-offer rules, package upgrade rules, minimum academic bars." />
      <OfferRulesCard key={q.data.updatedAt ?? 'new'} policy={q.data} manage={manage} />
      <Card>
        <CardHeader><CardTitle>Policy rules</CardTitle><CardDescription>{q.data.updatedAt ? `Last changed ${formatDate(q.data.updatedAt)}.` : 'No policy set yet.'} Declined and revoked offers never count towards offer limits.</CardDescription></CardHeader>
        <CardContent className="space-y-4 pt-0">
          {manage ? (
            <>
              <RuleBuilder rules={editing} onChange={setRules} departments={(depts.data ?? []).map((d) => ({ id: d.id, label: d.code }))} batches={(batches.data ?? []).map((b) => ({ id: b.id, label: b.name }))} />
              <div className="flex gap-2">
                <Button loading={save.isPending} disabled={!rules || editing.some((r) => ruleProblem(r))} onClick={() => save.mutate(editing)}>Save policy</Button>
                {rules && <Button variant="outline" onClick={() => setRules(null)}>Discard changes</Button>}
              </div>
            </>
          ) : <RuleList rules={q.data.rules} lookup={lookup} empty={me.userType === 'STUDENT_ALUMNI' ? 'No organization-wide rules.' : 'No policy set.'} />}
        </CardContent>
      </Card>
    </>
  );
}

const settingsOf = (p: PlacementPolicy) => ({ acceptRule: p.acceptRule, upgradeMinPercent: p.upgradeMinPercent, upgradeMinCtcLpa: p.upgradeMinCtcLpa, offerReplyDays: p.offerReplyDays });

/** What accepting a job does. Saving keeps the rules below as they are on the server. */
function OfferRulesCard({ policy, manage }: { policy: PlacementPolicy; manage: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [rule, setRule] = useState(policy.acceptRule);
  const [percent, setPercent] = useState(policy.upgradeMinPercent?.toString() ?? '');
  const [ctc, setCtc] = useState(policy.upgradeMinCtcLpa?.toString() ?? '');
  const [days, setDays] = useState(policy.offerReplyDays?.toString() ?? '');
  const upgrade = rule === 'ONE_JOB_UPGRADE';
  const save = useMutation({
    mutationFn: () => api.put(`/orgs/${orgId}/placements/policy`, { rules: policy.rules, acceptRule: rule, upgradeMinPercent: upgrade ? numOrNull(percent) : null, upgradeMinCtcLpa: upgrade ? numOrNull(ctc) : null, offerReplyDays: numOrNull(days) }),
    onSuccess: () => { toast.success('Offer rules saved'); qc.invalidateQueries({ queryKey: ['org', orgId, 'placement-policy'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="mb-5">
      <CardHeader><CardTitle>When a student accepts a job</CardTitle><CardDescription>Internship offers never count as a placement and never close anything.</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0">
        <fieldset disabled={!manage} className="space-y-2">
          <legend className="sr-only">Rule</legend>
          {([['NONE', 'Nothing changes', 'They can keep applying and hold several accepted offers.'], ['ONE_JOB', 'One job per student', 'Their other offers are declined and they leave the other drives.'], ['ONE_JOB_UPGRADE', 'One job, unless a much better one comes', 'They may still sit for drives that beat the job they took by the amount below.']] as const).map(([k, label, hint]) => (
            <label key={k} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/5"><input type="radio" name="accept-rule" className="mt-1" checked={rule === k} onChange={() => setRule(k)} /><span className="text-sm"><span className="block font-medium">{label}</span><span className="text-muted-foreground">{hint}</span></span></label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          {upgrade && <><Field label="Pays at least this much more (%)" htmlFor="or-p"><Input id="or-p" type="number" min={0} max={1000} disabled={!manage} value={percent} onChange={(e) => setPercent(e.target.value)} /></Field><Field label="And at least (LPA)" htmlFor="or-c"><Input id="or-c" type="number" min={0} step="0.1" disabled={!manage} value={ctc} onChange={(e) => setCtc(e.target.value)} /></Field></>}
          <Field label="Days to answer an offer" htmlFor="or-d" hint="Blank means no limit. Unanswered offers expire."><Input id="or-d" type="number" min={1} max={90} disabled={!manage} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
        </div>
        {manage && <Button loading={save.isPending} disabled={upgrade && !percent && !ctc} onClick={() => save.mutate()}>Save offer rules</Button>}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── Placement overview (stats) ─────────────────────────

export function PlacementsOverviewPage() {
  return <RequirePerm perm="placement.application.read"><OverviewInner /></RequirePerm>;
}

function OverviewInner() {
  const { orgId, path, can } = useOrg();
  const batches = useBatches();
  const seasons = useSeasons();
  const [batchId, setBatchId] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const seasonId = chosen ?? seasons.data?.items.find((s) => s.isCurrent)?.id ?? '';
  const q = useQuery({ queryKey: ['org', orgId, 'placement-stats', batchId, seasonId], queryFn: () => api.get<PlacementStats>(`/orgs/${orgId}/placements/stats`, { batchId, seasonId }), placeholderData: keepPreviousData, enabled: !seasons.isLoading });
  const d = q.data;
  const away = d ? Object.entries(d.otherPlans) : [];
  return (
    <>
      <PageHeader
        title="Placements"
        description="A student counts as placed once they accept a job. Offers and placed students are counted separately."
        actions={<>
          <Button variant="outline" asChild><Link to={path('/placements/check-on')}><LuHeartHandshake /> Students to check on</Link></Button>
          <Button variant="outline" asChild><Link to={path('/placements/seasons')}><LuCalendarRange /> Seasons</Link></Button>
          {can('report.export') && <Button variant="outline" onClick={() => downloadSeasonReport(orgId, seasonId || undefined)}><LuFileSpreadsheet /> Excel report</Button>}
        </>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {Boolean(seasons.data?.items.length) && <Select className="h-9 w-full sm:w-56" aria-label="Season" value={seasonId} onChange={(e) => setChosen(e.target.value)}><option value="">All current students</option>{seasons.data!.items.map((s) => <option key={s.id} value={s.id}>{s.name}{s.closedAt ? ' (closed)' : ''}</option>)}</Select>}
        <Select className="h-9 w-full sm:w-56" aria-label="Batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}><option value="">All batches</option>{batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
      </div>
      {q.isLoading || seasons.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.error || !d ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : (
        <>
          {d.frozenAt && <p className="mb-4 rounded-lg border bg-muted/40 px-4 py-2 text-sm">Final figures, saved when the season closed on {formatDate(d.frozenAt)}.</p>}
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Students placed" value={d.uniquePlaced} hint={`${d.placementRate != null ? `${d.placementRate}% of ` : 'of '}${d.looking} looking for a job · ${d.joined} joined`} icon={<LuUsers />} />
            <StatCard label="Job offers" value={d.totalOffers} hint={`to ${d.offeredStudents} student${d.offeredStudents === 1 ? '' : 's'} · ${d.waitingForAnswer} waiting for an answer · ${d.offCampus} off-campus`} icon={<LuTrophy />} to={path('/offers')} />
            <StatCard label="Median CTC accepted" value={d.medianCtcLpa != null ? `${d.medianCtcLpa} LPA` : '—'} hint={d.averageCtcLpa != null ? `Average ${d.averageCtcLpa} · highest ${d.highestCtcLpa} LPA` : 'No accepted CTC recorded'} />
            <StatCard label="Internships" value={d.internshipStudents} hint={`students with an internship · ${d.internshipOffers} offer${d.internshipOffers === 1 ? '' : 's'}. Not counted as placed.`} />
          </div>
          {away.length > 0 && <p className="mb-5 text-sm text-muted-foreground">{d.students - d.looking} of {d.students} students are left out of the rate: {away.map(([k, n]) => `${n} ${(CAREER_PATH_LABEL[k as CareerPath] ?? k).toLowerCase()}`).join(', ')}.</p>}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
            <Card>
              <CardHeader><CardTitle>By department</CardTitle><CardDescription>Rate is placed students out of those looking for a job.</CardDescription></CardHeader>
              {!d.byDepartment.length ? <EmptyState title="No students in scope" /> : (
                <Table stack>
                  <THead><TR><TH>Department</TH><TH className="text-right">Students</TH><TH className="text-right">Looking</TH><TH className="text-right">Offered</TH><TH className="text-right">Placed</TH><TH className="text-right">Internships</TH><TH className="text-right">Rate</TH></TR></THead>
                  <TBody>{d.byDepartment.map((r) => <TR key={r.department}><TD className="font-medium">{r.department}</TD>{[r.students, r.looking, r.offered, r.placed, r.internships, r.rate != null ? `${r.rate}%` : '—'].map((v, i) => <TD key={i} className="text-right tabular">{v}</TD>)}</TR>)}</TBody>
                </Table>
              )}
            </Card>
            <Card>
              <CardHeader><CardTitle>Drives</CardTitle></CardHeader>
              <CardContent className="space-y-1.5 pt-0 text-sm">
                {(['PROPOSED', 'DRAFT', 'PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED'] as const).map((s) => (
                  <div key={s} className="flex justify-between"><DriveStatusBadge status={s} /><span className="tabular">{d.drives[s] ?? 0}</span></div>
                ))}
                <Button size="sm" variant="outline" className="mt-2 w-full" asChild><Link to={path('/drives')}>Open drives</Link></Button>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

// ───────────────────────── Offers ─────────────────────────

export function OffersPage() {
  return <RequirePerm perm={['placement.offer.manage', 'placement.application.read']}><OffersInner /></RequirePerm>;
}

export function OffersTable({ driveId, selected }: { driveId?: string; selected?: { membershipId: string; fullName: string }[] }) {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<OfferStatus | ''>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Offer | null>(null);
  const [change, setChange] = useState<{ offer: Offer; status: 'REVOKED' | 'JOINED' | 'EXTENDED' } | null>(null);
  const key = ['org', orgId, 'offers', { driveId, q, status, page }];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Paged<Offer>>(`/orgs/${orgId}/offers`, { driveId, q, status, page, pageSize: 25 }), placeholderData: keepPreviousData });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'offers'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'placement-stats'] }); if (driveId) { qc.invalidateQueries({ queryKey: ['org', orgId, 'drive', driveId] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'drive-apps', driveId] }); } };
  const setOfferStatus = useMutation({ mutationFn: ({ id, s }: { id: string; s: string }) => api.patch<{ restored: number }>(`/orgs/${orgId}/offers/${id}`, s === 'EXTENDED' ? { status: s, replyBy: null } : { status: s }), onSuccess: (r) => { setChange(null); toast.success(r.restored ? `Offer updated. The student is back in ${r.restored} drive${r.restored === 1 ? '' : 's'}.` : 'Offer updated'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const upload = async (offerId: string, file: File) => {
    try {
      await files.upload(`/orgs/${orgId}/offers/${offerId}/letter`, file, 'PUT');
      toast.success('Offer letter uploaded');
      refresh();
    } catch (e) { toast.error(errorMessage(e)); }
  };
  const manage = can('placement.offer.manage');
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search student" className="w-60" />
        <Select className="h-9 w-40" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value as OfferStatus | ''); setPage(1); }}>
          <option value="">All statuses</option>
          {(['EXTENDED', 'ACCEPTED', 'JOINED', 'DECLINED', 'REVOKED', 'EXPIRED'] as const).map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </Select>
        {manage && <Button className="ml-auto" size="sm" onClick={() => setCreating(true)}><LuPlus /> Record offer</Button>}
      </div>
      {list.isLoading ? <TableSkeleton rows={6} cols={6} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? <EmptyState icon={<LuTrophy />} title="No offers" description={driveId ? 'Offers can be recorded for students selected in the final round.' : undefined} /> : (
        <>
          <Table stack>
            <THead><TR><TH>Student</TH><TH>Offer</TH><TH>CTC</TH><TH>Status</TH><TH>Letter</TH><TH /></TR></THead>
            <TBody>
              {list.data.items.map((o) => (
                <TR key={o.id}>
                  <TD className="font-medium">{o.membership.user.fullName}<div className="text-xs text-muted-foreground">{[o.membership.studentId, o.membership.department?.code].filter(Boolean).join(' · ')}</div></TD>
                  <TD className="text-sm">{o.title} {o.kind === 'INTERNSHIP' && <Badge>Internship</Badge>}<div className="text-xs text-muted-foreground">{o.company.name}{o.drive ? ` · ${o.drive.title}` : ''}{o.isOffCampus ? ' · off-campus' : ''}</div>{bondLine(o) && <div className="text-xs text-muted-foreground">{bondLine(o)}</div>}</TD>
                  <TD className="text-sm tabular">{formatCtc(o.ctcLpa, null, o.stipendMonthly)}</TD>
                  <TD><OfferStatusBadge status={o.status} />{o.status === 'EXTENDED' && o.replyBy && <div className="mt-0.5 text-xs text-muted-foreground">answer by {formatDate(o.replyBy)}</div>}{o.closedReason === 'OTHER_OFFER_ACCEPTED' && <div className="mt-0.5 text-xs text-muted-foreground">took another offer</div>}</TD>
                  <TD className="text-sm">
                    {o.offerLetter && <Button size="sm" variant="ghost" onClick={() => files.download(`/orgs/${orgId}/files/${o.offerLetter!.id}/download`, o.offerLetter!.originalName).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> PDF</Button>}
                    {manage && !['REVOKED', 'DECLINED', 'EXPIRED'].includes(o.status) && (
                      <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-primary hover:underline">
                        <LuFileUp className="size-3.5" /> {o.offerLetter ? 'Replace' : 'Upload'}
                        <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(o.id, file); }} />
                      </label>
                    )}
                  </TD>
                  <TD className="space-x-1 text-right">
                    {manage && ['EXTENDED', 'ACCEPTED'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => setEditing(o)}>Edit</Button>}
                    {manage && o.status === 'ACCEPTED' && <Button size="sm" variant="outline" onClick={() => setChange({ offer: o, status: 'JOINED' })}>Mark joined</Button>}
                    {manage && ['EXTENDED', 'ACCEPTED'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => setChange({ offer: o, status: 'REVOKED' })}>Revoke</Button>}
                    {manage && ['REVOKED', 'DECLINED', 'EXPIRED'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => setChange({ offer: o, status: 'EXTENDED' })}>Reopen</Button>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />
        </>
      )}
      {editing && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setEditing(null)}
          title={`Edit the ${editing.company.name} offer`}
          description={`For ${editing.membership.user.fullName}. They are told if the bond details change.`}
          fields={EDIT_FIELDS}
          initial={{ ...editing, ...bondInitial(editing) }}
          onSubmit={async (p) => {
            const { bond, rest } = bondFromPayload(p);
            await api.patch(`/orgs/${orgId}/offers/${editing.id}`, { ...rest, ...bond });
            toast.success('Offer updated');
            refresh();
          }}
        />
      )}
      {manage && <RecordOfferDialog open={creating} onOpenChange={setCreating} driveId={driveId} selected={selected} onDone={refresh} />}
      <ConfirmDialog
        open={Boolean(change)}
        onOpenChange={(o) => !o && setChange(null)}
        title={change?.status === 'REVOKED' ? 'Revoke this offer?' : change?.status === 'EXTENDED' ? 'Reopen this offer?' : 'Mark as joined?'}
        description={change?.status === 'REVOKED' ? 'The student is told, and goes back into any drives they left when they accepted it. A revoked offer no longer counts in the figures.' : change?.status === 'EXTENDED' ? 'The student can accept or decline it again, with no reply date.' : `Confirms ${change?.offer.membership.user.fullName} has joined ${change?.offer.company.name}.`}
        confirmLabel={change?.status === 'REVOKED' ? 'Revoke offer' : change?.status === 'EXTENDED' ? 'Reopen offer' : 'Mark joined'}
        destructive={change?.status === 'REVOKED'}
        loading={setOfferStatus.isPending}
        onConfirm={() => change && setOfferStatus.mutate({ id: change.offer.id, s: change.status })}
      />
    </Card>
  );
}

const EDIT_FIELDS = [{ name: 'location', label: 'Location', type: 'text' as const }, { name: 'joiningDate', label: 'Joining date', type: 'date' as const }, ...bondFieldDefs()];

function RecordOfferDialog({ open, onOpenChange, driveId, selected, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; driveId?: string; selected?: { membershipId: string; fullName: string }[]; onDone: () => void }) {
  const { orgId, can } = useOrg();
  const [studentQ, setStudentQ] = useState('');
  const [companyQ, setCompanyQ] = useState('');
  const students = useQuery({
    queryKey: ['org', orgId, 'offer-student-picker', studentQ],
    queryFn: () => api.get<Paged<StudentRow>>(`/orgs/${orgId}/students`, { q: studentQ, pageSize: 20 }),
    enabled: open && !driveId && can('student.profile.read') && studentQ.length >= 2,
  });
  const companies = useQuery({ queryKey: ['org', orgId, 'companies', 'picker', companyQ], queryFn: () => api.get<Paged<CompanyListItem>>(`/orgs/${orgId}/companies`, { q: companyQ, pageSize: 30 }), enabled: open && !driveId });
  const studentOptions = driveId ? (selected ?? []).map((s) => ({ value: s.membershipId, label: s.fullName })) : (students.data?.items ?? []).map((s) => ({ value: s.membershipId, label: `${s.fullName}${s.studentId ? ` (${s.studentId})` : ''}` }));
  const fields = useMemo(() => [
    { name: 'membershipId', label: 'Student', type: 'select' as const, required: true, options: studentOptions, hint: driveId ? 'Students selected in the final round who have no offer yet.' : studentQ.length < 2 ? 'Type at least 2 letters in the search box above to find a student.' : undefined },
    ...(driveId ? [] : [{ name: 'companyId', label: 'Company', type: 'select' as const, required: true, options: (companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name })) }]),
    { name: 'title', label: 'Role', type: 'text' as const, required: true },
    { name: 'kind', label: 'Type', type: 'select' as const, options: [{ value: 'JOB', label: 'Job' }, { value: 'INTERNSHIP', label: 'Internship' }], hint: 'Blank: worked out from the drive or the pay.' },
    { name: 'replyBy', label: 'Answer by', type: 'datetime' as const, hint: 'Blank: your policy’s number of days.' },
    { name: 'ctcLpa', label: 'CTC (LPA)', type: 'number' as const, step: '0.01', min: 0 },
    { name: 'stipendMonthly', label: 'Monthly stipend (₹)', type: 'number' as const, min: 0 },
    { name: 'location', label: 'Location', type: 'text' as const },
    { name: 'joiningDate', label: 'Joining date', type: 'date' as const },
    ...bondFieldDefs(driveId ? 'same as the drive' : 'not stated'),
    { name: 'notes', label: 'Notes', type: 'textarea' as const },
  ], [studentOptions, companies.data, driveId, studentQ]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={driveId ? 'Record offer for this drive' : 'Record off-campus offer'}
      description={driveId ? 'The student is notified and can accept or decline in the app.' : 'For offers obtained outside a campus drive. They count in totals and are flagged as off-campus.'}
      notice={!driveId ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <SearchInput value={studentQ} onChange={setStudentQ} placeholder="Find student by name or ID" />
          <SearchInput value={companyQ} onChange={setCompanyQ} placeholder="Find company" />
        </div>
      ) : undefined}
      fields={fields}
      submitLabel="Record offer"
      onSubmit={async (p) => {
        const { bond, rest: fields } = bondFromPayload(p);
        const { kind, replyBy, ...rest } = fields;
        await api.post(`/orgs/${orgId}/offers`, { ...rest, ...bond, ...(kind ? { kind } : {}), ...(replyBy ? { replyBy } : {}), driveId: driveId ?? null, isOffCampus: !driveId, joiningDate: p.joiningDate ?? null });
        toast.success('Offer recorded');
        onDone();
      }}
    />
  );
}

function OffersInner() {
  const { can } = useOrg();
  const manage = can('placement.offer.manage');
  const [params, setParams] = useSearchParams();
  const view = manage && params.get('view') === 'reported' ? 'reported' : 'all';
  const waiting = useReportsWaiting(manage);
  return (
    <>
      <PageHeader title="Offers" description="Every offer recorded for your students. Revoked, declined and expired offers are kept for the record but don't count as placements." />
      {manage && (
        <Tabs value={view} onValueChange={(v) => setParams(v === 'all' ? {} : { view: v }, { replace: true })} className="mb-4">
          <TabsList><TabsTrigger value="all">All offers</TabsTrigger><TabsTrigger value="reported">Reported by students{waiting > 0 && <Badge tone="warning">{waiting}</Badge>}</TabsTrigger></TabsList>
        </Tabs>
      )}
      {view === 'reported' ? <ReportedOffers /> : <OffersTable />}
    </>
  );
}

