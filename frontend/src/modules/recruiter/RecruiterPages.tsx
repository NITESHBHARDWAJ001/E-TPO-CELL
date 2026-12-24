/**
 * Recruiter portal. Recruiters are not organization members: everything here goes through
 * /api/recruiter/:rid, which only returns their company's drives and the candidates the placement
 * office released, limited to the fields each drive shares.
 */
import { ExtraColleges } from '@/modules/company-drive/network';
import { CompanyUpdatesCard } from '../company-drive/CompanyPages';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuBriefcase, LuDownload, LuExternalLink, LuLoaderCircle, LuMail, LuPencil, LuPhone, LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { BondInputs, bondProblem, emptyBond, toBond } from '@/modules/placements/Bond';
import { api, ApiError, errorMessage, files } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { EligibilityRule, EmploymentType, Outcome, RecruiterCandidate, RecruiterDrive, RecruiterOffer, RecruiterOverview, RuleType, StageKind } from '@/types/placements';
import { AuthShell, FormError } from '../auth/AuthPages';
import { FormDialog } from '../students/form';
import { AppStatusBadge, DriveStatusBadge, EMPLOYMENT_LABEL, EMPLOYMENT_TYPES, formatCtc, OfferStatusBadge, OutcomeBadge, RELEASABLE, RuleBuilder, RuleList, ruleProblem, STAGE_KINDS, STAGE_KIND_LABEL } from '../placements/common';
import { FeedbackForm } from '../placements/DriveDetailPage';

const RECRUITER_RULES: RuleType[] = ['MIN_CGPA', 'MAX_ACTIVE_BACKLOGS', 'MAX_TOTAL_BACKLOGS', 'GRADUATION_YEARS', 'MIN_TENTH_PERCENT', 'MIN_TWELFTH_PERCENT', 'MAX_GAP_YEARS', 'REQUIRED_SKILLS'];
const base = (rid: string) => `/app/recruiter/${rid}`;

// ───────── Invitation ─────────

interface RecruiterInvitePreview { organization: string; company: string; emailHint: string; expiresAt: string }

export function RecruiterInvitePage() {
  const { token = '' } = useParams();
  const { status, user, reload, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [preview, setPreview] = useState<RecruiterInvitePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<RecruiterInvitePreview>(`/recruiter-invitations/${token}`).then(setPreview).catch((e) => setLoadError(errorMessage(e))); }, [token]);
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ recruiterId: string }>(`/recruiter-invitations/${token}/accept`);
      await reload();
      navigate(base(r.recruiterId), { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const next = encodeURIComponent(location.pathname);
  if (status === 'loading') return <div className="flex min-h-dvh items-center justify-center"><LuLoaderCircle className="size-6 animate-spin text-muted-foreground" /></div>;
  return (
    <AuthShell title="Recruiter portal invitation" subtitle={preview ? `${preview.organization} invites you to recruit on behalf of ${preview.company}.` : undefined}>
      {loadError ? <FormError message={loadError} /> : !preview ? <LuLoaderCircle className="size-6 animate-spin text-muted-foreground" /> : (
        <div className="space-y-5">
          <dl className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Institution</dt><dd className="text-right font-medium">{preview.organization}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Company</dt><dd className="text-right font-medium">{preview.company}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Invited email</dt><dd className="font-medium">{preview.emailHint}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Expires</dt><dd className="font-medium">{formatDate(preview.expiresAt)}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">You’ll see your company’s drives and the candidates the placement office shares with you. You can propose drives and record round results and interview feedback.</p>
          <FormError message={error} />
          {status === 'authenticated' ? (
            <>
              <p className="text-sm text-muted-foreground">Signed in as <span className="font-medium text-foreground">{user?.email}</span>. The invitation must match this address.</p>
              <Button className="w-full" onClick={accept} loading={busy}>Accept invitation</Button>
              <button className="w-full cursor-pointer text-center text-[13px] text-muted-foreground hover:text-foreground" onClick={() => logout()}>Use a different account</button>
            </>
          ) : (
            <div className="grid gap-2">
              <Button asChild><Link to={`/register?next=${next}`}>Create an account to accept</Link></Button>
              <Button variant="outline" asChild><Link to={`/login?next=${next}`}>I already have an account</Link></Button>
            </div>
          )}
        </div>
      )}
    </AuthShell>
  );
}

// ───────── Portal home ─────────

export function RecruiterHomePage() {
  const { user } = useAuth();
  const accounts = user?.recruiterAccounts ?? [];
  if (accounts.length === 1) return <Navigate to={base(accounts[0]!.id)} replace />;
  return (
    <>
      <PageHeader title="Recruiter portal" />
      {!accounts.length ? <Card><EmptyState icon={<LuBriefcase />} title="No recruiter access" description="Ask the placement office to send you an invitation." /></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {accounts.map((a) => <Link key={a.id} to={base(a.id)}><Card className="p-5 hover:border-primary/40"><div className="font-semibold">{a.company.name}</div><div className="text-sm text-muted-foreground">{a.organization.name}</div></Card></Link>)}
        </div>
      )}
    </>
  );
}

function useOverview(rid: string) {
  return useQuery({ queryKey: ['recruiter', rid], queryFn: () => api.get<RecruiterOverview>(`/recruiter/${rid}`), retry: false });
}

export function RecruiterOverviewPage() {
  const { rid = '' } = useParams();
  const qc = useQueryClient();
  const q = useOverview(rid);
  const [editing, setEditing] = useState(false);
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const o = q.data;
  return (
    <>
      <PageHeader eyebrow={`Recruiting at ${o.organization.name}`} title={o.company.name} actions={<><Button variant="outline" asChild><Link to={`${base(rid)}/offers`}>Offers</Link></Button><Button asChild><Link to={`${base(rid)}/drives/new`}><LuPlus /> Propose a drive</Link></Button></>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Drives" value={o.drives.length} />
        <StatCard label="Live offers" value={o.history.offers} hint="On-campus, all drives" />
        <StatCard label="Students hired" value={o.history.studentsHired} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader><CardTitle>Drives</CardTitle><CardDescription>Published drives, and drafts you proposed. Candidates appear once the placement office shares them.</CardDescription></CardHeader>
          {!o.drives.length ? <EmptyState title="No drives yet" description="Propose one and the placement office will review it." /> : (
            <Table>
              <THead><TR><TH>Drive</TH><TH>Status</TH><TH>Package</TH><TH className="text-right">Shared candidates</TH></TR></THead>
              <TBody>
                {o.drives.map((d) => (
                  <TR key={d.id}>
                    <TD>{d.status === 'CANCELLED' ? <span className="font-medium">{d.title}</span> : <Link className="font-medium hover:underline" to={`${base(rid)}/drives/${d.id}`}>{d.title}</Link>}<div className="text-xs text-muted-foreground">{EMPLOYMENT_LABEL[d.employmentType]}{d.applicationDeadline ? ` · apply by ${formatDate(d.applicationDeadline)}` : ''}</div></TD>
                    <TD><DriveStatusBadge status={d.status} /></TD>
                    <TD className="text-sm">{formatCtc(d.ctcMinLpa, d.ctcMaxLpa)}</TD>
                    <TD className="text-right tabular">{d.releasedCandidates}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0"><CardTitle>Company profile</CardTitle><Button size="sm" variant="outline" onClick={() => setEditing(true)}><LuPencil /> Edit</Button></CardHeader>
          <CardContent className="space-y-3 pt-0">
            {o.company.description && <p className="whitespace-pre-line text-sm">{o.company.description}</p>}
            <KeyValue items={[
              { label: 'Industry', value: o.company.industry ?? '—' },
              { label: 'Employees', value: o.company.sizeBand ?? '—' },
              { label: 'Headquarters', value: o.company.headquarters ?? '—' },
              { label: 'Careers page', value: o.company.careersUrl ? <a className="inline-flex items-center gap-1 text-primary hover:underline" href={o.company.careersUrl} target="_blank" rel="noreferrer noopener">Open <LuExternalLink className="size-3" /></a> : '—' },
            ]} />
          </CardContent>
        </Card>
      </div>
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit company profile"
        description="Shown to students on drive pages. The placement office can see what you changed."
        fields={[
          { name: 'industry', label: 'Industry', type: 'text' },
          { name: 'sizeBand', label: 'Employees', type: 'select', options: ['1-50', '51-200', '201-1000', '1001-5000', '5000+'].map((s) => ({ value: s, label: s })) },
          { name: 'headquarters', label: 'Headquarters', type: 'text' },
          { name: 'careersUrl', label: 'Careers page', type: 'url' },
          { name: 'description', label: 'About the company', type: 'textarea' },
        ]}
        initial={o.company}
        onSubmit={async (p) => { await api.patch(`/recruiter/${rid}/company`, p); toast.success('Profile updated'); qc.invalidateQueries({ queryKey: ['recruiter', rid] }); }}
      />
    </>
  );
}

// ───────── Propose a drive ─────────

export function RecruiterProposeDrivePage() {
  const { rid = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const ov = useOverview(rid);
  const [f, setF] = useState({ title: '', description: '', employmentType: 'FULL_TIME' as EmploymentType, locations: '', ctcMinLpa: '', ctcMaxLpa: '', stipendMonthly: '', compensationNote: '', requiredSkills: '', openings: '', applicationDeadline: '', driveDate: '' });
  const [bond, setBond] = useState(emptyBond);
  const [rules, setRules] = useState<EligibilityRule[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [stages, setStages] = useState<{ name: string; kind: StageKind }[]>([{ name: 'Online assessment', kind: 'ASSESSMENT' }, { name: 'Technical interview', kind: 'TECHNICAL_INTERVIEW' }, { name: 'HR interview', kind: 'HR_INTERVIEW' }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const n = (s: string) => (s.trim() ? Number(s) : null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (f.title.trim().length < 2) errs.title = 'Required';
    if (f.description.trim().length < 20) errs.description = 'At least 20 characters';
    if (!stages.length || stages.some((s) => s.name.trim().length < 2)) errs.stages = 'Every round needs a name';
    const bondError = bondProblem(bond);
    if (bondError) errs.bond = bondError;
    if (rules.some((r) => ruleProblem(r))) errs.rules = 'Complete or remove the highlighted criteria';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const drive = {
        title: f.title.trim(), description: f.description.trim(), employmentType: f.employmentType, locations: f.locations.split(',').map((x) => x.trim()).filter(Boolean),
        ctcMinLpa: n(f.ctcMinLpa), ctcMaxLpa: n(f.ctcMaxLpa), stipendMonthly: n(f.stipendMonthly), compensationNote: f.compensationNote.trim() || null, ...toBond(bond),
        requiredSkills: f.requiredSkills.split(',').map((x) => x.trim()).filter(Boolean), openings: n(f.openings),
        applicationDeadline: f.applicationDeadline ? new Date(f.applicationDeadline).toISOString() : null, driveDate: f.driveDate ? new Date(f.driveDate).toISOString() : null,
        eligibilityRules: rules, stages: stages.map((s) => ({ name: s.name.trim(), kind: s.kind })),
      };
      if (extra.length) {
        await api.post('/company-network/drives', { recruiterIds: [rid, ...extra], drive });
        toast.success(`Drive proposed to ${extra.length + 1} colleges.`);
        qc.invalidateQueries({ queryKey: ['recruiter'] });
        navigate('/app/company-network');
        return;
      }
      const r = await api.post<{ id: string }>(`/recruiter/${rid}/drives`, drive);
      toast.success('Drive proposed. The placement office will review it.');
      qc.invalidateQueries({ queryKey: ['recruiter', rid] });
      navigate(`${base(rid)}/drives/${r.id}`);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <PageHeader eyebrow={<Link to={base(rid)} className="hover:underline">{ov.data?.company.name ?? 'Recruiter portal'}</Link>} title="Propose a drive" description="The placement office reviews proposals, may add college-specific criteria, and publishes them to students." actions={<><Button type="button" variant="outline" asChild><Link to={base(rid)}>Cancel</Link></Button><Button type="submit" loading={busy}>Send proposal</Button></>} />
      <div className="space-y-5">
        <Card>
          <CardHeader><CardTitle>Role</CardTitle></CardHeader>
          <CardContent className="grid gap-4 pt-0 sm:grid-cols-2">
            <Field label="Title" required htmlFor="r-title" error={errors.title}><Input id="r-title" value={f.title} onChange={(e) => set('title', e.target.value)} /></Field>
            <Field label="Type" htmlFor="r-type"><Select id="r-type" value={f.employmentType} onChange={(e) => set('employmentType', e.target.value)}>{EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABEL[t]}</option>)}</Select></Field>
            <Field label="Description" required htmlFor="r-desc" error={errors.description} className="sm:col-span-2"><Textarea id="r-desc" rows={6} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
            <Field label="Locations" htmlFor="r-loc" hint="Comma separated"><Input id="r-loc" value={f.locations} onChange={(e) => set('locations', e.target.value)} /></Field>
            <Field label="Openings" htmlFor="r-open"><Input id="r-open" type="number" min={1} value={f.openings} onChange={(e) => set('openings', e.target.value)} /></Field>
            <Field label="CTC from (LPA)" htmlFor="r-min" error={errors.ctcMinLpa}><Input id="r-min" type="number" step="0.1" min={0} value={f.ctcMinLpa} onChange={(e) => set('ctcMinLpa', e.target.value)} /></Field>
            <Field label="CTC up to (LPA)" htmlFor="r-max" error={errors.ctcMaxLpa}><Input id="r-max" type="number" step="0.1" min={0} value={f.ctcMaxLpa} onChange={(e) => set('ctcMaxLpa', e.target.value)} /></Field>
            <Field label="Monthly stipend (₹)" htmlFor="r-stip"><Input id="r-stip" type="number" min={0} value={f.stipendMonthly} onChange={(e) => set('stipendMonthly', e.target.value)} /></Field>
            <Field label="Compensation note" htmlFor="r-cn"><Input id="r-cn" value={f.compensationNote} onChange={(e) => set('compensationNote', e.target.value)} /></Field>
            <BondInputs id="r" value={bond} onChange={setBond} error={errors.bond} />
            <Field label="Skills" htmlFor="r-sk" hint="Comma separated" className="sm:col-span-2"><Input id="r-sk" value={f.requiredSkills} onChange={(e) => set('requiredSkills', e.target.value)} /></Field>
            <Field label="Preferred application deadline" htmlFor="r-dl"><Input id="r-dl" type="datetime-local" value={f.applicationDeadline} onChange={(e) => set('applicationDeadline', e.target.value)} /></Field>
            <Field label="Preferred drive date" htmlFor="r-dd"><Input id="r-dd" type="datetime-local" value={f.driveDate} onChange={(e) => set('driveDate', e.target.value)} /></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Academic requirements</CardTitle><CardDescription>Department and batch restrictions are set by the placement office.</CardDescription></CardHeader>
          <CardContent className="pt-0"><RuleBuilder rules={rules} onChange={setRules} allowed={RECRUITER_RULES} />{errors.rules && <p className="mt-2 text-xs text-destructive">{errors.rules}</p>}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Selection rounds</CardTitle></CardHeader>
          <CardContent className="space-y-2 pt-0">
            {stages.map((s, i) => (
              <div key={i} className="flex gap-2">
                <Input aria-label="Round name" value={s.name} onChange={(e) => setStages((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                <Select aria-label="Round type" className="w-56" value={s.kind} onChange={(e) => setStages((x) => x.map((y, j) => (j === i ? { ...y, kind: e.target.value as StageKind } : y)))}>{STAGE_KINDS.map((k) => <option key={k} value={k}>{STAGE_KIND_LABEL[k]}</option>)}</Select>
                <Button type="button" size="icon" variant="ghost" aria-label="Remove round" onClick={() => setStages((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button>
              </div>
            ))}
            {errors.stages && <p className="text-xs text-destructive">{errors.stages}</p>}
            <Button type="button" size="sm" variant="outline" disabled={stages.length >= 12} onClick={() => setStages((x) => [...x, { name: '', kind: 'OTHER' }])}><LuPlus /> Add round</Button>
          </CardContent>
        </Card>
        <ExtraColleges rid={rid} chosen={extra} onChange={setExtra} />
      </div>
    </form>
  );
}

// ───────── Drive & candidates ─────────

const OUTCOME_LABEL: Record<Outcome, string> = { PENDING: 'Pending', PASSED: 'Passed', FAILED: 'Not selected', ABSENT: 'Absent', ON_HOLD: 'On hold' };

export function RecruiterDrivePage() {
  const { rid = '', driveId = '' } = useParams();
  const qc = useQueryClient();
  const key = ['recruiter', rid, 'drive', driveId];
  const [stageId, setStageId] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const PAGE = 50;
  const q = useQuery({ queryKey: [...key, stageId, page, term], queryFn: () => api.get<RecruiterDrive>(`/recruiter/${rid}/drives/${driveId}`, { page, pageSize: PAGE, stageId: stageId || undefined, q: term || undefined }), placeholderData: (prev) => prev });
  const [draft, setDraft] = useState<Record<string, Outcome>>({});
  const [feedbackFor, setFeedbackFor] = useState<{ candidate: RecruiterCandidate; interviewId: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api.post(`/recruiter/${rid}/drives/${driveId}/stages/${stageId}/results`, { results: Object.entries(draft).map(([applicationId, outcome]) => ({ applicationId, outcome })) }),
    onSuccess: () => { toast.success('Outcomes recorded. The placement office publishes them to students.'); setDraft({}); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const feedback = useMutation({
    mutationFn: (v: { rating: number; recommendation: string; comments: string | null }) => api.put(`/recruiter/${rid}/drives/${driveId}/interviews/${feedbackFor!.interviewId}/feedback`, v),
    onSuccess: () => { toast.success('Feedback saved'); setFeedbackFor(null); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useEffect(() => setDraft({}), [stageId, page]);
  useEffect(() => setPage(1), [stageId, term]);
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const d = q.data;
  const live = ['PUBLISHED', 'CLOSED'].includes(d.status);
  const stage = d.stages.find((s) => s.id === stageId);
  const candidates = d.candidates;
  const pages = Math.max(1, Math.ceil(d.total / PAGE));
  const shared = RELEASABLE.filter((r) => d.releasedFields.includes(r.value)).map((r) => r.label);
  return (
    <>
      <PageHeader eyebrow={<Link to={base(rid)} className="hover:underline">Recruiter portal</Link>} title={d.title} description={<span className="inline-flex items-center gap-2">{EMPLOYMENT_LABEL[d.employmentType]} · {formatCtc(d.ctcMinLpa, d.ctcMaxLpa)} · <DriveStatusBadge status={d.status} /></span>} />
      {['PROPOSED', 'DRAFT'].includes(d.status) && <div className="mb-5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">Waiting for the placement office to review and publish this drive.</div>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <Select className="h-9 w-64" aria-label="Round" value={stageId} onChange={(e) => setStageId(e.target.value)}>
              <option value="">All shared candidates ({d.totalShared})</option>
              {d.stages.map((s, i) => <option key={s.id} value={s.id}>Round {i + 1}: {s.name}{s.resultsPublishedAt ? ' · published' : ''}</option>)}
            </Select>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(search.trim()); }}><Input aria-label="Search by name" className="h-9 w-48" placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} /><Button type="submit" size="sm" variant="outline">Search</Button></form>
            {stage && live && Object.keys(draft).length > 0 && <Button size="sm" className="ml-auto" loading={save.isPending} onClick={() => save.mutate()}>Save {Object.keys(draft).length} outcome{Object.keys(draft).length === 1 ? '' : 's'}</Button>}
          </div>
          {!candidates.length ? <EmptyState title={d.totalShared ? 'No shared candidates match' : 'No candidates shared yet'} description="The placement office decides which applicants to share with you." /> : (
            <div className="divide-y">
              {candidates.map((c) => {
                const res = stage ? c.results.find((r) => r.stageId === stage.id) : undefined;
                return (
                  <div key={c.id} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold">{c.fullName}</div>
                        <div className="text-xs text-muted-foreground">{[c.department, c.graduationYear && `Class of ${c.graduationYear}`].filter(Boolean).join(' · ')}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <AppStatusBadge status={c.status} />
                        {c.resumeAvailable && <Button size="sm" variant="outline" onClick={() => files.download(`/recruiter/${rid}/drives/${driveId}/applications/${c.id}/resume`, `${c.fullName}.pdf`).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Résumé</Button>}
                      </div>
                    </div>
                    {c.contact && <div className="flex flex-wrap gap-4 text-sm"><span className="inline-flex items-center gap-1"><LuMail className="size-3.5 text-muted-foreground" />{c.contact.email}</span>{c.contact.phone && <span className="inline-flex items-center gap-1"><LuPhone className="size-3.5 text-muted-foreground" />{c.contact.phone}</span>}</div>}
                    {c.academics && <div className="text-sm">CGPA {c.academics.cgpa ?? '—'} / {c.academics.cgpaScale} · 10th {c.academics.tenthPercent ?? '—'}% · 12th {c.academics.twelfthPercent ?? c.academics.diplomaPercent ?? '—'}% · {c.academics.activeBacklogs} active backlog{c.academics.activeBacklogs === 1 ? '' : 's'}</div>}
                    {c.skills && c.skills.length > 0 && <div className="flex flex-wrap gap-1">{c.skills.map((s) => <Badge key={s.name}>{s.name}</Badge>)}</div>}
                    {c.projects && c.projects.length > 0 && <div className="text-sm"><span className="text-xs text-muted-foreground">Projects: </span>{c.projects.map((p) => p.title).join(', ')}</div>}
                    {c.experiences && c.experiences.length > 0 && <div className="text-sm"><span className="text-xs text-muted-foreground">Experience: </span>{c.experiences.map((x) => `${x.role} at ${x.organization}`).join('; ')}</div>}
                    {c.certifications && c.certifications.length > 0 && <div className="text-sm"><span className="text-xs text-muted-foreground">Certifications: </span>{c.certifications.map((x) => x.name).join(', ')}</div>}
                    {c.interviews.length > 0 && (
                      <div className="space-y-1">
                        {c.interviews.map((i) => {
                          const mine = i.feedback.find((f) => f.mine);
                          return (
                            <div key={i.id} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-xs">
                              Interview {formatDateTime(i.scheduledAt)} · {d.stages.find((s) => s.id === i.stageId)?.name} · {humanize(i.status)}
                              {mine && <span>· your rating {mine.rating}/5</span>}
                              {i.status !== 'CANCELLED' && <Button size="sm" variant="ghost" className="ml-auto h-6" onClick={() => setFeedbackFor({ candidate: c, interviewId: i.id })}>{mine ? 'Edit feedback' : 'Add feedback'}</Button>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {stage && (
                      <div className="flex items-center gap-2 text-sm">
                        <span className="text-muted-foreground">{stage.name}:</span>
                        {live && !stage.resultsPublishedAt ? (
                          <Select className="h-8 w-40" aria-label={`Outcome for ${c.fullName}`} value={draft[c.id] ?? res?.outcome ?? 'PENDING'} onChange={(e) => setDraft((x) => ({ ...x, [c.id]: e.target.value as Outcome }))}>
                            {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
                          </Select>
                        ) : res ? <OutcomeBadge outcome={res.outcome} /> : <span className="text-muted-foreground">—</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {d.total > PAGE && (
            <div className="flex items-center justify-between border-t p-3 text-sm">
              <span>Showing {(page - 1) * PAGE + 1} to {Math.min(page * PAGE, d.total)} of {d.total}</span>
              <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></div>
            </div>
          )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Shared with you</CardTitle></CardHeader>
            <CardContent className="pt-0 text-sm">
              <p className="text-xs text-muted-foreground">Name, department and graduation year{shared.length ? ', plus:' : ' only.'}</p>
              {shared.length > 0 && <ul className="mt-1 list-inside list-disc">{shared.map((s) => <li key={s}>{s}</li>)}</ul>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Requirements</CardTitle></CardHeader>
            <CardContent className="pt-0"><RuleList rules={d.eligibilityRules} empty="No academic requirements" /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Description</CardTitle></CardHeader>
            <CardContent className="pt-0"><p className="whitespace-pre-line text-sm">{d.description}</p></CardContent>
          </Card>
        </div>
      </div>
      <CompanyUpdatesCard rid={rid} driveId={driveId} running={live} />
      <Dialog open={Boolean(feedbackFor)} onOpenChange={(o) => !o && setFeedbackFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Feedback: {feedbackFor?.candidate.fullName}</DialogTitle><DialogDescription>Visible to the placement office. Saving again replaces your earlier feedback.</DialogDescription></DialogHeader>
          <DialogBody>
            {feedbackFor && (() => {
              const mine = feedbackFor.candidate.interviews.find((i) => i.id === feedbackFor.interviewId)?.feedback.find((f) => f.mine);
              return <FeedbackForm key={feedbackFor.interviewId} initial={mine ? { rating: mine.rating, recommendation: mine.recommendation, comments: mine.comments } : undefined} busy={feedback.isPending} onSubmit={(v) => feedback.mutate(v)} />;
            })()}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RecruiterOffersPage() {
  const { rid = '' } = useParams();
  const q = useQuery({ queryKey: ['recruiter', rid, 'offers'], queryFn: () => api.get<{ items: RecruiterOffer[] }>(`/recruiter/${rid}/offers`).then((r) => r.items) });
  return (
    <>
      <PageHeader eyebrow={<Link to={base(rid)} className="hover:underline">Recruiter portal</Link>} title="Offers" description="Offers the placement office recorded for candidates it shared with you." />
      <Card>
        {q.isLoading ? <TableSkeleton rows={5} cols={5} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.length ? <EmptyState title="No offers yet" /> : (
          <Table>
            <THead><TR><TH>Candidate</TH><TH>Role</TH><TH>CTC</TH><TH>Status</TH><TH>Recorded</TH></TR></THead>
            <TBody>
              {q.data.map((o) => (
                <TR key={o.id}>
                  <TD className="font-medium">{o.candidate}<div className="text-xs text-muted-foreground">{o.department ?? ''}</div></TD>
                  <TD className="text-sm">{o.title}<div className="text-xs text-muted-foreground">{o.drive?.title ?? ''}</div></TD>
                  <TD className="text-sm">{formatCtc(o.ctcLpa, null, o.stipendMonthly)}</TD>
                  <TD><OfferStatusBadge status={o.status} /></TD>
                  <TD className="text-sm">{formatDate(o.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
