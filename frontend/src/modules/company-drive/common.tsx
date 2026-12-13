import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge } from '@/components/ui/primitives';
import { formatDateTime } from '@/lib/utils';

export type UpdateKind = 'GENERAL' | 'SCHEDULE' | 'VENUE' | 'DOCUMENTS' | 'DELAY';
export interface DriveUpdate {
  id: string; kind: UpdateKind; title: string; body: string; stageId: string | null;
  status: 'PENDING' | 'PUBLISHED' | 'REJECTED' | 'WITHDRAWN'; authorKind: 'STAFF' | 'RECRUITER'; authorName: string;
  decisionNote: string | null; createdAt: string; publishedAt: string | null; recipientCount: number;
}
export interface UpdateInput { kind: UpdateKind; title: string; body: string; stageId: string | null }

export const KIND_LABEL: Record<UpdateKind, string> = { GENERAL: 'General', SCHEDULE: 'Schedule', VENUE: 'Venue', DOCUMENTS: 'Documents', DELAY: 'Delay' };
const STATUS = { PENDING: ['warning', 'Waiting for approval'], PUBLISHED: ['success', 'Sent'], REJECTED: ['danger', 'Not sent'], WITHDRAWN: ['neutral', 'Withdrawn'] } as const;

export function UpdateComposer({ stages, busy, submitLabel, hint, onSubmit }: {
  stages: { id: string; name: string }[]; busy: boolean; submitLabel: string; hint: string;
  onSubmit: (v: UpdateInput, reset: () => void) => void;
}) {
  const empty: UpdateInput = { kind: 'GENERAL', title: '', body: '', stageId: null };
  const [f, setF] = useState<UpdateInput>(empty);
  const ready = f.title.trim().length >= 3 && f.body.trim().length >= 3;
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready) onSubmit(f, () => setF(empty)); };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Type" htmlFor="u-kind">
          <Select id="u-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as UpdateKind })}>
            {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Who gets it" htmlFor="u-stage">
          <Select id="u-stage" value={f.stageId ?? ''} onChange={(e) => setF({ ...f, stageId: e.target.value || null })}>
            <option value="">Everyone still in the drive</option>
            {stages.map((s) => <option key={s.id} value={s.id}>Only those at: {s.name}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Title" htmlFor="u-title"><Input id="u-title" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Message" htmlFor="u-body" hint={hint}><Textarea id="u-body" rows={3} maxLength={2000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      <Button type="submit" disabled={!ready} loading={busy}>{submitLabel}</Button>
    </form>
  );
}

export function UpdateList({ updates, actions }: { updates: DriveUpdate[]; actions?: (u: DriveUpdate) => React.ReactNode }) {
  if (!updates.length) return <p className="text-sm text-muted-foreground">No updates yet.</p>;
  return (
    <ul className="divide-y">
      {updates.map((u) => (
        <li key={u.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{u.title}</span>
            <Badge tone="neutral">{KIND_LABEL[u.kind]}</Badge>
            <Badge tone={STATUS[u.status][0]}>{STATUS[u.status][1]}</Badge>
          </div>
          <p className="whitespace-pre-line text-sm">{u.body}</p>
          <p className="text-xs text-muted-foreground">
            {u.authorName} · {formatDateTime(u.publishedAt ?? u.createdAt)}
            {u.status === 'PUBLISHED' && ` · sent to ${u.recipientCount} student${u.recipientCount === 1 ? '' : 's'}`}
            {u.decisionNote && ` · ${u.decisionNote}`}
          </p>
          {actions?.(u)}
        </li>
      ))}
    </ul>
  );
}
