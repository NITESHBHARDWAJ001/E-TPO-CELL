import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  LuArrowDown, LuArrowUp, LuBookOpen, LuCalendarClock, LuCircleCheck, LuClipboardList, LuDownload, LuExternalLink, LuFileText, LuFlag,
  LuHistory, LuLink, LuListChecks, LuPencil, LuPlus, LuTrash2, LuUpload, LuUsers, LuVideo,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type {
  AssessmentListItem, ItemKind, LearningItem, LearningModule, Milestone, PathDetail, PathListItem, PathProgressRow, PreparationDashboard, StaffLearningOverview, TargetType,
} from '@/types/learning';
import { DraftProgrammeDialog, useAiStatus } from '../ai/AiDrafts';
import { RequirePerm } from '../organization/shared';
import { FormDialog, FormFields, toFormValues, toPayload, type FieldDef } from '../students/form';
import { AudiencePicker, MilestoneBadge, PathStatusBadge, ProgressBar, SubmissionCard, SubmitWorkDialog, TargetPicker, dueLabel } from './common';

const ITEM_ICON: Record<ItemKind, typeof LuBookOpen> = { VIDEO: LuVideo, LINK: LuLink, NOTE: LuFileText, PDF: LuFileText, ASSESSMENT: LuListChecks };
const LEVEL_OPTIONS = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED'].map((v) => ({ value: v, label: humanize(v) }));

// ───────────────────────── Catalogue ─────────────────────────

export function ProgrammesPage() {
  return <RequirePerm perm={['preparation.program.read', 'preparation.program.create']}><ProgrammesInner /></RequirePerm>;
}

function ProgrammesInner() {
  const { orgId, path, can, me } = useOrg();
  const navigate = useNavigate();
  const staff = me.userType === 'ORGANIZATION_STAFF';
  const [tab, setTab] = useState(staff ? 'all' : 'browse');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const aiStatus = useAiStatus();
  const query = { q: q || undefined, page, pageSize: 24, ...(tab === 'mine' ? { enrolled: 'true' } : {}), ...(staff && tab !== 'all' ? { status: tab } : {}) };
  const list = useQuery({ queryKey: ['org', orgId, 'learning-paths', query], queryFn: () => api.get<Paged<PathListItem>>(`/orgs/${orgId}/learning/paths`, query) });
  const overview = useQuery({ queryKey: ['org', orgId, 'learning-overview'], queryFn: () => api.get<StaffLearningOverview>(`/orgs/${orgId}/learning/overview`), enabled: staff && (can('preparation.task.assign') || can('preparation.task.review')) });
  useEffect(() => setPage(1), [tab, q]);
  return (
    <>
      <PageHeader
        title={staff ? 'Learning programmes' : 'Learning'}
        description={staff ? 'Learning paths and courses with modules, resources and milestones.' : 'Programmes from your placement office. Enrol, work through the activities and track your progress.'}
        actions={can('preparation.program.create') && <div className="flex gap-2">{aiStatus.data?.configured && <Button variant="outline" onClick={() => setDrafting(true)}>Draft with AI</Button>}<Button onClick={() => setCreating(true)}><LuPlus /> New programme</Button></div>}
      />
      <DraftProgrammeDialog open={drafting} onOpenChange={setDrafting} />
      {overview.data && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Published programmes" value={overview.data.paths.PUBLISHED ?? 0} hint={`${overview.data.paths.DRAFT ?? 0} draft`} icon={<LuBookOpen />} />
          <StatCard label="Enrolments (your students)" value={overview.data.enrolledStudents} icon={<LuUsers />} />
          <StatCard label="Awaiting review" value={overview.data.pendingReviews} icon={<LuClipboardList />} to={overview.data.canReview ? path('/learning/reviews') : undefined} />
          <StatCard label="Overdue assignments" value={overview.data.overdueAssignments} hint={`${overview.data.activeTasks} active tasks`} icon={<LuCalendarClock />} to={path('/learning/tasks')} />
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            {staff ? (
              <>
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="PUBLISHED">Published</TabsTrigger>
                {can('preparation.program.create') && <TabsTrigger value="DRAFT">Drafts</TabsTrigger>}
                {can('preparation.program.create') && <TabsTrigger value="ARCHIVED">Archived</TabsTrigger>}
              </>
            ) : (
              <>
                <TabsTrigger value="browse">Browse</TabsTrigger>
                <TabsTrigger value="mine">My programmes</TabsTrigger>
              </>
            )}
          </TabsList>
        </Tabs>
        <SearchInput value={q} onChange={setQ} placeholder="Search programmes" className="w-full sm:w-72" />
      </div>
      {list.isLoading ? <Card><TableSkeleton rows={6} /></Card> : list.error ? <Card><ErrorState error={list.error} onRetry={list.refetch} /></Card> : !list.data!.items.length ? (
        <Card><EmptyState icon={<LuBookOpen />} title={tab === 'mine' ? 'You’re not enrolled in anything yet' : 'No programmes here yet'} description={can('preparation.program.create') ? 'Create a learning path or course, add modules and resources, then publish it.' : 'Your placement office hasn’t published programmes for you yet.'} /></Card>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.data!.items.map((p) => (
              <Link key={p.id} to={path(`/learning/${p.id}`)}>
                <Card className="flex h-full flex-col p-4 transition-colors hover:border-primary/30">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">{humanize(p.kind)} · {humanize(p.category)} · {humanize(p.level)}</div>
                      <div className="mt-0.5 font-semibold">{p.title}</div>
                    </div>
                    {staff ? <PathStatusBadge status={p.status} /> : p.myEnrollment?.completedAt ? <Badge tone="success">Completed</Badge> : p.myEnrollment ? <Badge tone="primary">Enrolled</Badge> : null}
                  </div>
                  {p.summary && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{p.summary}</p>}
                  <div className="mt-auto pt-3 text-xs text-muted-foreground">
                    {p.moduleCount} module{p.moduleCount === 1 ? '' : 's'} · {p.itemCount} activit{p.itemCount === 1 ? 'y' : 'ies'} · {p.milestoneCount} milestone{p.milestoneCount === 1 ? '' : 's'}
                    {p.estimatedHours ? ` · ~${p.estimatedHours} h` : ''}
                    {staff && p.enrolledCount != null ? ` · ${p.enrolledCount} enrolled` : ''}
                  </div>
                  {p.myEnrollment && <ProgressBar value={p.myEnrollment.progress} className="mt-2" />}
                </Card>
              </Link>
            ))}
          </div>
          <Card className="mt-3"><Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} /></Card>
        </>
      )}
      <PathDialog open={creating} onOpenChange={setCreating} onSaved={(p) => navigate(path(`/learning/${p.id}`))} />
    </>
  );
}

const PATH_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true, full: true },
  { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'LEARNING_PATH', label: 'Learning path' }, { value: 'COURSE', label: 'Course' }] },
  { name: 'level', label: 'Level', type: 'select', required: true, options: LEVEL_OPTIONS },
  { name: 'category', label: 'Category', type: 'text', required: true, placeholder: 'e.g. Aptitude, DSA, Communication' },
  { name: 'estimatedHours', label: 'Estimated hours', type: 'number', min: 1 },
  { name: 'summary', label: 'Summary', type: 'text', full: true, placeholder: 'One line shown on the catalogue card' },
  { name: 'description', label: 'Description', type: 'textarea' },
  { name: 'allowSelfEnroll', label: 'Students can enrol themselves', type: 'checkbox' },
];

function PathDialog({ open, onOpenChange, initial, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: PathDetail; onSaved: (p: { id: string }) => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [aud, setAud] = useState({ departmentIds: [] as string[], batchIds: [] as string[] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(PATH_FIELDS, initial ? { ...initial } : { kind: 'COURSE', level: 'BEGINNER', allowSelfEnroll: true }));
    setAud({ departmentIds: initial?.departmentIds ?? [], batchIds: initial?.batchIds ?? [] });
    setErrors({});
  }, [open, initial]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing = PATH_FIELDS.filter((f) => f.required && !String(values[f.name] ?? '').trim());
    if (missing.length) return setErrors(Object.fromEntries(missing.map((f) => [f.name, 'Required'])));
    setBusy(true);
    try {
      const body = { ...toPayload(PATH_FIELDS, values), ...aud };
      const p = initial ? await api.patch<{ id: string }>(`/orgs/${orgId}/learning/paths/${initial.id}`, body) : await api.post<{ id: string }>(`/orgs/${orgId}/learning/paths`, body);
      qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-paths'] });
      qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-path'] });
      toast.success(initial ? 'Programme updated' : 'Programme created');
      onOpenChange(false);
      onSaved(p);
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
          <DialogHeader><DialogTitle>{initial ? 'Edit programme' : 'New programme'}</DialogTitle></DialogHeader>
          <DialogBody className="max-h-[65vh] space-y-5 overflow-y-auto">
            <FormFields fields={PATH_FIELDS} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} idPrefix="path" />
            <div>
              <div className="mb-2 text-sm font-semibold">Audience</div>
              <AudiencePicker departmentIds={aud.departmentIds} batchIds={aud.batchIds} onChange={setAud} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>{initial ? 'Save' : 'Create'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Programme detail ─────────────────────────

export function ProgrammeDetailPage() {
  return <RequirePerm perm={['preparation.program.read', 'preparation.program.create']}><ProgrammeInner /></RequirePerm>;
}

function ProgrammeInner() {
  const { pathId = '' } = useParams();
  const { orgId, path, me } = useOrg();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = ['org', orgId, 'learning-path', pathId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<PathDetail>(`/orgs/${orgId}/learning/paths/${pathId}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-paths'] });
    qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-dashboard'] });
  };
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<null | 'delete' | 'leave' | 'archive' | 'draft'>(null);
  const [enrolling, setEnrolling] = useState(false);
  const staff = me.userType === 'ORGANIZATION_STAFF';
  const act = useMutation({
    mutationFn: async (a: 'publish' | 'archive' | 'draft' | 'delete' | 'enroll' | 'leave') => {
      if (a === 'delete') return api.delete(`/orgs/${orgId}/learning/paths/${pathId}`);
      if (a === 'enroll') return api.post(`/orgs/${orgId}/learning/paths/${pathId}/enroll`);
      if (a === 'leave') return api.delete(`/orgs/${orgId}/learning/paths/${pathId}/enroll`);
      return api.post(`/orgs/${orgId}/learning/paths/${pathId}/status`, { status: a === 'publish' ? 'PUBLISHED' : a === 'archive' ? 'ARCHIVED' : 'DRAFT' });
    },
    onSuccess: (_d, a) => {
      setConfirm(null);
      if (a === 'delete') {
        toast.success('Programme deleted');
        qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-paths'] });
        navigate(path('/learning'));
        return;
      }
      toast.success({ publish: 'Published', archive: 'Archived', draft: 'Moved back to draft', enroll: 'You’re enrolled', leave: 'You left the programme' }[a]);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const p = q.data;
  const enrolled = Boolean(p.enrollment);
  const items = p.modules.flatMap((m) => m.items);
  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/learning')} className="hover:underline">Learning</Link>}
        title={p.title}
        description={<span className="inline-flex flex-wrap items-center gap-2">{humanize(p.kind)} · {humanize(p.category)} · {humanize(p.level)}{p.estimatedHours ? ` · ~${p.estimatedHours} h` : ''} {staff && <PathStatusBadge status={p.status} />}</span>}
        actions={
          <>
            {p.canEdit && <Button variant="outline" onClick={() => setEditing(true)}><LuPencil /> Edit details</Button>}
            {p.canEdit && p.status !== 'PUBLISHED' && <Button onClick={() => act.mutate('publish')} loading={act.isPending}>Publish</Button>}
            {p.canEdit && p.status === 'PUBLISHED' && <Button variant="outline" onClick={() => setConfirm('archive')}>Archive</Button>}
            {p.canEnrollOthers && <Button onClick={() => setEnrolling(true)}><LuUsers /> Enrol students</Button>}
            {!staff && !enrolled && p.status === 'PUBLISHED' && (p.allowSelfEnroll ? <Button onClick={() => act.mutate('enroll')} loading={act.isPending}>Enrol</Button> : <Badge tone="neutral">Enrolment by your placement office</Badge>)}
            {!staff && p.enrollment?.source === 'SELF' && <Button variant="outline" onClick={() => setConfirm('leave')}>Leave</Button>}
            {p.canEdit && (p.status === 'DRAFT' ? <Button variant="ghost" onClick={() => setConfirm('delete')} aria-label="Delete programme"><LuTrash2 /></Button> : p.status === 'ARCHIVED' && <Button variant="ghost" onClick={() => setConfirm('draft')}>Back to draft</Button>)}
          </>
        }
      />
      {p.enrollment && (
        <Card className="mb-5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">{p.enrollment.completedAt ? `Completed ${formatDate(p.enrollment.completedAt)}` : 'Your progress'}</span>
            <span className="tabular text-muted-foreground">{p.enrollment.completedItems} of {p.enrollment.totalItems} activities · {p.enrollment.progress}%</span>
          </div>
          <ProgressBar value={p.enrollment.progress} className="mt-2" />
          {p.enrollment.source === 'ASSIGNED' && <p className="mt-2 text-xs text-muted-foreground">Your placement office enrolled you in this programme.</p>}
        </Card>
      )}
      {p.description && <Card className="mb-5"><CardContent className="whitespace-pre-wrap text-sm">{p.description}</CardContent></Card>}
      <Tabs defaultValue="content">
        <TabsList className="mb-4">
          <TabsTrigger value="content">Content ({items.length})</TabsTrigger>
          <TabsTrigger value="milestones">Milestones ({p.milestones.length})</TabsTrigger>
          {p.canViewProgress && <TabsTrigger value="progress">Student progress</TabsTrigger>}
        </TabsList>
        <TabsContent value="content"><ContentTab p={p} refresh={refresh} /></TabsContent>
        <TabsContent value="milestones"><MilestonesTab p={p} refresh={refresh} /></TabsContent>
        {p.canViewProgress && <TabsContent value="progress"><ProgressTab pathId={p.id} /></TabsContent>}
      </Tabs>
      <PathDialog open={editing} onOpenChange={setEditing} initial={p} onSaved={() => refresh()} />
      <EnrolDialog open={enrolling} onOpenChange={setEnrolling} pathId={p.id} onDone={refresh} />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={{ delete: 'Delete this programme?', leave: 'Leave this programme?', archive: 'Archive this programme?', draft: 'Move back to draft?' }[confirm ?? 'delete']}
        description={{ delete: 'The draft and its modules are removed.', leave: 'Your completed activities are kept if you enrol again.', archive: 'Students can no longer enrol or make progress. Enrolled students keep read access to their history.', draft: 'Only possible while no students are enrolled.' }[confirm ?? 'delete']}
        destructive={confirm === 'delete'}
        confirmLabel={{ delete: 'Delete', leave: 'Leave', archive: 'Archive', draft: 'Move to draft' }[confirm ?? 'delete']}
        loading={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </>
  );
}

function EnrolDialog({ open, onOpenChange, pathId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; pathId: string; onDone: () => void }) {
  const { orgId } = useOrg();
  const [target, setTarget] = useState<{ type: TargetType; refIds: string[] }>({ type: 'DEPARTMENT', refIds: [] });
  useEffect(() => { if (open) setTarget({ type: 'DEPARTMENT', refIds: [] }); }, [open]);
  const m = useMutation({
    mutationFn: () => api.post<{ matched: number; added: number }>(`/orgs/${orgId}/learning/paths/${pathId}/enrollments`, target),
    onSuccess: (r) => { toast.success(`${r.added} student${r.added === 1 ? '' : 's'} enrolled${r.matched > r.added ? ` (${r.matched - r.added} already enrolled)` : ''}`); onOpenChange(false); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Enrol students</DialogTitle></DialogHeader>
        <DialogBody><TargetPicker types={['DEPARTMENT', 'BATCH', 'GROUP', 'INDIVIDUAL']} value={target} onChange={setTarget} /><p className="mt-3 text-xs text-muted-foreground">Students enrolled by staff can’t leave the programme themselves. Each newly enrolled student gets a notification.</p></DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!target.refIds.length} loading={m.isPending} onClick={() => m.mutate()}>Enrol</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Content ─────────

function ContentTab({ p, refresh }: { p: PathDetail; refresh: () => void }) {
  const { orgId } = useOrg();
  const [moduleDialog, setModuleDialog] = useState<null | 'new' | LearningModule>(null);
  const [itemDialog, setItemDialog] = useState<null | { moduleId: string; item?: LearningItem }>(null);
  const [deleting, setDeleting] = useState<null | { kind: 'module' | 'item'; id: string; title: string }>(null);
  const base = `/orgs/${orgId}/learning/paths/${p.id}`;
  const del = useMutation({
    mutationFn: (d: NonNullable<typeof deleting>) => api.delete(d.kind === 'module' ? `${base}/modules/${d.id}` : `${base}/items/${d.id}`),
    onSuccess: () => { setDeleting(null); toast.success('Removed'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const move = useMutation({
    mutationFn: ({ url, ids }: { url: string; ids: string[] }) => api.put(url, { ids }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const swap = <T extends { id: string }>(arr: T[], i: number, j: number) => {
    const ids = arr.map((x) => x.id);
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    return ids;
  };
  if (!p.modules.length) {
    return (
      <Card>
        <EmptyState icon={<LuBookOpen />} title="No content yet" description={p.canEdit ? 'Add a module, then add videos, links, notes, PDFs or assessments to it.' : 'Content will appear here once it is added.'} action={p.canEdit && <Button onClick={() => setModuleDialog('new')}><LuPlus /> Add module</Button>} />
        <ModuleDialog state={moduleDialog} onClose={() => setModuleDialog(null)} pathId={p.id} onSaved={refresh} />
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {p.modules.map((m, mi) => (
        <Card key={m.id}>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>{mi + 1}. {m.title}</CardTitle>
              {m.description && <CardDescription className="whitespace-pre-wrap">{m.description}</CardDescription>}
            </div>
            {p.canEdit && (
              <div className="flex shrink-0 gap-1">
                <Button size="icon-sm" variant="ghost" aria-label="Move module up" disabled={mi === 0 || move.isPending} onClick={() => move.mutate({ url: `${base}/modules/order`, ids: swap(p.modules, mi, mi - 1) })}><LuArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Move module down" disabled={mi === p.modules.length - 1 || move.isPending} onClick={() => move.mutate({ url: `${base}/modules/order`, ids: swap(p.modules, mi, mi + 1) })}><LuArrowDown /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Edit module" onClick={() => setModuleDialog(m)}><LuPencil /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete module" onClick={() => setDeleting({ kind: 'module', id: m.id, title: m.title })}><LuTrash2 /></Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="pt-0">
            {!m.items.length ? <p className="text-sm text-muted-foreground">No activities in this module yet.</p> : (
              <ul className="divide-y rounded-lg border">
                {m.items.map((it, ii) => (
                  <ItemRow key={it.id} p={p} item={it} refresh={refresh}
                    editControls={p.canEdit && (
                      <>
                        <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={ii === 0 || move.isPending} onClick={() => move.mutate({ url: `${base}/modules/${m.id}/items/order`, ids: swap(m.items, ii, ii - 1) })}><LuArrowUp /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={ii === m.items.length - 1 || move.isPending} onClick={() => move.mutate({ url: `${base}/modules/${m.id}/items/order`, ids: swap(m.items, ii, ii + 1) })}><LuArrowDown /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Edit activity" onClick={() => setItemDialog({ moduleId: m.id, item: it })}><LuPencil /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Delete activity" onClick={() => setDeleting({ kind: 'item', id: it.id, title: it.title })}><LuTrash2 /></Button>
                      </>
                    )}
                  />
                ))}
              </ul>
            )}
            {p.canEdit && <Button size="sm" variant="outline" className="mt-3" onClick={() => setItemDialog({ moduleId: m.id })}><LuPlus /> Add activity</Button>}
          </CardContent>
        </Card>
      ))}
      {p.canEdit && <Button variant="outline" onClick={() => setModuleDialog('new')}><LuPlus /> Add module</Button>}
      <ModuleDialog state={moduleDialog} onClose={() => setModuleDialog(null)} pathId={p.id} onSaved={refresh} />
      <ItemDialog state={itemDialog} onClose={() => setItemDialog(null)} pathId={p.id} onSaved={refresh} />
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete “${deleting?.title}”?`} description={deleting?.kind === 'module' ? 'All activities in this module and students’ progress on them are removed.' : 'Students’ progress on this activity is removed.'} destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting)} />
    </div>
  );
}

function ItemRow({ p, item, refresh, editControls }: { p: PathDetail; item: LearningItem; refresh: () => void; editControls: React.ReactNode }) {
  const { orgId, path } = useOrg();
  const [open, setOpen] = useState(false);
  const Icon = ITEM_ICON[item.kind];
  const enrolled = Boolean(p.enrollment) && p.status === 'PUBLISHED';
  const base = `/orgs/${orgId}/learning/paths/${p.id}`;
  const toggle = useMutation({
    mutationFn: () => (item.completed ? api.delete(`${base}/items/${item.id}/complete`) : api.post(`${base}/items/${item.id}/complete`)),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      await files.upload(`${base}/items/${item.id}/file`, f, 'PUT');
      toast.success('PDF uploaded');
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <li className="px-3 py-2.5">
      <div className="flex items-center gap-3">
        {enrolled && item.kind !== 'ASSESSMENT' ? (
          <input type="checkbox" className="size-4 shrink-0" aria-label={`Mark “${item.title}” complete`} checked={item.completed} disabled={toggle.isPending} onChange={() => toggle.mutate()} />
        ) : enrolled ? (
          <LuCircleCheck className={cn('size-4 shrink-0', item.completed ? 'text-success' : 'text-muted-foreground/40')} aria-label={item.completed ? 'Completed' : 'Not completed'} />
        ) : null}
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className={cn('truncate text-sm font-medium', item.completed && 'text-muted-foreground line-through decoration-muted-foreground/40')}>{item.title}</div>
          <div className="text-xs text-muted-foreground">{humanize(item.kind)}{item.durationMinutes ? ` · ${item.durationMinutes} min` : ''}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(item.kind === 'VIDEO' || item.kind === 'LINK') && item.url && <Button size="sm" variant="outline" asChild><a href={item.url} target="_blank" rel="noreferrer noopener"><LuExternalLink /> Open</a></Button>}
          {item.kind === 'NOTE' && <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Read'}</Button>}
          {item.kind === 'PDF' && (item.file ? <Button size="sm" variant="outline" onClick={() => files.download(`/orgs/${orgId}/files/${item.file!.id}/download`, item.file!.originalName).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> PDF</Button> : <span className="text-xs text-muted-foreground">No file yet</span>)}
          {item.kind === 'PDF' && p.canEdit && (
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[13px] hover:bg-muted">
              <LuUpload className="size-3.5" /> {item.file ? 'Replace' : 'Upload'}
              <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          )}
          {item.kind === 'ASSESSMENT' && (item.assessment ? <Button size="sm" variant="outline" asChild><Link to={path(`/assessments/${item.assessment.id}`)}>{p.canEdit ? 'View assessment' : 'Take assessment'}</Link></Button> : <span className="text-xs text-muted-foreground">Not available yet</span>)}
          {editControls}
        </div>
      </div>
      {(open || (item.body && item.kind !== 'NOTE')) && item.body && <p className="mt-2 whitespace-pre-wrap rounded-md bg-muted/50 px-3 py-2 text-sm">{item.body}</p>}
    </li>
  );
}

function ModuleDialog({ state, onClose, pathId, onSaved }: { state: null | 'new' | LearningModule; onClose: () => void; pathId: string; onSaved: () => void }) {
  const { orgId } = useOrg();
  const existing = state && state !== 'new' ? state : null;
  return (
    <FormDialog
      open={state !== null}
      onOpenChange={(o) => !o && onClose()}
      title={existing ? 'Edit module' : 'Add module'}
      fields={[{ name: 'title', label: 'Title', type: 'text', required: true, full: true }, { name: 'description', label: 'Description', type: 'textarea' }]}
      initial={existing as unknown as Record<string, unknown>}
      onSubmit={async (body) => {
        if (existing) await api.patch(`/orgs/${orgId}/learning/paths/${pathId}/modules/${existing.id}`, body);
        else await api.post(`/orgs/${orgId}/learning/paths/${pathId}/modules`, body);
        onSaved();
      }}
    />
  );
}

function ItemDialog({ state, onClose, pathId, onSaved }: { state: null | { moduleId: string; item?: LearningItem }; onClose: () => void; pathId: string; onSaved: () => void }) {
  const { orgId, can } = useOrg();
  const assessments = useQuery({
    queryKey: ['org', orgId, 'assessments', 'linkable'],
    queryFn: () => api.get<Paged<AssessmentListItem>>(`/orgs/${orgId}/assessments`, { pageSize: 100 }).then((r) => r.items),
    enabled: state !== null && can('assessment.manage'),
  });
  const editing = state?.item;
  const isKind = (...k: ItemKind[]) => (v: Record<string, unknown>) => k.includes((editing?.kind ?? v.kind) as ItemKind);
  const fields: FieldDef[] = [
    ...(editing ? [] : [{ name: 'kind', label: 'Type', type: 'select' as const, required: true, options: [{ value: 'VIDEO', label: 'Video (link)' }, { value: 'LINK', label: 'Web link' }, { value: 'NOTE', label: 'Note' }, { value: 'PDF', label: 'PDF notes' }, ...(can('assessment.manage') ? [{ value: 'ASSESSMENT', label: 'Assessment' }] : [])] }]),
    { name: 'title', label: 'Title', type: 'text', required: true, full: true },
    { name: 'url', label: 'Link', type: 'url', required: true, full: true, placeholder: 'https://', showIf: isKind('VIDEO', 'LINK') },
    { name: 'assessmentId', label: 'Assessment', type: 'select', required: true, full: true, options: (assessments.data ?? []).map((a) => ({ value: a.id, label: `${a.title} (${humanize(a.status)})` })), showIf: isKind('ASSESSMENT'), hint: 'Completes automatically when the student submits (and passes, if a pass mark is set).' },
    { name: 'body', label: 'Text', type: 'textarea', hint: 'For notes this is the content; for other activities, optional instructions.' },
    { name: 'durationMinutes', label: 'Duration (minutes)', type: 'number', min: 1 },
  ];
  return (
    <FormDialog
      open={state !== null}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? 'Edit activity' : 'Add activity'}
      description={!editing ? 'For PDFs, add the activity and then upload the file from the list.' : undefined}
      fields={fields}
      initial={(editing ?? { kind: 'LINK' }) as unknown as Record<string, unknown>}
      onSubmit={async (body) => {
        if (editing) {
          const { kind: _k, ...rest } = body;
          void _k;
          await api.patch(`/orgs/${orgId}/learning/paths/${pathId}/items/${editing.id}`, rest);
        } else await api.post(`/orgs/${orgId}/learning/paths/${pathId}/modules/${state!.moduleId}/items`, body);
        onSaved();
      }}
    />
  );
}

// ───────── Milestones ─────────

function MilestonesTab({ p, refresh }: { p: PathDetail; refresh: () => void }) {
  const { orgId } = useOrg();
  const [dialog, setDialog] = useState<null | 'new' | Milestone>(null);
  const [submitFor, setSubmitFor] = useState<Milestone | null>(null);
  const [deleting, setDeleting] = useState<Milestone | null>(null);
  const items = p.modules.flatMap((m) => m.items);
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/learning/paths/${p.id}/milestones/${id}`),
    onSuccess: () => { setDeleting(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-3">
      {!p.milestones.length && <Card><EmptyState icon={<LuFlag />} title="No milestones" description={p.canEdit ? 'Milestones group required activities and, optionally, a piece of work that a reviewer approves.' : 'This programme has no milestones.'} /></Card>}
      {p.milestones.map((m) => {
        const mine = m.mine;
        const canSubmit = Boolean(p.enrollment) && p.status === 'PUBLISHED' && m.submissionRequired && mine && !['COMPLETED', 'SUBMITTED'].includes(mine.status) && mine.requiredDone >= mine.requiredTotal;
        return (
          <Card key={m.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <CardTitle className="flex flex-wrap items-center gap-2">{m.title} {mine && <MilestoneBadge status={mine.status} />}</CardTitle>
                <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  {m.startAt && <span>Starts {formatDateTime(m.startAt)}</span>}
                  {mine?.status !== 'COMPLETED' && dueLabel(m.dueAt)}
                  {m.requiredItemIds.length > 0 && <span>{mine ? `${mine.requiredDone} of ${mine.requiredTotal}` : m.requiredItemIds.length} required activit{m.requiredItemIds.length === 1 ? 'y' : 'ies'}</span>}
                  {m.submissionRequired && <span>Submission reviewed by staff</span>}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                {canSubmit && <Button size="sm" onClick={() => setSubmitFor(m)}>{mine?.status === 'CHANGES_REQUESTED' ? 'Resubmit' : 'Submit work'}</Button>}
                {p.canEdit && <Button size="icon-sm" variant="ghost" aria-label="Edit milestone" onClick={() => setDialog(m)}><LuPencil /></Button>}
                {p.canEdit && <Button size="icon-sm" variant="ghost" aria-label="Delete milestone" onClick={() => setDeleting(m)}><LuTrash2 /></Button>}
              </div>
            </CardHeader>
            <CardContent className="space-y-3 pt-0 text-sm">
              {m.description && <p className="whitespace-pre-wrap">{m.description}</p>}
              {m.requiredItemIds.length > 0 && (
                <ul className="space-y-1">
                  {m.requiredItemIds.map((id) => {
                    const it = items.find((x) => x.id === id);
                    return it ? <li key={id} className="flex items-center gap-2 text-[13px]"><LuCircleCheck className={cn('size-3.5', it.completed ? 'text-success' : 'text-muted-foreground/40')} />{it.title}</li> : null;
                  })}
                </ul>
              )}
              {m.submissionRequired && m.submissionInstructions && <div className="rounded-md bg-muted/50 px-3 py-2 text-[13px]"><span className="font-medium">What to submit: </span>{m.submissionInstructions}</div>}
              {m.completionCriteria && <div className="text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Completion criteria: </span>{m.completionCriteria}</div>}
              {mine?.feedback && mine.status === 'CHANGES_REQUESTED' && <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[13px]"><span className="font-medium">Changes requested: </span>{mine.feedback}</div>}
              {mine && mine.submissions.length > 0 && <div className="space-y-2">{mine.submissions.map((s) => <SubmissionCard key={s.id} s={s} />)}</div>}
              {mine && m.submissionRequired && mine.requiredDone < mine.requiredTotal && <p className="text-xs text-muted-foreground">Complete the required activities to unlock submission.</p>}
            </CardContent>
          </Card>
        );
      })}
      {p.canEdit && <Button variant="outline" onClick={() => setDialog('new')} disabled={!items.length}><LuPlus /> Add milestone</Button>}
      {p.canEdit && !items.length && <p className="text-xs text-muted-foreground">Add activities first so milestones can require them.</p>}
      <MilestoneDialog state={dialog} onClose={() => setDialog(null)} p={p} onSaved={refresh} />
      {submitFor && (
        <SubmitWorkDialog
          open
          onOpenChange={(o) => !o && setSubmitFor(null)}
          title={`Submit: ${submitFor.title}`}
          instructions={submitFor.submissionInstructions}
          submit={(body) => api.post<{ id: string }>(`/orgs/${orgId}/learning/paths/${p.id}/milestones/${submitFor.id}/submit`, body)}
          onDone={refresh}
        />
      )}
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete “${deleting?.title}”?`} description="Students’ milestone progress and submissions for it are removed." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </div>
  );
}

const MS_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true, full: true },
  { name: 'description', label: 'Description', type: 'textarea' },
  { name: 'startAt', label: 'Start', type: 'datetime' },
  { name: 'dueAt', label: 'Due', type: 'datetime' },
  { name: 'submissionRequired', label: 'Students submit work that a reviewer approves', type: 'checkbox' },
  { name: 'submissionInstructions', label: 'Submission instructions', type: 'textarea', showIf: (v) => Boolean(v.submissionRequired) },
  { name: 'completionCriteria', label: 'Completion criteria', type: 'textarea', hint: 'What reviewers look for.' },
];

function MilestoneDialog({ state, onClose, p, onSaved }: { state: null | 'new' | Milestone; onClose: () => void; p: PathDetail; onSaved: () => void }) {
  const { orgId } = useOrg();
  const existing = state && state !== 'new' ? state : null;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [required, setRequired] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (state === null) return;
    setValues(toFormValues(MS_FIELDS, existing as unknown as Record<string, unknown>));
    setRequired(existing?.requiredItemIds ?? []);
    setErrors({});
  }, [state, existing]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!String(values.title ?? '').trim()) return setErrors({ title: 'Required' });
    setBusy(true);
    try {
      const body = { ...toPayload(MS_FIELDS, values, false), requiredItemIds: required };
      if (existing) await api.patch(`/orgs/${orgId}/learning/paths/${p.id}/milestones/${existing.id}`, body);
      else await api.post(`/orgs/${orgId}/learning/paths/${p.id}/milestones`, body);
      toast.success('Milestone saved');
      onClose();
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={save} noValidate>
          <DialogHeader><DialogTitle>{existing ? 'Edit milestone' : 'Add milestone'}</DialogTitle></DialogHeader>
          <DialogBody className="max-h-[65vh] space-y-5 overflow-y-auto">
            <FormFields fields={MS_FIELDS} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} idPrefix="ms" />
            <div>
              <div className="mb-1.5 text-sm font-medium">Required activities</div>
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
                {p.modules.map((m) => (
                  <div key={m.id}>
                    <div className="px-1 pt-1 text-xs font-medium text-muted-foreground">{m.title}</div>
                    {m.items.map((it) => (
                      <label key={it.id} className="flex items-center gap-2 px-1 py-0.5 text-sm">
                        <input type="checkbox" className="size-4" checked={required.includes(it.id)} onChange={() => setRequired((r) => (r.includes(it.id) ? r.filter((x) => x !== it.id) : [...r, it.id]))} />
                        {it.title} <span className="text-xs text-muted-foreground">{humanize(it.kind)}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              {errors.requiredItemIds && <p className="mt-1 text-xs text-destructive">{errors.requiredItemIds}</p>}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────── Progress (staff) ─────────

function ProgressTab({ pathId }: { pathId: string }) {
  const { orgId } = useOrg();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const r = useQuery({
    queryKey: ['org', orgId, 'learning-progress', pathId, q, page],
    queryFn: () => api.get<Paged<PathProgressRow> & { totalItems: number; totalMilestones: number }>(`/orgs/${orgId}/learning/paths/${pathId}/progress`, { q: q || undefined, page }),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search students" className="w-full sm:w-72" />
        {r.data && <span className="text-xs text-muted-foreground">{r.data.totalItems} activities · {r.data.totalMilestones} milestones · only students in your scope are listed</span>}
      </div>
      {r.isLoading ? <TableSkeleton rows={5} /> : r.error ? <ErrorState error={r.error} onRetry={r.refetch} /> : !r.data!.items.length ? <EmptyState icon={<LuUsers />} title="No enrolled students in your scope" /> : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <THead><TR><TH>Student</TH><TH>Dept · batch</TH><TH>Enrolled</TH><TH className="w-48">Progress</TH><TH>Milestones</TH><TH>Last activity</TH></TR></THead>
              <TBody>
                {r.data!.items.map((s) => (
                  <TR key={s.membershipId}>
                    <TD><div className="font-medium">{s.fullName}</div><div className="text-xs text-muted-foreground">{s.studentId ?? '—'}</div></TD>
                    <TD className="text-sm">{[s.department, s.batch].filter(Boolean).join(' · ') || '—'}</TD>
                    <TD className="text-sm">{formatDate(s.enrolledAt)} <span className="text-xs text-muted-foreground">({s.source === 'SELF' ? 'self' : 'assigned'})</span></TD>
                    <TD><div className="flex items-center gap-2"><ProgressBar value={s.progress} /><span className="tabular text-xs">{s.progress}%</span></div>{s.completedAt && <div className="text-xs text-success">Completed {formatDate(s.completedAt)}</div>}</TD>
                    <TD className="tabular text-sm">{s.milestonesDone}/{r.data!.totalMilestones}</TD>
                    <TD className="text-sm">{s.lastActivityAt ? formatDateTime(s.lastActivityAt) : '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <Pagination page={r.data!.page} totalPages={r.data!.totalPages} total={r.data!.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

// ───────────────────────── Student preparation dashboard ─────────────────────────

export function PreparationDashboardPage() {
  return <RequirePerm perm="preparation.task.submit"><DashboardInner /></RequirePerm>;
}

function DashboardInner() {
  const { orgId, path } = useOrg();
  const d = useQuery({ queryKey: ['org', orgId, 'learning-dashboard'], queryFn: () => api.get<PreparationDashboard>(`/orgs/${orgId}/learning/dashboard`) });
  if (d.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (d.error || !d.data) return <Card><ErrorState error={d.error} onRetry={d.refetch} /></Card>;
  const x = d.data;
  const avg = x.scores.filter((s) => s.percent != null);
  const kindLabel = { TASK: 'Task', MILESTONE: 'Milestone', ASSESSMENT: 'Assessment', ITEM: 'Activity' } as const;
  return (
    <>
      <PageHeader title="My preparation" description="Your programmes, tasks, deadlines and assessment results in one place." actions={<Button variant="outline" asChild><Link to={path('/learning')}><LuBookOpen /> Browse programmes</Link></Button>} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Programmes" value={x.enrollments.length} hint={`${x.enrollments.filter((e) => e.completedAt).length} completed`} icon={<LuBookOpen />} />
        <StatCard label="Open tasks" value={x.activeTasks.length} icon={<LuClipboardList />} to={path('/learning/tasks/mine')} />
        <StatCard label="Milestones completed" value={x.completedMilestones.length} icon={<LuFlag />} />
        <StatCard label="Average score (recent)" value={avg.length ? `${Math.round(avg.reduce((n, s) => n + s.percent!, 0) / avg.length)}%` : '—'} hint={avg.length ? `${avg.length} graded attempt${avg.length === 1 ? '' : 's'}` : 'No graded attempts yet'} icon={<LuListChecks />} to={path('/assessments')} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>My programmes</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {!x.enrollments.length ? <EmptyState icon={<LuBookOpen />} title="Not enrolled yet" description="Browse programmes and enrol in the ones that fit your goals." action={<Button asChild variant="outline"><Link to={path('/learning')}>Browse programmes</Link></Button>} /> : (
                <ul className="divide-y">
                  {x.enrollments.map((e) => (
                    <li key={e.pathId} className="py-3">
                      <Link to={path(`/learning/${e.pathId}`)} className="flex items-center justify-between gap-3 text-sm font-medium hover:underline">{e.title}<span className="tabular text-xs text-muted-foreground">{e.progress}%</span></Link>
                      <ProgressBar value={e.progress} className="mt-1.5" />
                      <div className="mt-1 text-xs text-muted-foreground">{e.itemsDone}/{e.totalItems} activities{e.completedAt ? ` · completed ${formatDate(e.completedAt)}` : ''}{e.status === 'ARCHIVED' ? ' · archived' : ''}</div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Active tasks</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {!x.activeTasks.length ? <p className="text-sm text-muted-foreground">No open tasks.</p> : (
                <ul className="divide-y">
                  {x.activeTasks.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0"><Link to={path(`/learning/tasks/mine/${t.id}`)} className="truncate text-sm font-medium hover:underline">{t.title}</Link><div>{dueLabel(t.dueAt)}</div></div>
                      <Badge tone={t.status === 'CHANGES_REQUESTED' ? 'warning' : t.status === 'SUBMITTED' ? 'primary' : 'neutral'}>{t.status === 'ASSIGNED' ? 'To do' : humanize(t.status)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Assessment scores</CardTitle><CardDescription>Scores appear when your placement office releases results.</CardDescription></CardHeader>
            <CardContent className="pt-0">
              {!x.scores.length ? <p className="text-sm text-muted-foreground">No submitted assessments yet.</p> : (
                <ul className="divide-y">
                  {x.scores.map((s) => (
                    <li key={s.attemptId} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <div className="min-w-0"><Link to={path(`/assessments/${s.assessmentId}/attempts/${s.attemptId}`)} className="truncate font-medium hover:underline">{s.title}</Link><div className="text-xs text-muted-foreground">{formatDateTime(s.submittedAt)}</div></div>
                      {s.pendingReview ? <Badge tone="warning">Being graded</Badge> : s.percent != null ? <Badge tone={s.passed === false ? 'danger' : s.passed ? 'success' : 'neutral'}>{Math.round(s.percent)}%</Badge> : <Badge tone="neutral">Submitted</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><LuCalendarClock className="size-4" /> Upcoming deadlines</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {!x.deadlines.length ? <p className="text-sm text-muted-foreground">Nothing due.</p> : (
                <ul className="space-y-2.5">
                  {x.deadlines.map((dl) => (
                    <li key={`${dl.kind}-${dl.id}`} className="text-sm">
                      <Link to={path(dl.link)} className="font-medium hover:underline">{dl.title}</Link>
                      <div className="flex items-center gap-2"><Badge tone="neutral">{kindLabel[dl.kind]}</Badge>{dueLabel(dl.dueAt)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><LuHistory className="size-4" /> Recent activity</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {!x.history.length ? <p className="text-sm text-muted-foreground">Your preparation history will appear here.</p> : (
                <ol className="relative space-y-3 border-l pl-4">
                  {x.history.map((h, i) => (
                    <li key={i} className="text-sm">
                      <span className="absolute -left-[4.5px] mt-1.5 size-2 rounded-full bg-primary/60" />
                      <Link to={path(h.link)} className="font-medium hover:underline">{h.title}</Link>
                      <div className="text-xs text-muted-foreground">{kindLabel[h.kind]} · {h.context} · {formatDateTime(h.at)}</div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

