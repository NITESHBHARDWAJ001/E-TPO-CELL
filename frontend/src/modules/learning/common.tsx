import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload, LuX } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { SearchInput } from '@/components/shared';
import { api, ApiError, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { StudentRow } from '@/types/students';
import type { AssigneeStatus, MilestoneState, PathListItem, PathStatus, StudentGroup, SubmissionRow, TargetType } from '@/types/learning';
import { useBatches, useDepartments } from '../organization/shared';

type Tone = 'neutral' | 'primary' | 'teal' | 'success' | 'warning' | 'danger';

const pathTone: Record<PathStatus, Tone> = { DRAFT: 'neutral', PUBLISHED: 'success', ARCHIVED: 'warning' };
export const PathStatusBadge = ({ status }: { status: PathStatus }) => <Badge tone={pathTone[status]}>{humanize(status)}</Badge>;

const assigneeTone: Record<AssigneeStatus, Tone> = { ASSIGNED: 'neutral', SUBMITTED: 'primary', CHANGES_REQUESTED: 'warning', COMPLETED: 'success', EXCUSED: 'neutral' };
const assigneeLabel: Record<AssigneeStatus, string> = { ASSIGNED: 'To do', SUBMITTED: 'Submitted', CHANGES_REQUESTED: 'Changes requested', COMPLETED: 'Completed', EXCUSED: 'Excused' };
export const AssigneeBadge = ({ status }: { status: AssigneeStatus }) => <Badge tone={assigneeTone[status]}>{assigneeLabel[status]}</Badge>;

const msTone: Record<MilestoneState, Tone> = { NOT_STARTED: 'neutral', IN_PROGRESS: 'primary', SUBMITTED: 'teal', CHANGES_REQUESTED: 'warning', COMPLETED: 'success' };
export const MilestoneBadge = ({ status }: { status: MilestoneState }) => <Badge tone={msTone[status]}>{humanize(status)}</Badge>;

const subTone: Record<SubmissionRow['status'], Tone> = { SUBMITTED: 'primary', APPROVED: 'success', CHANGES_REQUESTED: 'warning' };
export const SubmissionBadge = ({ status }: { status: SubmissionRow['status'] }) => <Badge tone={subTone[status]}>{status === 'SUBMITTED' ? 'Awaiting review' : humanize(status)}</Badge>;

export const COMPLETION_LABEL = { SUBMISSION: 'Submit work for review', MARK_DONE: 'Student marks it done', ASSESSMENT: 'Pass an assessment' } as const;

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

/** One submission version: text, link and (authorised) PDF download. */
export function SubmissionCard({ s, showStatus = true }: { s: SubmissionRow & { submittedAt?: string }; showStatus?: boolean }) {
  const { orgId } = useOrg();
  return (
    <div className="space-y-1.5 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Version {s.version}</span>
        <span>{formatDateTime(s.submittedAt ?? s.createdAt)}</span>
        {showStatus && <SubmissionBadge status={s.status} />}
        {s.score != null && <Badge tone="neutral">Score {s.score}</Badge>}
      </div>
      {s.text && <p className="whitespace-pre-wrap">{s.text}</p>}
      {s.linkUrl && <a href={s.linkUrl} target="_blank" rel="noreferrer noopener" className="block truncate text-primary hover:underline">{s.linkUrl}</a>}
      {s.file && (
        <Button size="sm" variant="outline" onClick={() => files.download(`/orgs/${orgId}/files/${s.file!.id}/download`, s.file!.originalName).catch((e) => toast.error(errorMessage(e)))}>
          <LuDownload /> {s.file.originalName}
        </Button>
      )}
      {s.feedback && <div className="rounded-md bg-muted/60 px-2.5 py-1.5 text-[13px]"><span className="font-medium">Reviewer feedback: </span>{s.feedback}</div>}
    </div>
  );
}

/** Write-up / link / optional PDF. The PDF is attached after the submission is created. */
export function SubmitWorkDialog({ open, onOpenChange, title, instructions, submit, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; instructions?: string | null; submit: (body: { text: string | null; linkUrl: string | null }) => Promise<{ id: string }>; onDone: () => void }) {
  const { orgId } = useOrg();
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() && !link.trim()) return setErrors({ text: 'Add a write-up or a link' });
    if (file && file.size > 10 * 1024 * 1024) return setErrors({ file: 'The PDF must be 10 MB or smaller' });
    setBusy(true);
    try {
      const sub = await submit({ text: text.trim() || null, linkUrl: link.trim() || null });
      if (file) {
        try {
          await files.upload(`/orgs/${orgId}/learning/submissions/${sub.id}/file`, file, 'PUT');
        } catch (err) {
          toast.error(`Submitted, but the PDF upload failed: ${errorMessage(err)}`);
        }
      }
      toast.success('Submitted for review');
      setText('');
      setLink('');
      setFile(null);
      onOpenChange(false);
      onDone();
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <form onSubmit={go} noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {instructions && <DialogDescription className="whitespace-pre-wrap">{instructions}</DialogDescription>}
          </DialogHeader>
          <DialogBody className="space-y-4">
            <Field label="Write-up" htmlFor="sub-text" error={errors.text}>
              <Textarea id="sub-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} />
            </Field>
            <Field label="Link" htmlFor="sub-link" error={errors.linkUrl} hint="e.g. a GitHub repository or a shared document">
              <Input id="sub-link" type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
            </Field>
            <Field label="PDF (optional)" htmlFor="sub-file" error={errors.file} hint="Up to 10 MB. Only reviewers and you can open it.">
              <Input id="sub-file" type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>Submit</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const TARGET_LABEL: Record<TargetType, string> = { INDIVIDUAL: 'Individual students', DEPARTMENT: 'Departments', BATCH: 'Batches', GROUP: 'Student groups', PATH: 'Students enrolled in a programme' };

/**
 * Choose who to assign/enrol. Whatever is picked is intersected with the caller's scope on the
 * server, so a department-scoped coordinator only ever reaches their own students.
 */
export function TargetPicker({ types, value, onChange }: { types: TargetType[]; value: { type: TargetType; refIds: string[] }; onChange: (v: { type: TargetType; refIds: string[] }) => void }) {
  const { orgId, canAny } = useOrg();
  const depts = useDepartments();
  const batches = useBatches();
  const groups = useQuery({ queryKey: ['org', orgId, 'learning-groups'], queryFn: () => api.get<StudentGroup[]>(`/orgs/${orgId}/learning/groups`), enabled: value.type === 'GROUP' });
  const paths = useQuery({ queryKey: ['org', orgId, 'learning-paths', 'published-all'], queryFn: () => api.get<Paged<PathListItem>>(`/orgs/${orgId}/learning/paths`, { status: 'PUBLISHED', pageSize: 100 }).then((r) => r.items), enabled: value.type === 'PATH' });
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const canSearch = canAny('student.profile.read');
  const students = useQuery({ queryKey: ['org', orgId, 'students', 'picker', q], queryFn: () => api.get<Paged<StudentRow>>(`/orgs/${orgId}/students`, { q, pageSize: 10 }), enabled: value.type === 'INDIVIDUAL' && canSearch && q.length >= 2 });
  const toggle = (id: string, label?: string) => {
    const has = value.refIds.includes(id);
    if (label) setPicked((p) => ({ ...p, [id]: label }));
    onChange({ ...value, refIds: has ? value.refIds.filter((x) => x !== id) : [...value.refIds, id] });
  };
  const options: { id: string; label: string; hint?: string }[] =
    value.type === 'DEPARTMENT' ? (depts.data ?? []).map((d) => ({ id: d.id, label: d.name, hint: d.code }))
      : value.type === 'BATCH' ? (batches.data ?? []).map((b) => ({ id: b.id, label: b.name, hint: b.department?.code }))
        : value.type === 'GROUP' ? (groups.data ?? []).map((g) => ({ id: g.id, label: g.name, hint: `${g.membersInMyScope} in your scope` }))
          : value.type === 'PATH' ? (paths.data ?? []).map((p) => ({ id: p.id, label: p.title, hint: p.enrolledCount != null ? `${p.enrolledCount} enrolled` : undefined }))
            : [];
  return (
    <div className="space-y-3">
      <Field label="Assign to" htmlFor="target-type">
        <Select id="target-type" value={value.type} onChange={(e) => onChange({ type: e.target.value as TargetType, refIds: [] })}>
          {types.map((t) => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}
        </Select>
      </Field>
      {value.type === 'INDIVIDUAL' ? (
        <div className="space-y-2">
          {!canSearch ? <p className="text-sm text-muted-foreground">You need permission to view student profiles to pick individual students.</p> : <SearchInput value={q} onChange={setQ} placeholder="Search students by name, email or ID (2+ characters)" />}
          {value.refIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.refIds.map((id) => (
                <Badge key={id} tone="primary" className="gap-1">{picked[id] ?? 'Student'}<button type="button" aria-label="Remove" onClick={() => toggle(id)} className="cursor-pointer"><LuX className="size-3" /></button></Badge>
              ))}
            </div>
          )}
          {q.length >= 2 && (
            <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
              {students.isLoading ? <p className="p-3 text-sm text-muted-foreground">Searching…</p> : !students.data?.items.length ? <p className="p-3 text-sm text-muted-foreground">No students found in your scope.</p> : students.data.items.map((s) => (
                <label key={s.membershipId} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted/50">
                  <input type="checkbox" className="size-4" checked={value.refIds.includes(s.membershipId)} onChange={() => toggle(s.membershipId, s.fullName)} />
                  <span className="min-w-0 flex-1 truncate">{s.fullName}</span>
                  <span className="text-xs text-muted-foreground">{[s.studentId, s.department?.code, s.batch?.name].filter(Boolean).join(' · ')}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
          {!options.length ? (
            <p className="p-3 text-sm text-muted-foreground">{value.type === 'GROUP' ? 'No student groups yet. Create one under Student groups.' : value.type === 'PATH' ? 'No published programmes yet.' : 'Nothing to choose from — add departments and batches under Academic structure.'}</p>
          ) : options.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted/50">
              <input type="checkbox" className="size-4" checked={value.refIds.includes(o.id)} onChange={() => toggle(o.id)} />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
            </label>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Only active students within your own scope are included, whatever you select.</p>
    </div>
  );
}

/** Department / batch audience checkboxes (empty = everyone). */
export function AudiencePicker({ departmentIds, batchIds, onChange }: { departmentIds: string[]; batchIds: string[]; onChange: (v: { departmentIds: string[]; batchIds: string[] }) => void }) {
  const depts = useDepartments();
  const batches = useBatches();
  const flip = (arr: string[], id: string) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1.5 text-sm font-medium">Departments</div>
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2">
          {(depts.data ?? []).length === 0 ? <p className="text-xs text-muted-foreground">No departments</p> : depts.data!.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={departmentIds.includes(d.id)} onChange={() => onChange({ departmentIds: flip(departmentIds, d.id), batchIds })} />{d.name}</label>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-sm font-medium">Batches</div>
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2">
          {(batches.data ?? []).length === 0 ? <p className="text-xs text-muted-foreground">No batches</p> : batches.data!.map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={batchIds.includes(b.id)} onChange={() => onChange({ departmentIds, batchIds: flip(batchIds, b.id) })} />{b.name}</label>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">Leave both empty to make it available to every student.</p>
    </div>
  );
}

export function dueLabel(dueAt: string | null | undefined) {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  const overdue = d.getTime() < Date.now();
  return <span className={cn('text-xs', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>{overdue ? 'Overdue · ' : 'Due '}{formatDateTime(dueAt)}</span>;
}
