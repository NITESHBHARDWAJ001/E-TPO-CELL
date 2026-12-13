import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuSparkles } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { humanize } from '@/lib/utils';
import type { AiStatus, DraftQuestion } from '@/types/interviews';

/** Whether AI is configured and how much of the person's daily allowance is left. */
export function useAiStatus() {
  const { orgId } = useOrg();
  return useQuery({ queryKey: ['org', orgId, 'ai-status'], queryFn: () => api.get<AiStatus>(`/orgs/${orgId}/ai/status`), staleTime: 60_000 });
}

const TYPES: Record<string, string> = { MCQ_SINGLE: 'Multiple choice (one answer)', MCQ_MULTI: 'Multiple choice (several answers)', NUMERIC: 'Numeric', SHORT_TEXT: 'Short text', CODING: 'Coding' };

/** Staff describe what they need; the AI returns drafts they pick from. Nothing is saved until they add it. */
export function GenerateQuestionsDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const { orgId } = useOrg();
  const status = useAiStatus();
  const [f, setF] = useState({ topic: '', category: '', type: 'MCQ_SINGLE', difficulty: 'MEDIUM', count: '5', notes: '' });
  const [drafts, setDrafts] = useState<DraftQuestion[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [info, setInfo] = useState<{ rejected: number; notice: string } | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));

  const generate = useMutation({
    mutationFn: () => api.post<{ drafts: DraftQuestion[]; rejected: number; notice: string }>(`/orgs/${orgId}/ai/questions/generate`, { topic: f.topic.trim(), category: f.category.trim(), type: f.type, difficulty: f.difficulty, count: Number(f.count), notes: f.notes.trim() || undefined }),
    onSuccess: (r) => { setDrafts(r.drafts); setPicked(new Set(r.drafts.map((_, i) => i))); setInfo({ rejected: r.rejected, notice: r.notice }); status.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: async () => {
      const chosen = [...picked].sort().map((i) => drafts![i]!);
      for (const d of chosen) await api.post(`/orgs/${orgId}/questions`, d);
      return chosen.length;
    },
    onSuccess: (n) => { toast.success(`${n} question${n === 1 ? '' : 's'} added. Review each one before using it in a published assessment.`); onSaved(); close(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const close = () => { onOpenChange(false); setDrafts(null); setInfo(null); };
  const unavailable = status.data && !status.data.configured;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><LuSparkles className="size-4" /> Generate questions with AI</DialogTitle>
          <DialogDescription>The AI drafts questions for you to check. Nothing is saved until you add it, and AI-drafted questions must be marked reviewed before an assessment that uses them can be published.</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
          {unavailable ? (
            <p className="rounded-md bg-muted px-3 py-2 text-sm">AI is not configured on this server. Ask your administrator to set an AI provider key.</p>
          ) : !drafts ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Topic" htmlFor="g-topic" required><Input id="g-topic" value={f.topic} onChange={(e) => set('topic', e.target.value)} placeholder="e.g. Binary search trees" maxLength={200} /></Field>
              <Field label="Category" htmlFor="g-cat" required hint="Groups it in the question bank, e.g. Technical, Aptitude."><Input id="g-cat" value={f.category} onChange={(e) => set('category', e.target.value)} maxLength={60} /></Field>
              <Field label="Question type" htmlFor="g-type"><Select id="g-type" value={f.type} onChange={(e) => set('type', e.target.value)}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="Difficulty" htmlFor="g-diff"><Select id="g-diff" value={f.difficulty} onChange={(e) => set('difficulty', e.target.value)}><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></Select></Field>
              <Field label="How many (max 8)" htmlFor="g-count"><Input id="g-count" type="number" min={1} max={8} value={f.count} onChange={(e) => set('count', e.target.value)} className="w-28" /></Field>
              <Field label="Extra guidance (optional)" htmlFor="g-notes" className="sm:col-span-2"><Textarea id="g-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={500} placeholder="e.g. campus-hiring style, avoid recursion" /></Field>
            </div>
          ) : (
            <>
              <p className="text-[13px] text-muted-foreground">{info?.notice}{info && info.rejected > 0 ? ` ${info.rejected} draft${info.rejected === 1 ? ' was' : 's were'} discarded because ${info.rejected === 1 ? 'it was' : 'they were'} invalid or duplicated.` : ''}</p>
              {!drafts.length && <p className="rounded-md bg-muted px-3 py-2 text-sm">No usable questions came back. Try again or adjust the topic.</p>}
              <ul className="space-y-3">
                {drafts.map((d, i) => (
                  <li key={i} className="rounded-lg border p-3">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" className="mt-1" checked={picked.has(i)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2"><Badge tone="primary">AI draft</Badge><Badge tone="neutral">{TYPES[d.type]}</Badge><Badge tone="neutral">{humanize(d.difficulty)}</Badge></div>
                        <div className="whitespace-pre-wrap text-sm font-medium">{d.prompt}</div>
                        {d.options && <ul className="space-y-0.5 text-[13px]">{d.options.map((o, j) => <li key={j} className={o.correct ? 'font-medium text-success' : ''}>{o.correct ? '✓' : '○'} {o.text}</li>)}</ul>}
                        {d.numeric && <div className="text-[13px]">Answer: <span className="font-medium">{d.numeric.value}</span>{d.numeric.tolerance ? ` (±${d.numeric.tolerance})` : ''}</div>}
                        {d.shortText && <div className="text-[13px]">Accepted: <span className="font-medium">{d.shortText.accepted.join(' | ')}</span></div>}
                        {d.coding && <div className="text-[13px]">{d.coding.testCases.length} test cases ({d.coding.testCases.filter((t) => t.hidden).length} hidden) · {d.coding.languages.join(', ')}</div>}
                        {d.explanation && <div className="text-xs text-muted-foreground">Explanation: {d.explanation}</div>}
                      </div>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          {status.data && <span className="mr-auto text-xs text-muted-foreground">{status.data.remainingToday} of {status.data.dailyLimit} AI requests left today</span>}
          <Button variant="outline" onClick={close}>Cancel</Button>
          {drafts ? (
            <>
              <Button variant="outline" onClick={() => setDrafts(null)}>Back</Button>
              <Button loading={save.isPending} disabled={!picked.size} onClick={() => save.mutate()}>Add {picked.size} to question bank</Button>
            </>
          ) : (
            <Button loading={generate.isPending} disabled={Boolean(unavailable) || !f.topic.trim() || !f.category.trim() || !(Number(f.count) >= 1 && Number(f.count) <= 8)} onClick={() => generate.mutate()}>Generate drafts</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks the AI for suggested feedback on one submission; the reviewer edits it and makes the decision. */
export function DraftFeedbackButton({ submissionId, onDraft }: { submissionId: string; onDraft: (text: string) => void }) {
  const { orgId } = useOrg();
  const status = useAiStatus();
  const m = useMutation({
    mutationFn: () => api.post<{ feedback: string }>(`/orgs/${orgId}/ai/submissions/${submissionId}/feedback-draft`),
    onSuccess: (r) => { onDraft(r.feedback); toast.success('AI draft added. Edit it before sending.'); status.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!status.data?.configured) return null;
  return <Button type="button" size="sm" variant="outline" loading={m.isPending} disabled={status.data.remainingToday < 1} onClick={() => m.mutate()}><LuSparkles /> Draft with AI</Button>;
}

interface ProgrammeDraft {
  title: string;
  summary: string;
  description: string;
  category: string;
  modules: { title: string; description?: string; notes: { title: string; text: string }[] }[];
}

/** AI outlines a programme with study notes; creating it makes a DRAFT programme staff then edit and publish. */
export function DraftProgrammeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { orgId, path } = useOrg();
  const nav = useNavigate();
  const status = useAiStatus();
  const [f, setF] = useState({ topic: '', level: 'BEGINNER', modules: '3', notes: '' });
  const [draft, setDraft] = useState<ProgrammeDraft | null>(null);
  const gen = useMutation({
    mutationFn: () => api.post<{ draft: ProgrammeDraft }>(`/orgs/${orgId}/ai/learning/draft`, { topic: f.topic.trim(), level: f.level, modules: Number(f.modules), notes: f.notes.trim() || undefined }),
    onSuccess: (r) => { setDraft(r.draft); status.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const create = useMutation({
    mutationFn: async () => {
      const d = draft!;
      const p = await api.post<{ id: string }>(`/orgs/${orgId}/learning/paths`, { kind: 'COURSE', title: d.title, summary: d.summary, description: d.description, category: d.category, level: f.level });
      for (const m of d.modules) {
        const mod = await api.post<{ id: string }>(`/orgs/${orgId}/learning/paths/${p.id}/modules`, { title: m.title, description: m.description || null });
        for (const n of m.notes) await api.post(`/orgs/${orgId}/learning/paths/${p.id}/modules/${mod.id}/items`, { kind: 'NOTE', title: n.title, body: n.text });
      }
      return p.id;
    },
    onSuccess: (id) => { toast.success('Draft programme created. Review and edit it before publishing.'); onOpenChange(false); setDraft(null); nav(path(`/learning/${id}`)); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unavailable = status.data && !status.data.configured;
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setDraft(null); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><LuSparkles className="size-4" /> Draft a programme with AI</DialogTitle>
          <DialogDescription>The AI outlines modules and study notes. It is saved as a draft that students cannot see until you edit and publish it.</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[65vh] space-y-3 overflow-y-auto">
          {unavailable ? <p className="rounded-md bg-muted px-3 py-2 text-sm">AI is not configured on this server.</p> : !draft ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Topic" htmlFor="dp-topic" required><Input id="dp-topic" value={f.topic} onChange={(e) => setF((s) => ({ ...s, topic: e.target.value }))} maxLength={200} placeholder="e.g. SQL for interviews" /></Field>
              <Field label="Level" htmlFor="dp-level"><Select id="dp-level" value={f.level} onChange={(e) => setF((s) => ({ ...s, level: e.target.value }))}><option value="BEGINNER">Beginner</option><option value="INTERMEDIATE">Intermediate</option><option value="ADVANCED">Advanced</option></Select></Field>
              <Field label="Modules (1–6)" htmlFor="dp-mods"><Input id="dp-mods" type="number" min={1} max={6} value={f.modules} onChange={(e) => setF((s) => ({ ...s, modules: e.target.value }))} className="w-28" /></Field>
              <Field label="Extra guidance (optional)" htmlFor="dp-notes"><Textarea id="dp-notes" rows={2} value={f.notes} onChange={(e) => setF((s) => ({ ...s, notes: e.target.value }))} maxLength={500} /></Field>
            </div>
          ) : (
            <>
              <div><div className="text-base font-semibold">{draft.title}</div><p className="text-[13px] text-muted-foreground">{draft.summary}</p></div>
              {draft.modules.map((m, i) => (
                <div key={i} className="rounded-lg border p-3"><div className="text-sm font-semibold">{i + 1}. {m.title}</div>{m.notes.map((n, j) => <div key={j} className="mt-2"><div className="text-[13px] font-medium">{n.title}</div><p className="whitespace-pre-wrap text-xs text-muted-foreground">{n.text}</p></div>)}</div>
              ))}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => { onOpenChange(false); setDraft(null); }}>Cancel</Button>
          {draft ? <><Button variant="outline" onClick={() => setDraft(null)}>Back</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Create draft programme</Button></> : <Button loading={gen.isPending} disabled={Boolean(unavailable) || !f.topic.trim() || !(Number(f.modules) >= 1 && Number(f.modules) <= 6)} onClick={() => gen.mutate()}>Generate outline</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
