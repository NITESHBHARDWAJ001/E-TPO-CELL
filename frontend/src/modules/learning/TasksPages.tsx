import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuClipboardCheck, LuClipboardList, LuExternalLink, LuPlus, LuTrash2, LuUsers } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { AssessmentListItem, AssigneeRow, AssigneeStatus, CompletionMode, DelegateCandidate, MyTask, MyTaskListItem, PathListItem, ReviewItem, StudentGroup, TargetType, TaskDetail, TaskListItem } from '@/types/learning';
import { RequirePerm } from '../organization/shared';
import { FormDialog, type FieldDef } from '../students/form';
import { DraftFeedbackButton } from '../ai/AiDrafts';
import { AssigneeBadge, COMPLETION_LABEL, SubmissionCard, SubmitWorkDialog, TargetPicker, dueLabel } from './common';

const TASK_STATUS_TONE = { ACTIVE: 'success', CLOSED: 'neutral', CANCELLED: 'danger' } as const;

// ───────────────────────── Staff: task list ─────────────────────────

export function TasksPage() {
  return <RequirePerm perm={['preparation.task.assign', 'preparation.task.review']}><TasksInner /></RequirePerm>;
}

function TasksInner() {
  const { orgId, path, can } = useOrg();
  const [view, setView] = useState<'all' | 'created' | 'delegated'>('all');
  const [status, setStatus] = useState('ACTIVE');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  useEffect(() => setPage(1), [view, status, q]);
  const query = { view, status: status || undefined, q: q || undefined, page };
  const list = useQuery({ queryKey: ['org', orgId, 'learning-tasks', query], queryFn: () => api.get<Paged<TaskListItem>>(`/orgs/${orgId}/learning/tasks`, query) });
  return (
    <>
      <PageHeader
        title="Tasks"
        description="Assign work to individuals, departments, batches or groups, delegate it to colleagues, and review what comes back."
        actions={
          <>
            {can('preparation.task.assign') && <Button variant="outline" asChild><Link to={path('/learning/groups')}><LuUsers /> Student groups</Link></Button>}
            {can('preparation.task.review') && <Button variant="outline" asChild><Link to={path('/learning/reviews')}><LuClipboardCheck /> Review queue</Link></Button>}
            {can('preparation.task.assign') && <Button onClick={() => setCreating(true)}><LuPlus /> New task</Button>}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
          <TabsList><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="created">Created by me</TabsTrigger><TabsTrigger value="delegated">Delegated to me</TabsTrigger></TabsList>
        </Tabs>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" aria-label="Status"><option value="">Any status</option><option value="ACTIVE">Active</option><option value="CLOSED">Closed</option><option value="CANCELLED">Cancelled</option></Select>
        <SearchInput value={q} onChange={setQ} placeholder="Search tasks" className="w-full sm:w-64" />
      </div>
      <Card>
        {list.isLoading ? <TableSkeleton rows={6} cols={5} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? (
          <EmptyState icon={<LuClipboardList />} title="No tasks" description={can('preparation.task.assign') ? 'Create a task and choose who it goes to.' : 'Tasks you create or that are delegated to you appear here.'} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Task</TH><TH>Due</TH><TH>Assigned</TH><TH>Progress</TH><TH>Owner</TH></TR></THead>
                <TBody>
                  {list.data!.items.map((t) => {
                    const done = t.statusCounts.COMPLETED ?? 0;
                    return (
                      <TR key={t.id} className="cursor-pointer" onClick={() => navigate(path(`/learning/tasks/${t.id}`))}>
                        <TD><Link to={path(`/learning/tasks/${t.id}`)} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{t.title}</Link><div className="text-xs text-muted-foreground">{COMPLETION_LABEL[t.completionMode]}{t.path ? ` · ${t.path.title}` : ''}</div></TD>
                        <TD>{dueLabel(t.dueAt) ?? <span className="text-xs text-muted-foreground">No deadline</span>}</TD>
                        <TD className="tabular">{t.assigneeCount}</TD>
                        <TD className="text-sm"><span className="tabular">{done}/{t.assigneeCount}</span> done{(t.statusCounts.SUBMITTED ?? 0) > 0 && <Badge tone="primary" className="ml-2">{t.statusCounts.SUBMITTED} to review</Badge>}</TD>
                        <TD className="text-sm">{t.mine ? 'You' : t.createdByName}{t.delegatedToMe && <Badge tone="teal" className="ml-2">Delegated</Badge>}{t.status !== 'ACTIVE' && <Badge tone={TASK_STATUS_TONE[t.status]} className="ml-2">{humanize(t.status)}</Badge>}</TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
            <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <TaskDialog open={creating} onOpenChange={setCreating} onSaved={(id) => navigate(path(`/learning/tasks/${id}`))} />
    </>
  );
}

function TaskDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id: string) => void }) {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', description: '', instructions: '', dueAt: '', completionMode: 'SUBMISSION' as CompletionMode, assessmentId: '', passPercent: '', pathId: '' });
  const [target, setTarget] = useState<{ type: TargetType; refIds: string[] }>({ type: 'DEPARTMENT', refIds: [] });
  const [resources, setResources] = useState<{ title: string; url: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const paths = useQuery({ queryKey: ['org', orgId, 'learning-paths', 'published-all'], queryFn: () => api.get<Paged<PathListItem>>(`/orgs/${orgId}/learning/paths`, { status: 'PUBLISHED', pageSize: 100 }).then((r) => r.items), enabled: open });
  const assessments = useQuery({ queryKey: ['org', orgId, 'assessments', 'linkable'], queryFn: () => api.get<Paged<AssessmentListItem>>(`/orgs/${orgId}/assessments`, { pageSize: 100 }).then((r) => r.items), enabled: open && can('assessment.manage') });
  useEffect(() => {
    if (!open) return;
    setF({ title: '', description: '', instructions: '', dueAt: '', completionMode: 'SUBMISSION', assessmentId: '', passPercent: '', pathId: '' });
    setTarget({ type: 'DEPARTMENT', refIds: [] });
    setResources([]);
    setErrors({});
  }, [open]);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return setErrors({ title: 'Required' });
    setBusy(true);
    try {
      const body = {
        title: f.title.trim(),
        description: f.description.trim() || null,
        instructions: f.instructions.trim() || null,
        dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null,
        completionMode: f.completionMode,
        assessmentId: f.completionMode === 'ASSESSMENT' ? f.assessmentId || null : null,
        passPercent: f.completionMode === 'ASSESSMENT' && f.passPercent ? Number(f.passPercent) : null,
        pathId: f.pathId || null,
        resources: resources.filter((r) => r.title.trim() && r.url.trim()),
        targets: target.refIds.length ? [target] : [],
      };
      const t = await api.post<{ id: string; assigned: number }>(`/orgs/${orgId}/learning/tasks`, body);
      qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-tasks'] });
      toast.success(target.refIds.length ? `Task created and assigned to ${t.assigned} student${t.assigned === 1 ? '' : 's'}` : 'Task created — choose who it goes to');
      onOpenChange(false);
      onSaved(t.id);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={save} noValidate>
          <DialogHeader><DialogTitle>New task</DialogTitle></DialogHeader>
          <DialogBody className="max-h-[68vh] space-y-4 overflow-y-auto">
            <Field label="Title" htmlFor="t-title" required error={errors.title}><Input id="t-title" value={f.title} onChange={(e) => set('title', e.target.value)} /></Field>
            <Field label="Description" htmlFor="t-desc" error={errors.description}><Textarea id="t-desc" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
            <Field label="Instructions" htmlFor="t-ins" error={errors.instructions} hint="Shown to students on their task page."><Textarea id="t-ins" rows={3} value={f.instructions} onChange={(e) => set('instructions', e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Deadline" htmlFor="t-due" error={errors.dueAt}><Input id="t-due" type="datetime-local" value={f.dueAt} onChange={(e) => set('dueAt', e.target.value)} /></Field>
              <Field label="Programme (optional)" htmlFor="t-path"><Select id="t-path" value={f.pathId} onChange={(e) => set('pathId', e.target.value)}><option value="">—</option>{(paths.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
              <Field label="Completion" htmlFor="t-mode" className="sm:col-span-2" hint="Submitted work is reviewed by you or your delegates, who can approve it or ask for changes.">
                <Select id="t-mode" value={f.completionMode} onChange={(e) => set('completionMode', e.target.value)}>
                  <option value="SUBMISSION">{COMPLETION_LABEL.SUBMISSION}</option>
                  <option value="MARK_DONE">{COMPLETION_LABEL.MARK_DONE}</option>
                  {can('assessment.manage') && <option value="ASSESSMENT">{COMPLETION_LABEL.ASSESSMENT}</option>}
                </Select>
              </Field>
              {f.completionMode === 'ASSESSMENT' && (
                <>
                  <Field label="Assessment" htmlFor="t-as" required error={errors.assessmentId}><Select id="t-as" value={f.assessmentId} onChange={(e) => set('assessmentId', e.target.value)}><option value="">Choose…</option>{(assessments.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</Select></Field>
                  <Field label="Pass mark (%)" htmlFor="t-pass" error={errors.passPercent} hint="Blank = any submitted attempt counts."><Input id="t-pass" type="number" min={1} max={100} value={f.passPercent} onChange={(e) => set('passPercent', e.target.value)} /></Field>
                </>
              )}
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-sm font-medium">Attached resources <Button type="button" size="sm" variant="ghost" onClick={() => setResources((r) => [...r, { title: '', url: '' }])}><LuPlus /> Add link</Button></div>
              {resources.map((r, i) => (
                <div key={i} className="mb-2 flex gap-2">
                  <Input aria-label="Resource title" placeholder="Title" value={r.title} onChange={(e) => setResources((x) => x.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))} />
                  <Input aria-label="Resource link" placeholder="https://" type="url" value={r.url} onChange={(e) => setResources((x) => x.map((y, j) => (j === i ? { ...y, url: e.target.value } : y)))} />
                  <Button type="button" size="icon" variant="ghost" aria-label="Remove resource" onClick={() => setResources((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button>
                </div>
              ))}
              {errors.resources && <p className="text-xs text-destructive">{errors.resources}</p>}
            </div>
            <div className="rounded-lg border p-3">
              <div className="mb-2 text-sm font-semibold">Assign now (optional)</div>
              <TargetPicker types={['DEPARTMENT', 'BATCH', 'GROUP', 'PATH', 'INDIVIDUAL']} value={target} onChange={setTarget} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>Create task</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Staff: task detail ─────────────────────────

export function TaskDetailPage() {
  return <RequirePerm perm={['preparation.task.assign', 'preparation.task.review']}><TaskInner /></RequirePerm>;
}

function TaskInner() {
  const { taskId = '' } = useParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'learning-task', taskId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<TaskDetail>(`/orgs/${orgId}/learning/tasks/${taskId}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-tasks'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'task-assignees', taskId] }); };
  const [assigning, setAssigning] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<null | 'CLOSED' | 'CANCELLED' | 'ACTIVE'>(null);
  const [revoke, setRevoke] = useState<TaskDetail['delegations'][number] | null>(null);
  const status = useMutation({
    mutationFn: (s: string) => api.post(`/orgs/${orgId}/learning/tasks/${taskId}/status`, { status: s }),
    onSuccess: () => { setConfirm(null); refresh(); toast.success('Task updated'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unDelegate = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/learning/tasks/${taskId}/delegations/${id}`),
    onSuccess: () => { setRevoke(null); refresh(); toast.success('Delegation removed'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const t = q.data;
  const total = Object.values(t.statusCounts).reduce((n, v) => n + (v ?? 0), 0);
  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/learning/tasks')} className="hover:underline">Tasks</Link>}
        title={t.title}
        description={<span className="inline-flex flex-wrap items-center gap-2">{COMPLETION_LABEL[t.completionMode]} · created by {t.createdByName} <Badge tone={TASK_STATUS_TONE[t.status]}>{humanize(t.status)}</Badge></span>}
        actions={
          <>
            {t.permissions.canAssign && <Button onClick={() => setAssigning(true)}><LuUsers /> Assign more</Button>}
            {t.permissions.canDelegate && <Button variant="outline" onClick={() => setDelegating(true)}>Delegate</Button>}
            {t.permissions.canManage && <Button variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
            {t.permissions.canManage && t.status === 'ACTIVE' && <Button variant="outline" onClick={() => setConfirm('CLOSED')}>Close</Button>}
            {t.permissions.canManage && t.status === 'CLOSED' && <Button variant="outline" onClick={() => setConfirm('ACTIVE')}>Reopen</Button>}
            {t.permissions.canManage && t.status !== 'CANCELLED' && <Button variant="ghost" onClick={() => setConfirm('CANCELLED')}>Cancel task</Button>}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <Card>
            <CardContent className="space-y-4 pt-5">
              <KeyValue items={[
                { label: 'Deadline', value: t.dueAt ? formatDateTime(t.dueAt) : 'None' },
                { label: 'Programme', value: t.path ? <Link className="text-primary hover:underline" to={path(`/learning/${t.path.id}`)}>{t.path.title}</Link> : '—' },
                ...(t.assessment ? [{ label: 'Assessment', value: <Link className="text-primary hover:underline" to={path(`/assessments/${t.assessment.id}`)}>{t.assessment.title}</Link> }, { label: 'Pass mark', value: t.passPercent ? `${t.passPercent}%` : 'Any submitted attempt' }] : []),
                { label: 'Created', value: formatDate(t.createdAt) },
              ]} />
              {t.description && <p className="whitespace-pre-wrap text-sm">{t.description}</p>}
              {t.instructions && <div className="rounded-md bg-muted/50 px-3 py-2 text-sm"><span className="font-medium">Instructions: </span><span className="whitespace-pre-wrap">{t.instructions}</span></div>}
              {t.resources.length > 0 && <ul className="space-y-1 text-sm">{t.resources.map((r, i) => <li key={i}><a href={r.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary hover:underline"><LuExternalLink className="size-3.5" />{r.title}</a></li>)}</ul>}
            </CardContent>
          </Card>
          <AssigneesCard task={t} onChanged={refresh} />
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Status</CardTitle><CardDescription>Students in your scope</CardDescription></CardHeader>
            <CardContent className="pt-0">
              {!total ? <p className="text-sm text-muted-foreground">Nobody in your scope is assigned yet.</p> : (
                <ul className="space-y-1.5 text-sm">
                  {(['ASSIGNED', 'SUBMITTED', 'CHANGES_REQUESTED', 'COMPLETED', 'EXCUSED'] as AssigneeStatus[]).map((s) => <li key={s} className="flex items-center justify-between"><AssigneeBadge status={s} /><span className="tabular">{t.statusCounts[s] ?? 0}</span></li>)}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Assigned to</CardTitle><CardDescription>Each assignment only reached students inside the assigner’s scope.</CardDescription></CardHeader>
            <CardContent className="pt-0">
              {!t.targets.length ? <p className="text-sm text-muted-foreground">No assignments yet.</p> : (
                <ul className="space-y-2 text-sm">
                  {t.targets.map((x) => <li key={x.id}><div className="font-medium">{humanize(x.type)}: {x.label}</div><div className="text-xs text-muted-foreground">{x.matched} student{x.matched === 1 ? '' : 's'} matched · by {x.assignedByName} · {formatDate(x.createdAt)}</div></li>)}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Delegation</CardTitle><CardDescription>Delegates can assign and review this task within their own scope.</CardDescription></CardHeader>
            <CardContent className="pt-0">
              {!t.delegations.length ? <p className="text-sm text-muted-foreground">Not delegated.</p> : (
                <ul className="space-y-2.5 text-sm">
                  {t.delegations.map((d) => (
                    <li key={d.id} className="flex items-start justify-between gap-2">
                      <div><div className="font-medium">{d.toName}</div><div className="text-xs text-muted-foreground">from {d.fromName} · {d.canRedelegate ? 'can re-delegate' : 'no re-delegation'}</div>{d.note && <div className="mt-0.5 text-xs">“{d.note}”</div>}</div>
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove delegation to ${d.toName}`} onClick={() => setRevoke(d)}><LuTrash2 /></Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      <AssignDialog open={assigning} onOpenChange={setAssigning} taskId={t.id} onDone={refresh} />
      <DelegateDialog open={delegating} onOpenChange={setDelegating} taskId={t.id} onDone={refresh} />
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit task"
        fields={[
          { name: 'title', label: 'Title', type: 'text', required: true, full: true },
          { name: 'description', label: 'Description', type: 'textarea' },
          { name: 'instructions', label: 'Instructions', type: 'textarea' },
          { name: 'dueAt', label: 'Deadline', type: 'datetime' },
        ] satisfies FieldDef[]}
        initial={t as unknown as Record<string, unknown>}
        onSubmit={async (body) => { await api.patch(`/orgs/${orgId}/learning/tasks/${t.id}`, body); refresh(); }}
      />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'CANCELLED' ? 'Cancel this task?' : confirm === 'CLOSED' ? 'Close this task?' : 'Reopen this task?'}
        description={confirm === 'CANCELLED' ? 'Students with unfinished work are notified. A cancelled task can’t be reopened.' : confirm === 'CLOSED' ? 'Students can no longer submit. Completed work stays recorded.' : 'Students can submit again.'}
        destructive={confirm === 'CANCELLED'}
        confirmLabel={confirm === 'CANCELLED' ? 'Cancel task' : confirm === 'CLOSED' ? 'Close' : 'Reopen'}
        loading={status.isPending}
        onConfirm={() => confirm && status.mutate(confirm)}
      />
      <ConfirmDialog open={revoke !== null} onOpenChange={(o) => !o && setRevoke(null)} title={`Remove ${revoke?.toName}?`} description="Anyone they delegated this task to is removed as well." destructive confirmLabel="Remove" loading={unDelegate.isPending} onConfirm={() => revoke && unDelegate.mutate(revoke.id)} />
    </>
  );
}

function AssigneesCard({ task, onChanged }: { task: TaskDetail; onChanged: () => void }) {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AssigneeRow | null>(null);
  useEffect(() => setPage(1), [status, q]);
  const key = ['org', orgId, 'task-assignees', task.id, status, q, page];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Paged<AssigneeRow>>(`/orgs/${orgId}/learning/tasks/${task.id}/assignees`, { status: status || undefined, q: q || undefined, page }) });
  const excuse = useMutation({
    mutationFn: ({ id, excused }: { id: string; excused: boolean }) => api.post(`/orgs/${orgId}/learning/tasks/${task.id}/assignees/${id}/excuse`, { excused }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'task-assignees', task.id] }); onChanged(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search students" className="w-full sm:w-64" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44" aria-label="Status filter"><option value="">All statuses</option><option value="ASSIGNED">To do</option><option value="SUBMITTED">Submitted</option><option value="CHANGES_REQUESTED">Changes requested</option><option value="COMPLETED">Completed</option><option value="EXCUSED">Excused</option></Select>
      </div>
      {list.isLoading ? <TableSkeleton rows={5} cols={4} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? <EmptyState icon={<LuUsers />} title="No students" description="Nobody in your scope matches." /> : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <THead><TR><TH>Student</TH><TH>Status</TH><TH>Latest submission</TH><TH className="w-24" /></TR></THead>
              <TBody>
                {list.data!.items.map((a) => (
                  <TR key={a.id}>
                    <TD><div className="font-medium">{a.fullName}</div><div className="text-xs text-muted-foreground">{[a.studentId, a.department, a.batch].filter(Boolean).join(' · ')}</div></TD>
                    <TD><AssigneeBadge status={a.status} />{a.completedAt && <div className="mt-0.5 text-xs text-muted-foreground">{formatDate(a.completedAt)}</div>}</TD>
                    <TD className="text-sm">{a.latestSubmission ? <button type="button" className="text-primary hover:underline" onClick={() => setOpen(a)}>v{a.latestSubmission.version} · {formatDateTime(a.latestSubmission.createdAt)}</button> : <span className="text-muted-foreground">—</span>}</TD>
                    <TD>{task.permissions.canAssign && a.status !== 'COMPLETED' && <Button size="sm" variant="ghost" onClick={() => excuse.mutate({ id: a.id, excused: a.status !== 'EXCUSED' })}>{a.status === 'EXCUSED' ? 'Restore' : 'Excuse'}</Button>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
        </>
      )}
      {open?.latestSubmission && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="max-w-xl">
            <DialogHeader><DialogTitle>{open.fullName}</DialogTitle><DialogDescription>Review submissions from the review queue.</DialogDescription></DialogHeader>
            <DialogBody><SubmissionCard s={open.latestSubmission} /></DialogBody>
            <DialogFooter>{task.permissions.canReview && <Button asChild><Link to={path('/learning/reviews')}>Open review queue</Link></Button>}<Button variant="outline" onClick={() => setOpen(null)}>Close</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

function AssignDialog({ open, onOpenChange, taskId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; taskId: string; onDone: () => void }) {
  const { orgId } = useOrg();
  const [target, setTarget] = useState<{ type: TargetType; refIds: string[] }>({ type: 'DEPARTMENT', refIds: [] });
  useEffect(() => { if (open) setTarget({ type: 'DEPARTMENT', refIds: [] }); }, [open]);
  const m = useMutation({
    mutationFn: () => api.post<{ matched: number; added: number; alreadyAssigned: number }>(`/orgs/${orgId}/learning/tasks/${taskId}/assign`, target),
    onSuccess: (r) => { toast.success(`${r.added} new student${r.added === 1 ? '' : 's'} assigned${r.alreadyAssigned ? ` · ${r.alreadyAssigned} already had it` : ''}`); onOpenChange(false); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Assign task</DialogTitle></DialogHeader>
        <DialogBody><TargetPicker types={['DEPARTMENT', 'BATCH', 'GROUP', 'PATH', 'INDIVIDUAL']} value={target} onChange={setTarget} /></DialogBody>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!target.refIds.length} loading={m.isPending} onClick={() => m.mutate()}>Assign</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DelegateDialog({ open, onOpenChange, taskId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; taskId: string; onDone: () => void }) {
  const { orgId } = useOrg();
  const [q, setQ] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [re, setRe] = useState(true);
  useEffect(() => { if (open) { setQ(''); setTo(''); setNote(''); setRe(true); } }, [open]);
  const cands = useQuery({ queryKey: ['org', orgId, 'delegates', q], queryFn: () => api.get<DelegateCandidate[]>(`/orgs/${orgId}/learning/delegates`, { q: q || undefined }), enabled: open });
  const m = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/learning/tasks/${taskId}/delegations`, { toMembershipId: to, note: note.trim() || null, canRedelegate: re }),
    onSuccess: () => { toast.success('Task delegated'); onOpenChange(false); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Delegate task</DialogTitle><DialogDescription>The colleague can assign and review this task for students within their own scope.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <SearchInput value={q} onChange={setQ} placeholder="Find a colleague" />
          <div className="max-h-52 divide-y overflow-y-auto rounded-lg border">
            {cands.isLoading ? <p className="p-3 text-sm text-muted-foreground">Loading…</p> : !cands.data?.length ? <p className="p-3 text-sm text-muted-foreground">No colleagues who can assign tasks.</p> : cands.data.map((c) => (
              <label key={c.membershipId} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted/50">
                <input type="radio" name="delegate" className="size-4" checked={to === c.membershipId} onChange={() => setTo(c.membershipId)} />
                <span className="min-w-0 flex-1"><span className="font-medium">{c.fullName}</span><span className="block truncate text-xs text-muted-foreground">{[c.department, c.roles.join(', ')].filter(Boolean).join(' · ')}</span></span>
              </label>
            ))}
          </div>
          <Field label="Note (optional)" htmlFor="del-note"><Textarea id="del-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={re} onChange={(e) => setRe(e.target.checked)} /> They may delegate it further</label>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!to} loading={m.isPending} onClick={() => m.mutate()}>Delegate</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Staff: review queue ─────────────────────────

export function ReviewsPage() {
  return <RequirePerm perm="preparation.task.review"><ReviewsInner /></RequirePerm>;
}

function ReviewsInner() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'SUBMITTED' | 'APPROVED' | 'CHANGES_REQUESTED'>('SUBMITTED');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<ReviewItem | null>(null);
  useEffect(() => setPage(1), [status, kind, q]);
  const query = { status, kind: kind || undefined, q: q || undefined, page };
  const list = useQuery({ queryKey: ['org', orgId, 'learning-reviews', query], queryFn: () => api.get<Paged<ReviewItem>>(`/orgs/${orgId}/learning/reviews`, query) });
  const [decision, setDecision] = useState<'APPROVED' | 'CHANGES_REQUESTED'>('APPROVED');
  const [feedback, setFeedback] = useState('');
  const [score, setScore] = useState('');
  useEffect(() => { setDecision('APPROVED'); setFeedback(''); setScore(''); }, [active]);
  const review = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/learning/submissions/${active!.id}/review`, { decision, feedback: feedback.trim() || null, score: score ? Number(score) : null }),
    onSuccess: () => { toast.success(decision === 'APPROVED' ? 'Approved' : 'Changes requested'); setActive(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-reviews'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-overview'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Review queue" description="Submitted work from students in your scope, for tasks you own or were delegated, and programme milestones." eyebrow={<Link to={path('/learning/tasks')} className="hover:underline">Tasks</Link>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <TabsList><TabsTrigger value="SUBMITTED">Awaiting review</TabsTrigger><TabsTrigger value="CHANGES_REQUESTED">Changes requested</TabsTrigger><TabsTrigger value="APPROVED">Approved</TabsTrigger></TabsList>
        </Tabs>
        <Select value={kind} onChange={(e) => setKind(e.target.value)} className="w-40" aria-label="Kind"><option value="">Tasks & milestones</option><option value="TASK">Tasks</option><option value="MILESTONE">Milestones</option></Select>
        <SearchInput value={q} onChange={setQ} placeholder="Search students" className="w-full sm:w-64" />
      </div>
      <Card>
        {list.isLoading ? <TableSkeleton rows={6} cols={4} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? <EmptyState icon={<LuClipboardCheck />} title={status === 'SUBMITTED' ? 'Nothing waiting for review' : 'Nothing here'} /> : (
          <>
            <ul className="divide-y">
              {list.data!.items.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{r.student.fullName} <span className="font-normal text-muted-foreground">· {r.kind === 'TASK' ? r.task?.title : `${r.milestone?.title} (${r.milestone?.path.title})`}</span></div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{r.student.department}<span>v{r.version} · {formatDateTime(r.submittedAt)}</span>{r.late && <Badge tone="danger">Late</Badge>}<Badge tone="neutral">{r.kind === 'TASK' ? 'Task' : 'Milestone'}</Badge></div>
                  </div>
                  <Button size="sm" variant={status === 'SUBMITTED' ? 'default' : 'outline'} onClick={() => setActive(r)}>{status === 'SUBMITTED' ? 'Review' : 'View'}</Button>
                </li>
              ))}
            </ul>
            <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      {active && (
        <Dialog open onOpenChange={(o) => !o && setActive(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{active.student.fullName}</DialogTitle>
              <DialogDescription>{active.kind === 'TASK' ? active.task?.title : `${active.milestone?.title} · ${active.milestone?.path.title}`}</DialogDescription>
            </DialogHeader>
            <DialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
              {active.milestone?.submissionInstructions && <div className="rounded-md bg-muted/50 px-3 py-2 text-[13px]"><span className="font-medium">Asked to submit: </span>{active.milestone.submissionInstructions}</div>}
              {active.milestone?.completionCriteria && <div className="text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Criteria: </span>{active.milestone.completionCriteria}</div>}
              <SubmissionCard s={{ ...active, createdAt: active.submittedAt }} />
              {active.status === 'SUBMITTED' && (
                <div className="space-y-3 rounded-lg border p-3">
                  <Field label="Decision" htmlFor="rv-dec"><Select id="rv-dec" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}><option value="APPROVED">Approve</option><option value="CHANGES_REQUESTED">Request changes</option></Select></Field>
                  <Field label={decision === 'CHANGES_REQUESTED' ? 'What should change?' : 'Feedback (optional)'} htmlFor="rv-fb" required={decision === 'CHANGES_REQUESTED'} hint={<DraftFeedbackButton submissionId={active.id} onDraft={setFeedback} />}><Textarea id="rv-fb" rows={4} value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={4000} /></Field>
                  <Field label="Score (optional)" htmlFor="rv-score"><Input id="rv-score" type="number" min={0} value={score} onChange={(e) => setScore(e.target.value)} className="w-32" /></Field>
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setActive(null)}>Close</Button>
              {active.status === 'SUBMITTED' && <Button loading={review.isPending} disabled={decision === 'CHANGES_REQUESTED' && !feedback.trim()} onClick={() => review.mutate()}>{decision === 'APPROVED' ? 'Approve' : 'Send back'}</Button>}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

// ───────────────────────── Staff: groups ─────────────────────────

export function GroupsPage() {
  return <RequirePerm perm="preparation.task.assign"><GroupsInner /></RequirePerm>;
}

function GroupsInner() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['org', orgId, 'learning-groups'], queryFn: () => api.get<StudentGroup[]>(`/orgs/${orgId}/learning/groups`) });
  const [dialog, setDialog] = useState<null | 'new' | StudentGroup>(null);
  const [managing, setManaging] = useState<StudentGroup | null>(null);
  const [deleting, setDeleting] = useState<StudentGroup | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/learning/groups/${id}`),
    onSuccess: () => { setDeleting(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-groups'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const existing = dialog && dialog !== 'new' ? dialog : null;
  return (
    <>
      <PageHeader eyebrow={<Link to={path('/learning/tasks')} className="hover:underline">Tasks</Link>} title="Student groups" description="Ad-hoc groups of students (a study circle, a mock-interview cohort) you can assign tasks and programmes to." actions={<Button onClick={() => setDialog('new')}><LuPlus /> New group</Button>} />
      <Card>
        {list.isLoading ? <TableSkeleton rows={4} cols={3} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.length ? <EmptyState icon={<LuUsers />} title="No groups yet" description="Create a group, then add students from your scope." /> : (
          <ul className="divide-y">
            {list.data!.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div><div className="text-sm font-medium">{g.name}</div><div className="text-xs text-muted-foreground">{g.membersInMyScope} student{g.membersInMyScope === 1 ? '' : 's'} in your scope{g.memberCount > g.membersInMyScope ? ` · ${g.memberCount - g.membersInMyScope} outside it` : ''}{g.description ? ` · ${g.description}` : ''}</div></div>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => setManaging(g)}>Members</Button>
                  {g.canEdit && <Button size="sm" variant="ghost" onClick={() => setDialog(g)}>Edit</Button>}
                  {g.canEdit && <Button size="icon-sm" variant="ghost" aria-label={`Delete ${g.name}`} onClick={() => setDeleting(g)}><LuTrash2 /></Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <FormDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={existing ? 'Edit group' : 'New group'}
        fields={[{ name: 'name', label: 'Name', type: 'text', required: true, full: true }, { name: 'description', label: 'Description', type: 'textarea' }]}
        initial={existing as unknown as Record<string, unknown>}
        onSubmit={async (body) => {
          if (existing) await api.patch(`/orgs/${orgId}/learning/groups/${existing.id}`, body);
          else await api.post(`/orgs/${orgId}/learning/groups`, body);
          qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-groups'] });
        }}
      />
      {managing && <GroupMembersDialog group={managing} onClose={() => { setManaging(null); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-groups'] }); }} />}
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete “${deleting?.name}”?`} description="Tasks already assigned through this group are unaffected." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </>
  );
}

function GroupMembersDialog({ group, onClose }: { group: StudentGroup; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'learning-group', group.id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ members: { membershipId: string; fullName: string; studentId: string | null; department: string | null; batch: string | null }[]; outsideMyScope: number }>(`/orgs/${orgId}/learning/groups/${group.id}`) });
  const [adding, setAdding] = useState<{ type: TargetType; refIds: string[] }>({ type: 'INDIVIDUAL', refIds: [] });
  const add = useMutation({
    mutationFn: () => api.post<{ added: number }>(`/orgs/${orgId}/learning/groups/${group.id}/members`, { membershipIds: adding.refIds }),
    onSuccess: (r) => { toast.success(`${r.added} added`); setAdding({ type: 'INDIVIDUAL', refIds: [] }); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/learning/groups/${group.id}/members/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{group.name}</DialogTitle></DialogHeader>
        <DialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
          {group.canEdit && (
            <div className="space-y-2 rounded-lg border p-3">
              <TargetPicker types={['INDIVIDUAL']} value={adding} onChange={setAdding} />
              <Button size="sm" disabled={!adding.refIds.length} loading={add.isPending} onClick={() => add.mutate()}>Add to group</Button>
            </div>
          )}
          {q.isLoading ? <TableSkeleton rows={3} cols={2} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data!.members.length ? <p className="text-sm text-muted-foreground">No members in your scope yet.</p> : (
            <ul className="divide-y rounded-lg border">
              {q.data!.members.map((m) => (
                <li key={m.membershipId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div><div className="font-medium">{m.fullName}</div><div className="text-xs text-muted-foreground">{[m.studentId, m.department, m.batch].filter(Boolean).join(' · ')}</div></div>
                  {group.canEdit && <Button size="icon-sm" variant="ghost" aria-label={`Remove ${m.fullName}`} onClick={() => remove.mutate(m.membershipId)}><LuTrash2 /></Button>}
                </li>
              ))}
            </ul>
          )}
          {q.data && q.data.outsideMyScope > 0 && <p className="text-xs text-muted-foreground">{q.data.outsideMyScope} more member{q.data.outsideMyScope === 1 ? ' is' : 's are'} outside your scope and not shown.</p>}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Student: my tasks ─────────────────────────

export function MyTasksPage() {
  return <RequirePerm perm="preparation.task.submit"><MyTasksInner /></RequirePerm>;
}

function MyTasksInner() {
  const { orgId, path } = useOrg();
  const [tab, setTab] = useState<'OPEN' | 'DONE'>('OPEN');
  const q = useQuery({ queryKey: ['org', orgId, 'my-tasks', tab], queryFn: () => api.get<MyTaskListItem[]>(`/orgs/${orgId}/learning/tasks/mine`, { status: tab }) });
  return (
    <>
      <PageHeader title="My tasks" description="Work assigned to you by your placement office, mentors and faculty." actions={<Button variant="outline" asChild><Link to={path('/preparation')}>My preparation</Link></Button>} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mb-4"><TabsList><TabsTrigger value="OPEN">Open</TabsTrigger><TabsTrigger value="DONE">Completed</TabsTrigger></TabsList></Tabs>
      <Card>
        {q.isLoading ? <TableSkeleton rows={5} cols={3} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data!.length ? <EmptyState icon={<LuClipboardList />} title={tab === 'OPEN' ? 'You’re all caught up' : 'Nothing completed yet'} /> : (
          <ul className="divide-y">
            {q.data!.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <Link to={path(`/learning/tasks/mine/${a.id}`)} className="truncate text-sm font-medium hover:underline">{a.task.title}</Link>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{COMPLETION_LABEL[a.task.completionMode]}{a.task.path && <span>· {a.task.path.title}</span>}{tab === 'OPEN' && dueLabel(a.task.dueAt)}</div>
                </div>
                <AssigneeBadge status={a.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function MyTaskPage() {
  return <RequirePerm perm="preparation.task.submit"><MyTaskInner /></RequirePerm>;
}

function MyTaskInner() {
  const { assigneeId = '' } = useParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'my-task', assigneeId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<MyTask>(`/orgs/${orgId}/learning/tasks/mine/${assigneeId}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'my-tasks'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-dashboard'] }); };
  const [submitting, setSubmitting] = useState(false);
  const done = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/learning/tasks/mine/${assigneeId}/done`),
    onSuccess: () => { toast.success('Marked as done'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const a = q.data;
  const t = a.task;
  return (
    <>
      <PageHeader eyebrow={<Link to={path('/learning/tasks/mine')} className="hover:underline">My tasks</Link>} title={t.title} description={<span className="inline-flex flex-wrap items-center gap-2"><AssigneeBadge status={a.status} />{t.status !== 'ACTIVE' && <Badge tone="neutral">Task {humanize(t.status).toLowerCase()}</Badge>}{dueLabel(t.dueAt)}</span>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <Card>
            <CardContent className="space-y-3 pt-5 text-sm">
              {t.description && <p className="whitespace-pre-wrap">{t.description}</p>}
              {t.instructions && <div className="rounded-md bg-muted/50 px-3 py-2"><span className="font-medium">Instructions: </span><span className="whitespace-pre-wrap">{t.instructions}</span></div>}
              {t.resources.length > 0 && <div><div className="mb-1 font-medium">Resources</div><ul className="space-y-1">{t.resources.map((r, i) => <li key={i}><a href={r.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary hover:underline"><LuExternalLink className="size-3.5" />{r.title}</a></li>)}</ul></div>}
              {a.path && <div>Part of <Link to={path(`/learning/${a.path.id}`)} className="text-primary hover:underline">{a.path.title}</Link></div>}
              {a.status === 'CHANGES_REQUESTED' && a.feedback && <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2"><span className="font-medium">Changes requested: </span>{a.feedback}</div>}
              {a.status === 'COMPLETED' && a.completedAt && <div className="text-success">Completed {formatDateTime(a.completedAt)}</div>}
            </CardContent>
          </Card>
          {t.completionMode === 'ASSESSMENT' && a.assessment && (
            <Card>
              <CardHeader><CardTitle>Assessment</CardTitle><CardDescription>{t.passPercent ? `Score at least ${t.passPercent}% to complete this task.` : 'Submit an attempt to complete this task.'}</CardDescription></CardHeader>
              <CardContent className="pt-0">
                <div className="flex flex-wrap items-center gap-3">
                  <Button asChild disabled={a.assessment.status !== 'PUBLISHED'}><Link to={path(`/assessments/${a.assessment.id}`)}>{a.assessment.title}</Link></Button>
                  {a.bestAttempt && <span className="text-sm text-muted-foreground">{a.bestAttempt.pendingReview > 0 ? 'Your latest attempt is being graded.' : a.bestAttempt.percent != null ? `Best score so far: ${Math.round(a.bestAttempt.percent)}%` : 'Attempt submitted.'}</span>}
                </div>
              </CardContent>
            </Card>
          )}
          {t.completionMode === 'SUBMISSION' && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-3"><CardTitle>Your submissions</CardTitle>{a.canSubmit && <Button onClick={() => setSubmitting(true)}>{a.status === 'CHANGES_REQUESTED' ? 'Resubmit' : 'Submit work'}</Button>}</CardHeader>
              <CardContent className="space-y-2 pt-0">{!a.submissions.length ? <p className="text-sm text-muted-foreground">Nothing submitted yet.</p> : a.submissions.map((s) => <SubmissionCard key={s.id} s={s} />)}</CardContent>
            </Card>
          )}
          {t.completionMode === 'MARK_DONE' && a.canMarkDone && <Button onClick={() => done.mutate()} loading={done.isPending}>Mark as done</Button>}
        </div>
      </div>
      <SubmitWorkDialog open={submitting} onOpenChange={setSubmitting} title={`Submit: ${t.title}`} instructions={t.instructions} submit={(body) => api.post<{ id: string }>(`/orgs/${orgId}/learning/tasks/mine/${assigneeId}/submit`, body)} onDone={refresh} />
    </>
  );
}
