import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  LuBuilding2, LuCheck, LuSparkles, LuClock, LuExternalLink, LuKanban, LuList, LuMail, LuPencil, LuPhone, LuPlus, LuSettings2, LuStar, LuTrash2, LuUserPlus, LuX,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime, humanize, timeAgo } from '@/lib/utils';
import type { Member, Paged } from '@/types/api';
import type { Activity, Board, CompanyDetail, CompanyListItem, CrmStage, DuplicateCandidate, FollowUp } from '@/types/placements';
import { RequirePerm } from '../organization/shared';
import { FormDialog, type FieldDef } from '../students/form';
import { ComposeEmailDialog, GmailStatusBar, OutreachHistory } from './OutreachDialog';
import { DriveStatusBadge, formatCtc } from '../placements/common';

const SIZE_BANDS = ['1-50', '51-200', '201-1000', '1001-5000', '5000+'];
const outcomeTone = { OPEN: 'neutral', WON: 'success', LOST: 'danger' } as const;

function useStages() {
  const { orgId } = useOrg();
  return useQuery({ queryKey: ['org', orgId, 'crm', 'stages'], queryFn: () => api.get<{ items: CrmStage[] }>(`/orgs/${orgId}/crm/stages`).then((r) => r.items) });
}

/** Active staff, for owner / assignee pickers. Only loaded for users who may list members. */
function useStaff() {
  const { orgId, can } = useOrg();
  return useQuery({
    queryKey: ['org', orgId, 'staff-picker'],
    queryFn: () => api.get<Paged<Member>>(`/orgs/${orgId}/members`, { userType: 'ORGANIZATION_STAFF', status: 'ACTIVE', pageSize: 100 }).then((r) => r.items),
    enabled: can('membership.read'),
    staleTime: 60_000,
  });
}

function companyFields(stages: CrmStage[], staff: Member[], canAssignOthers: boolean, myMembershipId: string): FieldDef[] {
  const owners = canAssignOthers
    ? staff.map((m) => ({ value: m.id, label: m.user.fullName }))
    : [{ value: myMembershipId, label: 'Me' }];
  return [
    { name: 'name', label: 'Company name', type: 'text', required: true },
    { name: 'website', label: 'Website', type: 'url', placeholder: 'https://…' },
    { name: 'careersUrl', label: 'Careers page', type: 'url' },
    { name: 'linkedinUrl', label: 'LinkedIn page', type: 'url' },
    { name: 'industry', label: 'Industry', type: 'text' },
    { name: 'sizeBand', label: 'Employees', type: 'select', options: SIZE_BANDS.map((s) => ({ value: s, label: s })) },
    { name: 'headquarters', label: 'Headquarters', type: 'text' },
    { name: 'stageId', label: 'Pipeline stage', type: 'select', options: stages.map((s) => ({ value: s.id, label: s.name })) },
    { name: 'ownerMembershipId', label: 'Relationship owner', type: 'select', options: owners },
    { name: 'tags', label: 'Tags', type: 'tags', full: true },
    { name: 'recruitmentChannels', label: 'How they recruit', type: 'tags', full: true, placeholder: 'e.g. Campus drive, Hackathon, Referral' },
    { name: 'description', label: 'About the company', type: 'textarea' },
    { name: 'notes', label: 'Internal notes', type: 'textarea' },
  ];
}

// ───────────────────────── Companies list / board ─────────────────────────

export function CompaniesPage() {
  return <RequirePerm perm="company.read"><CompaniesInner /></RequirePerm>;
}

function CompaniesInner() {
  const { orgId, path, can, me } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'board' ? 'board' : 'list';
  const gmailResult = params.get('gmail');
  useEffect(() => {
    if (!gmailResult) return;
    const msg: Record<string, string> = {
      connected: 'Gmail connected. You can now email company contacts.',
      cancelled: 'Gmail connection was cancelled.',
      expired: 'That connection link expired. Start again.',
      no_refresh_token: 'Google did not grant offline access. Remove this app at myaccount.google.com/permissions and connect again.',
      scope_denied: 'Sending permission was not granted, so Gmail was not connected.',
    };
    (gmailResult === 'connected' ? toast.success : toast.error)(msg[gmailResult] ?? 'Gmail could not be connected.');
    qc.invalidateQueries({ queryKey: ['org', orgId, 'gmail'] });
    const next = new URLSearchParams(params); next.delete('gmail'); setParams(next, { replace: true });
  }, [gmailResult]); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('');
  const [stageId, setStageId] = useState('');
  const [owner, setOwner] = useState('');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [stagesOpen, setStagesOpen] = useState(false);
  const stages = useStages();
  const staff = useStaff();
  const list = useQuery({
    queryKey: ['org', orgId, 'companies', { q, stageId, owner, sort, page }],
    queryFn: () => api.get<Paged<CompanyListItem>>(`/orgs/${orgId}/companies`, { q, stageId, owner, sort, page, pageSize: 25 }),
    placeholderData: keepPreviousData,
    enabled: view === 'list',
  });

  return (
    <>
      <PageHeader
        title="Companies"
        description="Your employer database and relationship pipeline."
        actions={
          <>
            <div className="flex rounded-md border p-0.5">
              <Button size="sm" variant={view === 'list' ? 'secondary' : 'ghost'} onClick={() => setParams({})}><LuList /> List</Button>
              <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => setParams({ view: 'board' })}><LuKanban /> Pipeline</Button>
            </div>
            <Can perm="company.discovery.run"><Button variant="outline" asChild><Link to="discover"><LuSparkles /> Discover</Link></Button></Can>
            <Can perm="crm.pipeline.manage"><Button variant="outline" onClick={() => setStagesOpen(true)}><LuSettings2 /> Stages</Button></Can>
            <Can perm="company.create"><Button onClick={() => setCreating(true)}><LuPlus /> Add company</Button></Can>
          </>
        }
      />
      {view === 'board' ? (
        <PipelineBoard />
      ) : (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, domain, industry or tag" className="w-72" />
            <Select className="h-9 w-48" aria-label="Stage" value={stageId} onChange={(e) => { setStageId(e.target.value); setPage(1); }}>
              <option value="">All stages</option>
              {stages.data?.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.companies})</option>)}
            </Select>
            <Select className="h-9 w-40" aria-label="Owner" value={owner} onChange={(e) => { setOwner(e.target.value); setPage(1); }}>
              <option value="">Any owner</option>
              <option value="me">Owned by me</option>
              <option value="none">Unassigned</option>
            </Select>
            <Select className="h-9 w-44" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="name">Sort by name</option>
              <option value="updated">Recently updated</option>
              <option value="followUp">Next follow-up</option>
            </Select>
          </div>
          {list.isLoading ? <TableSkeleton rows={8} cols={6} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data?.items.length ? (
            <EmptyState icon={<LuBuilding2 />} title={q || stageId || owner ? 'No companies match' : 'No companies yet'} description={q || stageId || owner ? 'Try different filters.' : 'Add the employers you work with to track contacts, conversations and drives.'} action={!q && !stageId && !owner && can('company.create') ? <Button onClick={() => setCreating(true)}><LuPlus /> Add company</Button> : undefined} />
          ) : (
            <>
              <Table>
                <THead><TR><TH>Company</TH><TH>Stage</TH><TH>Owner</TH><TH className="text-right">Contacts</TH><TH className="text-right">Drives</TH><TH className="text-right">Live offers</TH><TH>Next follow-up</TH></TR></THead>
                <TBody>
                  {list.data.items.map((c) => (
                    <TR key={c.id} className="cursor-pointer" onClick={() => navigate(path(`/companies/${c.id}`))}>
                      <TD>
                        <Link to={path(`/companies/${c.id}`)} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link>
                        <div className="text-xs text-muted-foreground">{[c.industry, c.domain].filter(Boolean).join(' · ') || '—'}</div>
                      </TD>
                      <TD>{c.stage ? <Badge tone={outcomeTone[c.stage.outcome]}>{c.stage.name}</Badge> : '—'}</TD>
                      <TD className="text-sm">{c.owner?.user.fullName ?? <span className="text-muted-foreground">Unassigned</span>}</TD>
                      <TD className="text-right tabular">{c._count.contacts}</TD>
                      <TD className="text-right tabular">{c._count.drives}</TD>
                      <TD className="text-right tabular">{c.offers}</TD>
                      <TD className={cn('text-sm', c.nextFollowUpAt && new Date(c.nextFollowUpAt) < new Date() && 'text-destructive')}>{c.nextFollowUpAt ? formatDate(c.nextFollowUpAt) : '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />
            </>
          )}
        </Card>
      )}
      <CreateCompanyDialog
        open={creating}
        onOpenChange={setCreating}
        stages={stages.data ?? []}
        staff={staff.data ?? []}
        canAssignOthers={can('company.update') && can('membership.read')}
        myMembershipId={me.membershipId}
        onCreated={(id) => { qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'crm'] }); navigate(path(`/companies/${id}`)); }}
      />
      {stages.data && <StagesDialog open={stagesOpen} onOpenChange={setStagesOpen} stages={stages.data} />}
    </>
  );
}

function CreateCompanyDialog({ open, onOpenChange, stages, staff, canAssignOthers, myMembershipId, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; stages: CrmStage[]; staff: Member[]; canAssignOthers: boolean; myMembershipId: string; onCreated: (id: string) => void;
}) {
  const { orgId, path } = useOrg();
  const [dupes, setDupes] = useState<{ payload: Record<string, unknown>; items: (DuplicateCandidate & { reason: string })[]; message: string } | null>(null);
  const fields: FieldDef[] = [
    ...companyFields(stages, staff, canAssignOthers, myMembershipId).filter((f) => !['notes'].includes(f.name)),
    { name: 'sourceKind', label: 'Where did this lead come from?', type: 'select', options: ['MANUAL', 'ALUMNI', 'REFERRAL', 'RECRUITER', 'EVENT', 'WEB'].map((v) => ({ value: v, label: humanize(v) })) },
    { name: 'sourceDetail', label: 'Source details', type: 'text', placeholder: 'e.g. Referred by an alumnus, met at a job fair' },
  ];
  const create = async (payload: Record<string, unknown>, confirmDuplicate = false) => {
    const { sourceKind, sourceDetail, ...rest } = payload;
    const body = { ...rest, confirmDuplicate, source: sourceKind ? { kind: sourceKind, detail: sourceDetail ?? null } : undefined };
    try {
      const r = await api.post<{ id: string }>(`/orgs/${orgId}/companies`, body);
      toast.success('Company added');
      setDupes(null);
      onOpenChange(false);
      onCreated(r.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.details as { duplicates?: unknown })?.duplicates) {
        setDupes({ payload, items: (e.details as { duplicates: (DuplicateCandidate & { reason: string })[] }).duplicates, message: e.message });
        onOpenChange(false);
        return;
      }
      throw e;
    }
  };
  const hardStop = dupes?.items.some((d) => d.reason === 'SAME_DOMAIN');
  return (
    <>
      <FormDialog open={open} onOpenChange={onOpenChange} title="Add company" description="We check for duplicates by website domain and by name (ignoring “Pvt Ltd”, “Inc” and so on)." fields={fields} initial={{ stageId: stages[0]?.id, sourceKind: 'MANUAL' }} submitLabel="Add company" onSubmit={(p) => create(p)} />
      <Dialog open={Boolean(dupes)} onOpenChange={(o) => !o && setDupes(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Possible duplicate</DialogTitle>
            <DialogDescription>{dupes?.message}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <ul className="divide-y rounded-lg border">
              {dupes?.items.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <div>
                    <div className="font-medium">{d.name}</div>
                    <div className="text-xs text-muted-foreground">{d.domain ?? 'No website'} · {d.reason === 'SAME_DOMAIN' ? 'Same website' : d.reason === 'SAME_NAME' ? 'Same name' : 'Similar name'}</div>
                  </div>
                  <Button size="sm" variant="outline" asChild><Link to={path(`/companies/${d.id}`)} onClick={() => setDupes(null)}>Open</Link></Button>
                </li>
              ))}
            </ul>
            {hardStop && <p className="mt-3 text-sm text-muted-foreground">A website can belong to only one company record. Open the existing company instead.</p>}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDupes(null); onOpenChange(true); }}>Back to form</Button>
            {!hardStop && dupes && <Button onClick={() => create(dupes.payload, true).catch((e) => toast.error(errorMessage(e)))}>It’s a different company, add it</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function StagesDialog({ open, onOpenChange, stages }: { open: boolean; onOpenChange: (o: boolean) => void; stages: CrmStage[] }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [rows, setRows] = useState(stages.map((s) => ({ id: s.id as string | undefined, name: s.name, outcome: s.outcome, companies: s.companies })));
  const save = useMutation({
    mutationFn: () => api.put(`/orgs/${orgId}/crm/stages`, { stages: rows.map(({ id, name, outcome }) => ({ id, name, outcome })) }),
    onSuccess: () => { toast.success('Pipeline stages saved'); qc.invalidateQueries({ queryKey: ['org', orgId, 'crm'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); onOpenChange(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const move = (i: number, d: -1 | 1) => setRows((r) => { const n = [...r]; [n[i], n[i + d]] = [n[i + d]!, n[i]!]; return n; });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (o) setRows(stages.map((s) => ({ id: s.id, name: s.name, outcome: s.outcome, companies: s.companies }))); onOpenChange(o); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Pipeline stages</DialogTitle>
          <DialogDescription>Rename, reorder or add stages. A stage that still has companies can’t be removed.</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[60vh] space-y-2 overflow-y-auto">
          {rows.map((r, i) => (
            <div key={r.id ?? `new-${i}`} className="flex items-center gap-2">
              <Input className="h-8 flex-1" aria-label="Stage name" value={r.name} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
              <Select className="h-8 w-28" aria-label="Outcome" value={r.outcome} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, outcome: e.target.value as CrmStage['outcome'] } : y)))}>
                <option value="OPEN">Open</option><option value="WON">Won</option><option value="LOST">Lost</option>
              </Select>
              <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
              <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</Button>
              <Button size="icon-sm" variant="ghost" aria-label="Remove stage" disabled={r.companies > 0} title={r.companies ? `${r.companies} companies in this stage` : undefined} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" disabled={rows.length >= 20} onClick={() => setRows((x) => [...x, { id: undefined, name: '', outcome: 'OPEN', companies: 0 }])}><LuPlus /> Add stage</Button>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button loading={save.isPending} disabled={rows.some((r) => r.name.trim().length < 2)} onClick={() => save.mutate()}>Save stages</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PipelineBoard() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const [mine, setMine] = useState(false);
  const board = useQuery({ queryKey: ['org', orgId, 'crm', 'board', mine], queryFn: () => api.get<Board>(`/orgs/${orgId}/crm/board`, { owner: mine ? 'me' : undefined }) });
  const move = useMutation({
    mutationFn: ({ id, stageId }: { id: string; stageId: string }) => api.post(`/orgs/${orgId}/companies/${id}/stage`, { stageId }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'crm'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (board.isLoading) return <Card><TableSkeleton rows={5} cols={4} /></Card>;
  if (board.error || !board.data) return <Card><ErrorState error={board.error} onRetry={board.refetch} /></Card>;
  const stages = board.data.stages;
  return (
    <>
      <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only companies I own</label>
      {board.data.truncated && <p className="mb-2 text-xs text-muted-foreground">Showing the 1,000 most recently updated companies. Use the list view to see the rest.</p>}
      <div className="flex gap-3 overflow-x-auto pb-3">
        {stages.map((s) => (
          <div key={s.id} className="w-64 shrink-0 rounded-lg border bg-muted/30">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <span className="text-sm font-semibold">{s.name}</span>
              <Badge tone={outcomeTone[s.outcome]}>{s.companies.length}</Badge>
            </div>
            <div className="max-h-[65vh] space-y-2 overflow-y-auto p-2">
              {!s.companies.length && <p className="px-1 py-4 text-center text-xs text-muted-foreground">Empty</p>}
              {s.companies.map((c) => (
                <div key={c.id} className="rounded-md border bg-card p-2.5 shadow-xs">
                  <Link to={path(`/companies/${c.id}`)} className="text-sm font-medium hover:underline">{c.name}</Link>
                  <div className="text-xs text-muted-foreground">{[c.industry, c.ownerName].filter(Boolean).join(' · ') || 'Unassigned'}</div>
                  {c.nextFollowUpAt && <div className={cn('mt-1 flex items-center gap-1 text-xs', new Date(c.nextFollowUpAt) < new Date() ? 'text-destructive' : 'text-muted-foreground')}><LuClock className="size-3" /> {formatDate(c.nextFollowUpAt)}</div>}
                  {c.canEdit && (
                    <Select className="mt-2 h-7 text-xs" aria-label={`Move ${c.name}`} value={s.id} disabled={move.isPending} onChange={(e) => move.mutate({ id: c.id, stageId: e.target.value })}>
                      {stages.map((t) => <option key={t.id} value={t.id}>{t.id === s.id ? `In ${t.name}` : `Move to ${t.name}`}</option>)}
                    </Select>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ───────────────────────── Company detail ─────────────────────────

export function CompanyDetailPage() {
  return <RequirePerm perm="company.read"><CompanyDetailInner /></RequirePerm>;
}

const CONTACT_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'title', label: 'Title', type: 'text' },
  { name: 'email', label: 'Email', type: 'text' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'linkedinUrl', label: 'LinkedIn profile', type: 'url', full: true },
  { name: 'verificationStatus', label: 'Email status', type: 'select', required: true, options: ['UNVERIFIED', 'VERIFIED', 'BOUNCED', 'INVALID'].map((v) => ({ value: v, label: humanize(v) })) },
  { name: 'isPrimary', label: 'Primary contact', type: 'checkbox' },
  { name: 'optedOut', label: 'Asked not to be contacted', type: 'checkbox' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];
const ACTIVITY_FIELDS = (contacts: { id: string; name: string }[]): FieldDef[] => [
  { name: 'kind', label: 'Type', type: 'select', required: true, options: ['NOTE', 'CALL', 'EMAIL', 'MEETING'].map((v) => ({ value: v, label: humanize(v) })) },
  { name: 'occurredAt', label: 'When', type: 'datetime' },
  { name: 'summary', label: 'Summary', type: 'text', required: true, full: true },
  { name: 'contactId', label: 'With', type: 'select', options: contacts.map((c) => ({ value: c.id, label: c.name })) },
  { name: 'details', label: 'Details', type: 'textarea' },
];

function CompanyDetailInner() {
  const { companyId = '' } = useParams();
  const { orgId, path, can, me } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = ['org', orgId, 'company', companyId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CompanyDetail>(`/orgs/${orgId}/companies/${companyId}`) });
  const stages = useStages();
  const staff = useStaff();
  const [dialog, setDialog] = useState<null | 'edit' | 'contact' | 'activity' | 'followup' | 'delete'>(null);
  const [contactEdit, setContactEdit] = useState<CompanyDetail['contacts'][number] | null>(null);
  const [removeContact, setRemoveContact] = useState<string | null>(null);
  const [emailing, setEmailing] = useState<{ id: string; name: string; email: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'company-activity', companyId] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'crm'] }); };
  const moveStage = useMutation({ mutationFn: (stageId: string) => api.post(`/orgs/${orgId}/companies/${companyId}/stage`, { stageId }), onSuccess: () => { toast.success('Stage updated'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: () => api.delete(`/orgs/${orgId}/companies/${companyId}`), onSuccess: () => { toast.success('Company deleted'); qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); navigate(path('/companies')); }, onError: (e) => toast.error(errorMessage(e)) });
  const delContact = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/companies/${companyId}/contacts/${id}`), onSuccess: () => { setRemoveContact(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const followStatus = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/orgs/${orgId}/crm/follow-ups/${id}`, { status }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });

  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const c = q.data;
  const h = c.placementHistory;

  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/companies')} className="hover:underline">Companies</Link>}
        title={c.name}
        description={[c.industry, c.headquarters, c.domain].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            {c.canEdit && stages.data ? (
              <Select className="h-9 w-52" aria-label="Pipeline stage" value={c.stage?.id ?? ''} disabled={moveStage.isPending} onChange={(e) => moveStage.mutate(e.target.value)}>
                {stages.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            ) : c.stage ? <Badge tone={outcomeTone[c.stage.outcome]}>{c.stage.name}</Badge> : null}
            {c.canEdit && <Button variant="outline" onClick={() => setDialog('edit')}><LuPencil /> Edit</Button>}
            <Can perm="placement.drive.create"><Button asChild><Link to={path(`/drives/new?companyId=${c.id}`)}><LuPlus /> New drive</Link></Button></Can>
            <Can perm="company.update"><Button variant="ghost" size="icon" aria-label="Delete company" onClick={() => setDialog('delete')}><LuTrash2 /></Button></Can>
          </>
        }
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <StatCard label="Live offers" value={h.totalOffers} hint="Extended, accepted or joined" />
        <StatCard label="Students hired" value={h.uniqueStudents} hint="Unique students" />
        <StatCard label="Highest CTC" value={h.highestCtcLpa != null ? `${h.highestCtcLpa} LPA` : '—'} />
        <StatCard label="Average CTC" value={h.averageCtcLpa != null ? `${h.averageCtcLpa} LPA` : '—'} />
      </div>
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="contacts">Contacts ({c.contacts.length})</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="followups">Follow-ups ({c.followUps.length})</TabsTrigger>
          <TabsTrigger value="drives">Drives ({c.drives.length})</TabsTrigger>
          {can('recruiter.manage') && <TabsTrigger value="recruiters">Recruiters</TabsTrigger>}
          <TabsTrigger value="alumni">Alumni ({c.alumniConnections.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardContent className="space-y-4 pt-0">
              {c.description && <p className="whitespace-pre-line text-sm">{c.description}</p>}
              <KeyValue items={[
                { label: 'Website', value: c.website ? <a className="inline-flex items-center gap-1 text-primary hover:underline" href={c.website} target="_blank" rel="noreferrer noopener">{c.domain ?? c.website} <LuExternalLink className="size-3" /></a> : '—' },
                { label: 'Careers page', value: c.careersUrl ? <a className="text-primary hover:underline" href={c.careersUrl} target="_blank" rel="noreferrer noopener">Open</a> : '—' },
                { label: 'LinkedIn', value: c.linkedinUrl ? <a className="text-primary hover:underline" href={c.linkedinUrl} target="_blank" rel="noreferrer noopener">Open</a> : '—' },
                { label: 'Employees', value: c.sizeBand ?? '—' },
                { label: 'Owner', value: c.owner?.user.fullName ?? 'Unassigned' },
                { label: 'Recruits via', value: c.recruitmentChannels.join(', ') || '—' },
                { label: 'Tags', value: c.tags.length ? <span className="flex flex-wrap gap-1">{c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</span> : '—' },
                { label: 'Added', value: formatDate(c.createdAt) },
              ]} />
              {c.notes && <div><div className="text-xs text-muted-foreground">Internal notes</div><p className="mt-1 whitespace-pre-line text-sm">{c.notes}</p></div>}
            </CardContent>
          </Card>
          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>Placement history</CardTitle><CardDescription>Live offers by year. Offers and unique students are counted separately.</CardDescription></CardHeader>
              <CardContent className="pt-0">
                {!h.byYear.length ? <p className="text-sm text-muted-foreground">No offers recorded yet.</p> : (
                  <Table><THead><TR><TH>Year</TH><TH className="text-right">Offers</TH><TH className="text-right">Students</TH></TR></THead>
                    <TBody>{h.byYear.map((y) => <TR key={y.year}><TD>{y.year}</TD><TD className="text-right tabular">{y.offers}</TD><TD className="text-right tabular">{y.students}</TD></TR>)}</TBody></Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Sources</CardTitle></CardHeader>
              <CardContent className="space-y-2 pt-0 text-sm">
                {!c.sources.length ? <p className="text-muted-foreground">Not recorded.</p> : c.sources.map((s) => (
                  <div key={s.id}><Badge>{humanize(s.kind)}</Badge> {s.detail ?? ''} {s.url && <a className="text-primary hover:underline" href={s.url} target="_blank" rel="noreferrer noopener">link</a>} <span className="text-xs text-muted-foreground">· {formatDate(s.createdAt)}</span></div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="contacts" className="mt-4 space-y-4">
          <Can perm={['company.outreach.create', 'company.outreach.approve']}><GmailStatusBar /></Can>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div><CardTitle>Contacts</CardTitle><CardDescription>People you work with at {c.name}. Contacts who opted out are never emailed.</CardDescription></div>
              {c.canEdit && <Button size="sm" onClick={() => { setContactEdit(null); setDialog('contact'); }}><LuUserPlus /> Add contact</Button>}
            </CardHeader>
            {!c.contacts.length ? <EmptyState title="No contacts yet" description="Add the HR or hiring managers you talk to." /> : (
              <Table>
                <THead><TR><TH>Name</TH><TH>Reach</TH><TH>Status</TH><TH /></TR></THead>
                <TBody>
                  {c.contacts.map((ct) => (
                    <TR key={ct.id}>
                      <TD><div className="flex items-center gap-1.5 font-medium">{ct.name}{ct.isPrimary && <LuStar className="size-3.5 text-warning" aria-label="Primary" />}</div><div className="text-xs text-muted-foreground">{ct.title ?? '—'}</div></TD>
                      <TD className="space-y-0.5 text-sm">
                        {ct.email && <div className="flex items-center gap-1"><LuMail className="size-3.5 text-muted-foreground" /> {ct.email}</div>}
                        {ct.phone && <div className="flex items-center gap-1"><LuPhone className="size-3.5 text-muted-foreground" /> {ct.phone}</div>}
                        {ct.linkedinUrl && <a className="text-xs text-primary hover:underline" href={ct.linkedinUrl} target="_blank" rel="noreferrer noopener">LinkedIn</a>}
                      </TD>
                      <TD><div className="flex flex-wrap gap-1"><Badge tone={ct.verificationStatus === 'VERIFIED' ? 'success' : ct.verificationStatus === 'UNVERIFIED' ? 'neutral' : 'danger'}>{humanize(ct.verificationStatus)}</Badge>{ct.optedOut && <Badge tone="warning">Opted out</Badge>}</div></TD>
                      <TD className="text-right">
                        {can('company.outreach.approve') && ct.email && !ct.optedOut && !['BOUNCED', 'INVALID'].includes(ct.verificationStatus) && <Button size="icon-sm" variant="ghost" aria-label={`Email ${ct.name}`} onClick={() => setEmailing({ id: ct.id, name: ct.name, email: ct.email! })}><LuMail /></Button>}
                        {c.canEdit && (
                          <>
                            <Button size="icon-sm" variant="ghost" aria-label="Edit contact" onClick={() => { setContactEdit(ct); setDialog('contact'); }}><LuPencil /></Button>
                            <Button size="icon-sm" variant="ghost" aria-label="Remove contact" onClick={() => setRemoveContact(ct.id)}><LuTrash2 /></Button>
                          </>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          <OutreachHistory companyId={companyId} />
        </TabsContent>

        <TabsContent value="activity" className="mt-4">
          <ActivityTimeline companyId={c.id} canAdd={c.canEdit} onAdd={() => setDialog('activity')} />
        </TabsContent>

        <TabsContent value="followups" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div><CardTitle>Open follow-ups</CardTitle><CardDescription>Reminders appear in the follow-ups list and the assignee’s notifications.</CardDescription></div>
              {c.canEdit && <Button size="sm" onClick={() => setDialog('followup')}><LuPlus /> Add follow-up</Button>}
            </CardHeader>
            {!c.followUps.length ? <EmptyState title="Nothing scheduled" /> : (
              <ul className="divide-y">
                {c.followUps.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div>
                      <div className="text-sm font-medium">{f.title}</div>
                      <div className={cn('text-xs', new Date(f.dueAt) < new Date() ? 'text-destructive' : 'text-muted-foreground')}>Due {formatDateTime(f.dueAt)} · {f.assignee?.user.fullName ?? 'Unassigned'}</div>
                    </div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" disabled={followStatus.isPending} onClick={() => followStatus.mutate({ id: f.id, status: 'DONE' })}><LuCheck /> Done</Button>
                      <Button size="sm" variant="ghost" disabled={followStatus.isPending} onClick={() => followStatus.mutate({ id: f.id, status: 'CANCELLED' })}><LuX /> Cancel</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="drives" className="mt-4">
          <Card>
            {!c.drives.length ? <EmptyState title="No drives yet" description="Create a drive when this company is ready to recruit." action={can('placement.drive.create') ? <Button asChild><Link to={path(`/drives/new?companyId=${c.id}`)}><LuPlus /> New drive</Link></Button> : undefined} /> : (
              <Table>
                <THead><TR><TH>Drive</TH><TH>Status</TH><TH>Package</TH><TH>Deadline</TH><TH className="text-right">Applicants</TH></TR></THead>
                <TBody>
                  {c.drives.map((d) => (
                    <TR key={d.id}>
                      <TD>{can('placement.drive.read') ? <Link to={path(`/drives/${d.id}`)} className="font-medium hover:underline">{d.title}</Link> : d.title}<div className="text-xs text-muted-foreground">{humanize(d.employmentType)}</div></TD>
                      <TD><DriveStatusBadge status={d.status} /></TD>
                      <TD className="text-sm">{formatCtc(d.ctcMinLpa, d.ctcMaxLpa)}</TD>
                      <TD className="text-sm">{d.applicationDeadline ? formatDate(d.applicationDeadline) : '—'}</TD>
                      <TD className="text-right tabular">{d._count.applications}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        {can('recruiter.manage') && (
          <TabsContent value="recruiters" className="mt-4"><RecruitersPanel companyId={c.id} companyName={c.name} /></TabsContent>
        )}

        <TabsContent value="alumni" className="mt-4">
          <Card>
            <CardHeader><CardTitle>Alumni connections</CardTitle><CardDescription>Alumni who chose to appear in the directory and list {c.name} as a current or past employer.</CardDescription></CardHeader>
            {!c.alumniConnections.length ? <EmptyState title="No alumni found" description="Matches use the employer names alumni enter on their profiles." /> : (
              <Table>
                <THead><TR><TH>Alumnus</TH><TH>Role</TH><TH>Class of</TH><TH /></TR></THead>
                <TBody>
                  {c.alumniConnections.map((a) => (
                    <TR key={a.membershipId}>
                      <TD className="font-medium">{a.fullName}<div className="text-xs text-muted-foreground">{a.department ?? ''}</div></TD>
                      <TD className="text-sm">{a.title ?? '—'} {a.current ? <Badge tone="success">Current</Badge> : <Badge>Past</Badge>}</TD>
                      <TD className="tabular">{a.graduationYear ?? '—'}</TD>
                      <TD className="text-right">{a.linkedinUrl && <a className="text-sm text-primary hover:underline" href={a.linkedinUrl} target="_blank" rel="noreferrer noopener">LinkedIn</a>}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <FormDialog
        open={dialog === 'edit'}
        onOpenChange={(o) => setDialog(o ? 'edit' : null)}
        title="Edit company"
        fields={companyFields(stages.data ?? [], staff.data ?? [], can('company.update') && can('membership.read'), me.membershipId).filter((f) => f.name !== 'stageId' && (can('company.update') || f.name !== 'ownerMembershipId'))}
        initial={{ ...c, ownerMembershipId: c.owner?.id ?? '' }}
        onSubmit={async (p) => { await api.patch(`/orgs/${orgId}/companies/${companyId}`, p); toast.success('Company updated'); refresh(); }}
      />
      {emailing && <ComposeEmailDialog companyId={companyId} contact={emailing} companyName={c.name} onClose={() => setEmailing(null)} />}
      <FormDialog
        open={dialog === 'contact'}
        onOpenChange={(o) => setDialog(o ? 'contact' : null)}
        title={contactEdit ? 'Edit contact' : 'Add contact'}
        fields={CONTACT_FIELDS}
        initial={(contactEdit as unknown as Record<string, unknown> | null) ?? { verificationStatus: 'UNVERIFIED' }}
        onSubmit={async (p) => {
          if (contactEdit) await api.patch(`/orgs/${orgId}/companies/${companyId}/contacts/${contactEdit.id}`, p);
          else await api.post(`/orgs/${orgId}/companies/${companyId}/contacts`, p);
          toast.success('Contact saved');
          refresh();
        }}
      />
      <FormDialog
        open={dialog === 'activity'}
        onOpenChange={(o) => setDialog(o ? 'activity' : null)}
        title="Log activity"
        fields={ACTIVITY_FIELDS(c.contacts)}
        initial={{ kind: 'NOTE' }}
        onSubmit={async (p) => { await api.post(`/orgs/${orgId}/companies/${companyId}/activities`, { ...p, occurredAt: p.occurredAt ?? undefined }); toast.success('Activity logged'); refresh(); }}
      />
      <FormDialog
        open={dialog === 'followup'}
        onOpenChange={(o) => setDialog(o ? 'followup' : null)}
        title="Add follow-up"
        fields={[
          { name: 'title', label: 'What needs doing', type: 'text', required: true, full: true },
          { name: 'dueAt', label: 'Due', type: 'datetime', required: true },
          { name: 'assigneeMembershipId', label: 'Assignee', type: 'select', options: can('membership.read') ? (staff.data ?? []).map((m) => ({ value: m.id, label: m.user.fullName })) : [{ value: me.membershipId, label: 'Me' }] },
        ]}
        initial={{ assigneeMembershipId: me.membershipId }}
        onSubmit={async (p) => { await api.post(`/orgs/${orgId}/companies/${companyId}/follow-ups`, p); toast.success('Follow-up added'); refresh(); }}
      />
      <ConfirmDialog open={dialog === 'delete'} onOpenChange={(o) => setDialog(o ? 'delete' : null)} title={`Delete ${c.name}?`} description="Contacts, activity and follow-ups are removed with it. Companies with drives or offers can’t be deleted." confirmLabel="Delete company" destructive loading={del.isPending} onConfirm={() => del.mutate()} />
      <ConfirmDialog open={Boolean(removeContact)} onOpenChange={(o) => !o && setRemoveContact(null)} title="Remove this contact?" confirmLabel="Remove" destructive loading={delContact.isPending} onConfirm={() => removeContact && delContact.mutate(removeContact)} />
    </>
  );
}

function ActivityTimeline({ companyId, canAdd, onAdd }: { companyId: string; canAdd: boolean; onAdd: () => void }) {
  const { orgId } = useOrg();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['org', orgId, 'company-activity', companyId, page], queryFn: () => api.get<Paged<Activity>>(`/orgs/${orgId}/companies/${companyId}/activities`, { page, pageSize: 25 }), placeholderData: keepPreviousData });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div><CardTitle>Activity</CardTitle><CardDescription>Calls, emails, meetings and notes, plus automatic entries for stage changes, drives and offers.</CardDescription></div>
        {canAdd && <Button size="sm" onClick={onAdd}><LuPlus /> Log activity</Button>}
      </CardHeader>
      {q.isLoading ? <TableSkeleton rows={5} cols={2} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? <EmptyState title="No activity yet" /> : (
        <>
          <ol className="divide-y">
            {q.data.items.map((a) => (
              <li key={a.id} className="px-5 py-3">
                <div className="flex items-center gap-2 text-sm"><Badge>{humanize(a.kind)}</Badge><span className="font-medium">{a.summary}</span></div>
                {a.details && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{a.details}</p>}
                <div className="mt-1 text-xs text-muted-foreground">{formatDateTime(a.occurredAt)}{a.actorName ? ` · ${a.actorName}` : ''}{a.contactName ? ` · with ${a.contactName}` : ''}</div>
              </li>
            ))}
          </ol>
          <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

interface RecruiterList {
  recruiters: { id: string; status: 'ACTIVE' | 'SUSPENDED'; title: string | null; createdAt: string; company: { id: string; name: string }; user: { fullName: string; email: string; lastLoginAt: string | null } }[];
  invitations: { id: string; email: string; name: string | null; expiresAt: string; createdAt: string }[];
}

function RecruitersPanel({ companyId, companyName }: { companyId: string; companyName: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'recruiters', companyId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<RecruiterList>(`/orgs/${orgId}/recruiters`, { companyId }) });
  const [inviting, setInviting] = useState(false);
  const [revoke, setRevoke] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const setStatus = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/orgs/${orgId}/recruiters/${id}`, { status }), onSuccess: () => { setRevoke(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const cancelInvite = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/recruiters/invitations/${id}`), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>Recruiter portal access</CardTitle>
          <CardDescription>Recruiters see only drives of {companyName}, and only candidates you release to them, limited to the fields each drive shares.</CardDescription>
        </div>
        <Button size="sm" onClick={() => setInviting(true)}><LuUserPlus /> Invite recruiter</Button>
      </CardHeader>
      {q.isLoading ? <TableSkeleton rows={3} cols={3} /> : q.error || !q.data ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data.recruiters.length && !q.data.invitations.length ? <EmptyState title="No recruiters yet" /> : (
        <Table>
          <THead><TR><TH>Recruiter</TH><TH>Status</TH><TH>Last sign-in</TH><TH /></TR></THead>
          <TBody>
            {q.data.recruiters.map((r) => (
              <TR key={r.id}>
                <TD className="font-medium">{r.user.fullName}<div className="text-xs text-muted-foreground">{r.user.email}</div></TD>
                <TD><Badge tone={r.status === 'ACTIVE' ? 'success' : 'warning'}>{humanize(r.status)}</Badge></TD>
                <TD className="text-sm">{r.user.lastLoginAt ? timeAgo(r.user.lastLoginAt) : 'Never'}</TD>
                <TD className="space-x-1 text-right">
                  <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: r.id, status: r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>{r.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(r.id)}>Revoke</Button>
                </TD>
              </TR>
            ))}
            {q.data.invitations.map((i) => (
              <TR key={i.id}>
                <TD>{i.name ?? i.email}<div className="text-xs text-muted-foreground">{i.email}</div></TD>
                <TD><Badge tone="primary">Invited</Badge></TD>
                <TD className="text-sm text-muted-foreground">Expires {formatDate(i.expiresAt)}</TD>
                <TD className="text-right"><Button size="sm" variant="ghost" disabled={cancelInvite.isPending} onClick={() => cancelInvite.mutate(i.id)}>Cancel invitation</Button></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <FormDialog
        open={inviting}
        onOpenChange={setInviting}
        title="Invite a recruiter"
        description={`They'll get an email link to join the recruiter portal for ${companyName}. Members of your organization can't be recruiters.`}
        fields={[{ name: 'email', label: 'Work email', type: 'text', required: true }, { name: 'name', label: 'Name', type: 'text' }]}
        submitLabel="Send invitation"
        onSubmit={async (p) => { await api.post(`/orgs/${orgId}/recruiters/invitations`, { ...p, companyId }); toast.success('Invitation sent'); refresh(); }}
      />
      <ConfirmDialog open={Boolean(revoke)} onOpenChange={(o) => !o && setRevoke(null)} title="Revoke recruiter access?" description="They lose access immediately. To restore it later you'll need to send a new invitation." confirmLabel="Revoke access" destructive loading={setStatus.isPending} onConfirm={() => revoke && setStatus.mutate({ id: revoke, status: 'REVOKED' })} />
    </Card>
  );
}

// ───────────────────────── Follow-ups ─────────────────────────

export function FollowUpsPage() {
  return <RequirePerm perm="company.read"><FollowUpsInner /></RequirePerm>;
}

function FollowUpsInner() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'OPEN' | 'DONE' | 'CANCELLED'>('OPEN');
  const [mine, setMine] = useState(true);
  const key = ['org', orgId, 'crm', 'follow-ups', status, mine];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ items: FollowUp[] }>(`/orgs/${orgId}/crm/follow-ups`, { status, mine: mine ? 'true' : undefined }).then((r) => r.items) });
  const update = useMutation({
    mutationFn: ({ id, s }: { id: string; s: string }) => api.patch(`/orgs/${orgId}/crm/follow-ups/${id}`, { status: s }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org', orgId, 'crm'] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const items = q.data ?? [];
  return (
    <>
      <PageHeader title="Follow-ups" description="Reminders for employer conversations." />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b p-3">
          <Select className="h-9 w-40" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="OPEN">Open</option><option value="DONE">Done</option><option value="CANCELLED">Cancelled</option>
          </Select>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Assigned to me</label>
        </div>
        {q.isLoading ? <TableSkeleton rows={5} cols={4} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !items.length ? <EmptyState icon={<LuClock />} title="Nothing here" description={status === 'OPEN' ? 'Add follow-ups from a company’s page.' : undefined} /> : (
          <Table>
            <THead><TR><TH>Follow-up</TH><TH>Company</TH><TH>Due</TH><TH>Assignee</TH><TH /></TR></THead>
            <TBody>
              {items.map((f) => (
                <TR key={f.id}>
                  <TD className="font-medium">{f.title}</TD>
                  <TD>{f.company && <Link className="hover:underline" to={path(`/companies/${f.company.id}`)}>{f.company.name}</Link>}</TD>
                  <TD className={cn('text-sm', f.overdue && 'font-medium text-destructive')}>{formatDateTime(f.dueAt)}{f.overdue && ' · overdue'}</TD>
                  <TD className="text-sm">{f.assignee?.user.fullName ?? '—'}</TD>
                  <TD className="space-x-1 text-right">
                    {f.status === 'OPEN' ? (
                      <>
                        <Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: f.id, s: 'DONE' })}><LuCheck /> Done</Button>
                        <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => update.mutate({ id: f.id, s: 'CANCELLED' })}>Cancel</Button>
                      </>
                    ) : <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => update.mutate({ id: f.id, s: 'OPEN' })}>Reopen</Button>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}

