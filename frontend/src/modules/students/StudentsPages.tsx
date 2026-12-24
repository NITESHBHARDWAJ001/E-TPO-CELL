import { useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCircleAlert, LuFileSpreadsheet, LuGraduationCap, LuUpload, LuUserPlus, LuUsers, LuX } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { formatDateTime } from '@/lib/utils';
import type { Member, Paged } from '@/types/api';
import type { ImportResult, ImportSummary, ProfileResponse, StudentRow, TransitionResult } from '@/types/students';
import { RequirePerm, useBatches, useDepartments } from '../organization/shared';
import { readSheet } from './sheet';
import { CompletenessBar, ProfileView, VerificationBadge } from './ProfileView';

// ───────────────────────── Student: my profile ─────────────────────────

export function MyProfilePage() {
  const { orgId, me } = useOrg();
  if (me.userType !== 'STUDENT_ALUMNI') {
    return <Card><EmptyState icon={<LuGraduationCap />} title="Student profiles are for students and alumni" description="Staff manage student records from the Students page." /></Card>;
  }
  return (
    <RequirePerm perm={['student.profile.read.own', 'student.profile.update.own']}>
      <PageHeader title="My profile" description="Keep this current: placement drives, eligibility checks and recruiters use it." />
      <ProfileView orgId={orgId} target="me" />
    </RequirePerm>
  );
}

// ───────────────────────── Staff: students list ─────────────────────────

export function StudentsPage() {
  return (
    <RequirePerm perm="student.profile.read">
      <StudentsList />
    </RequirePerm>
  );
}

function StudentsList() {
  const { orgId, path, can } = useOrg();
  const [params, setParams] = useSearchParams();
  const depts = useDepartments();
  const batches = useBatches();
  const get = (k: string) => params.get(k) ?? '';
  const page = Number(params.get('page') ?? 1);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<null | 'transition' | 'mentor'>(null);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
    setSelected([]);
  };
  const filters = { q: get('q'), departmentId: get('departmentId'), batchId: get('batchId'), verification: get('verification'), hasBacklogs: get('hasBacklogs'), minCgpa: get('minCgpa'), mentor: get('mentor') === 'me' ? 'me' : '' };
  const list = useQuery({
    queryKey: ['org', orgId, 'students', filters, page],
    queryFn: () => api.get<Paged<StudentRow>>(`/orgs/${orgId}/students`, { ...filters, page }),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.items ?? [];
  const allSelected = rows.length > 0 && rows.every((r) => selected.includes(r.membershipId));
  const bulk = can('student.transition.alumni') || can('mentor.assign');

  return (
    <>
      <PageHeader
        title="Students"
        description="Student and alumni records within your access scope."
        actions={
          <Can perm="student.create">
            <Button asChild variant="outline"><Link to={path('/students/import')}><LuFileSpreadsheet /> Import students</Link></Button>
          </Can>
        }
      />
      <Card>
        <div className="grid gap-2 border-b p-3 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr_1fr_0.8fr]">
          <SearchInput value={filters.q} onChange={(v) => set('q', v)} placeholder="Name, email or student ID" />
          <Select value={filters.departmentId} onChange={(e) => set('departmentId', e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}
          </Select>
          <Select value={filters.batchId} onChange={(e) => set('batchId', e.target.value)} aria-label="Batch">
            <option value="">All batches</option>
            {batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select value={filters.verification} onChange={(e) => set('verification', e.target.value)} aria-label="Verification">
            <option value="">Any verification</option>
            <option value="SUBMITTED">Awaiting verification</option>
            <option value="VERIFIED">Verified</option>
            <option value="CHANGES_REQUESTED">Changes requested</option>
            <option value="DRAFT">Not submitted</option>
            <option value="NONE">No profile yet</option>
          </Select>
          <Select value={filters.hasBacklogs} onChange={(e) => set('hasBacklogs', e.target.value)} aria-label="Backlogs">
            <option value="">Any backlogs</option>
            <option value="false">No active backlogs</option>
            <option value="true">Has active backlogs</option>
          </Select>
          <Select value={filters.minCgpa} onChange={(e) => set('minCgpa', e.target.value)} aria-label="Minimum CGPA">
            <option value="">Any CGPA</option>
            {['6', '6.5', '7', '7.5', '8', '8.5', '9'].map((v) => <option key={v} value={v}>CGPA ≥ {v}</option>)}
          </Select>
        </div>
        {filters.mentor && (
          <div className="flex items-center gap-2 border-b px-4 py-2 text-sm">
            <Badge tone="teal">Assigned to me as mentor</Badge>
            <Button size="sm" variant="ghost" onClick={() => set('mentor', '')}><LuX /> Show all</Button>
          </div>
        )}
        {selected.length > 0 && bulk && (
          <div className="flex flex-wrap items-center gap-3 border-b bg-accent/40 px-4 py-2 text-sm">
            <span className="font-medium">{selected.length} selected</span>
            <Can perm="mentor.assign"><Button size="sm" variant="outline" onClick={() => setDialog('mentor')}><LuUserPlus /> Assign mentor</Button></Can>
            <Can perm="student.transition.alumni"><Button size="sm" variant="outline" onClick={() => setDialog('transition')}><LuGraduationCap /> Move to alumni</Button></Can>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}><LuX /> Clear</Button>
          </div>
        )}
        {list.isLoading ? <TableSkeleton rows={8} cols={6} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !rows.length ? (
          <EmptyState icon={<LuUsers />} title="No students match" description={Object.values(filters).some(Boolean) ? 'Try clearing some filters.' : 'Students appear here once they join or are imported.'} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  {bulk && <TH className="w-10"><input type="checkbox" aria-label="Select all on this page" className="size-4 accent-[var(--primary)]" checked={allSelected} onChange={() => setSelected(allSelected ? [] : rows.map((r) => r.membershipId))} /></TH>}
                  <TH>Student</TH>
                  <TH>Department · batch</TH>
                  <TH>CGPA</TH>
                  <TH>Backlogs</TH>
                  <TH>Profile</TH>
                  <TH>Verification</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.membershipId}>
                    {bulk && <TD><input type="checkbox" aria-label={`Select ${r.fullName}`} className="size-4 accent-[var(--primary)]" checked={selected.includes(r.membershipId)} onChange={() => setSelected((s) => (s.includes(r.membershipId) ? s.filter((x) => x !== r.membershipId) : [...s, r.membershipId]))} /></TD>}
                    <TD>
                      <Link to={path(`/students/${r.membershipId}`)} className="font-medium hover:text-primary hover:underline">{r.fullName}</Link>
                      <div className="text-[12.5px] text-muted-foreground">{r.studentId ?? r.email}{r.stage === 'ALUMNI' && <Badge tone="teal" className="ml-2">Alumni</Badge>}</div>
                    </TD>
                    <TD className="text-[13px]">{r.department?.code ?? '—'}{r.batch ? ` · ${r.batch.name}` : ''}</TD>
                    <TD className="tabular">{r.cgpa != null ? `${r.cgpa}/${r.cgpaScale}` : '—'}</TD>
                    <TD className="tabular">{r.activeBacklogs ? <span className="font-medium text-destructive">{r.activeBacklogs}</span> : 0}</TD>
                    <TD><CompletenessBar score={r.completeness} /></TD>
                    <TD><VerificationBadge status={r.verificationStatus} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={(p) => set('page', String(p))} />}
      </Card>
      <TransitionDialog open={dialog === 'transition'} onOpenChange={(o) => !o && setDialog(null)} membershipIds={selected} onDone={() => setSelected([])} />
      <AssignMentorDialog open={dialog === 'mentor'} onOpenChange={(o) => !o && setDialog(null)} membershipIds={selected} onDone={() => setSelected([])} />
    </>
  );
}

// ───────────────────────── Staff: student detail ─────────────────────────

export function StudentDetailPage() {
  const { orgId, path } = useOrg();
  const { membershipId = '' } = useParams();
  const [mentorOpen, setMentorOpen] = useState(false);
  return (
    <RequirePerm perm="student.profile.read">
      <PageHeader title="Student profile" eyebrow={<Link to={path('/students')} className="hover:underline">Students</Link>} />
      <ProfileView
        orgId={orgId}
        target={membershipId}
        headerExtra={(d: ProfileResponse) => (
          <>
            <Can perm="mentor.assign">
              <Button variant="outline" onClick={() => setMentorOpen(true)}><LuUserPlus /> {d.membership.mentors.length ? 'Mentors' : 'Assign mentor'}</Button>
              <MentorsDialog open={mentorOpen} onOpenChange={setMentorOpen} data={d} />
            </Can>
            <Button variant="ghost" asChild><Link to={path(`/members/${membershipId}`)}>Membership & roles</Link></Button>
          </>
        )}
      />
    </RequirePerm>
  );
}

function useStaff(enabled: boolean) {
  const { orgId } = useOrg();
  return useQuery({
    queryKey: ['org', orgId, 'members', 'staff-picker'],
    queryFn: () => api.get<Paged<Member>>(`/orgs/${orgId}/members`, { userType: 'ORGANIZATION_STAFF', status: 'ACTIVE', pageSize: 100, sort: 'name', order: 'asc' }),
    enabled,
  });
}

function MentorsDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: ProfileResponse }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const staff = useStaff(open);
  const [mentor, setMentor] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'student'] });
  const add = useMutation({
    mutationFn: () => api.post<{ results: { status: string; reason?: string }[] }>(`/orgs/${orgId}/mentor-assignments`, { mentorMembershipId: mentor, menteeMembershipIds: [data.membership.id] }),
    onSuccess: (r) => {
      const res = r.results[0];
      if (res?.status === 'ASSIGNED') toast.success('Mentor assigned');
      else toast.error(res?.reason ?? 'Already assigned');
      setMentor('');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const end = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/mentor-assignments/${id}`), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mentors for {data.membership.user.fullName}</DialogTitle>
          <DialogDescription>Staff with the Mentor role and “Assigned” scope see only the students assigned to them.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {data.membership.mentors.length ? (
            <ul className="divide-y rounded-lg border">
              {data.membership.mentors.map((m) => (
                <li key={m.assignmentId} className="flex items-center justify-between px-3 py-2 text-sm">
                  {m.fullName}
                  <Button size="sm" variant="ghost" onClick={() => end.mutate(m.assignmentId)} loading={end.isPending}>Remove</Button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No mentors assigned.</p>}
          <Field label="Add a mentor" htmlFor="mentor-pick">
            <Select id="mentor-pick" value={mentor} onChange={(e) => setMentor(e.target.value)}>
              <option value="">Choose a staff member…</option>
              {staff.data?.items.filter((s) => !data.membership.mentors.some((m) => m.membershipId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.user.fullName}{s.title ? ` · ${s.title}` : ''}</option>)}
            </Select>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button disabled={!mentor} loading={add.isPending} onClick={() => add.mutate()}>Assign</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignMentorDialog({ open, onOpenChange, membershipIds, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; membershipIds: string[]; onDone: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const staff = useStaff(open);
  const [mentor, setMentor] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<{ results: { status: string }[] }>(`/orgs/${orgId}/mentor-assignments`, { mentorMembershipId: mentor, menteeMembershipIds: membershipIds }),
    onSuccess: (r) => {
      const n = (s: string) => r.results.filter((x) => x.status === s).length;
      toast.success(`${n('ASSIGNED')} assigned${n('ALREADY_ASSIGNED') ? `, ${n('ALREADY_ASSIGNED')} already assigned` : ''}${n('SKIPPED') ? `, ${n('SKIPPED')} skipped (outside your scope)` : ''}`);
      qc.invalidateQueries({ queryKey: ['org', orgId] });
      onOpenChange(false);
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Assign a mentor to {membershipIds.length} student{membershipIds.length === 1 ? '' : 's'}</DialogTitle>
          <DialogDescription>The mentor gains access to these students only if their role uses the “Assigned” scope.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Mentor" htmlFor="bulk-mentor">
            <Select id="bulk-mentor" value={mentor} onChange={(e) => setMentor(e.target.value)}>
              <option value="">Choose a staff member…</option>
              {staff.data?.items.map((s) => <option key={s.id} value={s.id}>{s.user.fullName}{s.title ? ` · ${s.title}` : ''}</option>)}
            </Select>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!mentor} loading={m.isPending} onClick={() => m.mutate()}>Assign</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TransitionDialog({ open, onOpenChange, membershipIds, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; membershipIds: string[]; onDone: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['transition-preview', membershipIds],
    queryFn: () => api.post<TransitionResult>(`/orgs/${orgId}/students/transition`, { membershipIds, dryRun: true }),
    enabled: open && membershipIds.length > 0,
    gcTime: 0,
  });
  const commit = useMutation({
    mutationFn: () => api.post<TransitionResult>(`/orgs/${orgId}/students/transition`, { membershipIds, dryRun: false }),
    onSuccess: (r) => {
      toast.success(`${r.transitioned} moved to alumni${r.skipped ? `, ${r.skipped} skipped` : ''}`);
      qc.invalidateQueries({ queryKey: ['org', orgId] });
      onOpenChange(false);
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = preview.data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Move graduates to alumni</DialogTitle>
          <DialogDescription>Replaces the Student role with Alumni on the same account. Profiles, history and résumés are kept; student-only access (editing the profile, applying to drives) ends; staff mentor assignments end.</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[50vh] overflow-y-auto">
          {preview.isLoading ? <TableSkeleton rows={3} cols={2} /> : preview.error ? <ErrorState error={preview.error} /> : d && (
            <>
              <p className="mb-3 text-sm"><span className="font-medium">{d.ready}</span> ready · <span className="font-medium">{d.skipped}</span> will be skipped</p>
              <ul className="divide-y rounded-lg border text-sm">
                {d.rows.map((r) => (
                  <li key={r.membershipId} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>{r.fullName ?? r.membershipId}</span>
                    {r.status === 'READY' ? <Badge tone="success">Ready</Badge> : <span className="text-[12.5px] text-muted-foreground">{r.reason}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!d?.ready} loading={commit.isPending} onClick={() => commit.mutate()}>Move {d?.ready ?? 0} to alumni</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Staff: CSV import ─────────────────────────

const SAMPLE = 'email,student_id,department,batch\nasha.k@yourcollege.edu,CSE22001,CSE,CSE 2022-2026\n';

export function ImportStudentsPage() {
  return (
    <RequirePerm perm="student.create">
      <ImportStudents />
    </RequirePerm>
  );
}

function ImportStudents() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [sendEmails, setSendEmails] = useState(true);
  const [busy, setBusy] = useState(false);
  const history = useQuery({ queryKey: ['org', orgId, 'imports'], queryFn: () => api.get<{ items: ImportSummary[] }>(`/orgs/${orgId}/students/imports`).then((r) => r.items) });

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      setCsv(await readSheet(orgId, f));
      setFileName(f.name);
      setResult(null);
    } catch (e) { toast.error(errorMessage(e)); }
  };
  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<ImportResult>(`/orgs/${orgId}/students/import`, { csv, fileName, dryRun, sendEmails });
      setResult(r);
      if (!dryRun) {
        toast.success(`${r.valid} invitation${r.valid === 1 ? '' : 's'} created${r.emailsQueued ? ' and queued for sending' : ''}`);
        qc.invalidateQueries({ queryKey: ['org', orgId] });
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const queueEmails = useMutation({
    mutationFn: (id: string) => api.post<{ queued: number }>(`/orgs/${orgId}/students/imports/${id}/send-emails`),
    onSuccess: (r) => { toast.success(`${r.queued} email${r.queued === 1 ? '' : 's'} queued`); history.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const committed = result && !result.dryRun;
  const counts = useMemo(() => result && { valid: result.valid, errors: result.errors, skipped: result.skipped }, [result]);

  return (
    <>
      <PageHeader title="Import students" eyebrow={<Link to={path('/students')} className="hover:underline">Students</Link>} description="Upload an Excel or CSV sheet to invite students in bulk. Each row becomes an invitation; students create their own password when they accept." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle>1 · Choose a file</CardTitle>
            <CardDescription>Excel (.xlsx) or CSV. Columns: <code>email</code> (required), <code>student_id</code>, <code>department</code> (code, e.g. CSE), <code>batch</code> (exact name). Up to 1,000 rows.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <input ref={fileInput} type="file" accept=".xlsx,.csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void readFile(f); }} aria-label="Choose student sheet" />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => fileInput.current?.click()}><LuUpload /> Choose file</Button>
              <Button variant="ghost" onClick={() => { const url = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/csv' })); const a = document.createElement('a'); a.href = url; a.download = 'students-template.csv'; a.click(); URL.revokeObjectURL(url); }}>Download template</Button>
              {fileName && <span className="text-sm text-muted-foreground">{fileName} · {csv.split(/\r?\n/).filter(Boolean).length - 1} rows</span>}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={sendEmails} onChange={(e) => setSendEmails(e.target.checked)} />
              <span>Email invitations after import<span className="block text-[12.5px] text-muted-foreground">Sent in the background, one every 2 seconds. Leave unticked to send later from the import history.</span></span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!csv || busy} loading={busy && !committed} onClick={() => run(true)}>2 · Validate</Button>
              <Button disabled={!result?.dryRun || !result.valid || busy} onClick={() => run(false)}>3 · Create {result?.dryRun ? `${result.valid} invitation${result.valid === 1 ? '' : 's'}` : 'invitations'}</Button>
            </div>
          </CardContent>
          {result && (
            <div className="border-t">
              <div className="flex flex-wrap gap-4 px-5 py-3 text-sm">
                <span><span className="font-semibold text-success">{counts!.valid}</span> {committed ? 'invited' : 'valid'}</span>
                <span><span className="font-semibold text-destructive">{counts!.errors}</span> errors</span>
                <span><span className="font-semibold">{counts!.skipped}</span> skipped</span>
                {result.dryRun && <Badge tone="warning">Validation only — nothing created yet</Badge>}
              </div>
              <div className="max-h-[420px] overflow-auto">
                <Table>
                  <THead><TR><TH>Row</TH><TH>Email</TH><TH>Student ID</TH><TH>Result</TH></TR></THead>
                  <TBody>
                    {result.rows.map((r) => (
                      <TR key={r.row}>
                        <TD className="tabular">{r.row}</TD>
                        <TD>{r.email || '—'}</TD>
                        <TD>{r.studentId ?? '—'}</TD>
                        <TD>
                          {r.status === 'ERROR' ? <span className="flex items-start gap-1 text-[13px] text-destructive"><LuCircleAlert className="mt-0.5 size-3.5 shrink-0" />{r.messages.join('; ')}</span>
                            : r.status === 'SKIPPED' ? <span className="text-[13px] text-muted-foreground">{r.messages.join('; ')}</span>
                            : <Badge tone="success">{r.status === 'INVITED' ? 'Invited' : 'Valid'}</Badge>}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Import history</CardTitle></CardHeader>
          {history.isLoading ? <TableSkeleton rows={3} cols={1} /> : !history.data?.length ? (
            <CardContent className="pt-0 text-sm text-muted-foreground">No imports yet.</CardContent>
          ) : (
            <ul className="divide-y border-t text-sm">
              {history.data.map((h) => (
                <li key={h.id} className="space-y-1 px-5 py-3">
                  <div className="font-medium">{h.fileName ?? 'CSV import'}</div>
                  <div className="text-[12.5px] text-muted-foreground">{formatDateTime(h.createdAt)} · {h.invitedRows} invited of {h.totalRows}</div>
                  {h.emailsQueued ? <Badge tone="success">Emails queued</Badge> : (
                    <Button size="sm" variant="outline" loading={queueEmails.isPending} onClick={() => queueEmails.mutate(h.id)}>Send invitation emails</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
