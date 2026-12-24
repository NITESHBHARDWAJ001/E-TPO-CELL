/** What the placement office does with a drive's applicants besides recording results: lists, résumés, corrections, rechecks. */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload, LuFileArchive } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { Badge } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { ErrorState } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import type { ApplicationRow, DriveDetail } from '@/types/placements';

const COLUMNS: [string, string][] = [
  ['name', 'Name'], ['studentId', 'Roll number'], ['department', 'Department'], ['batch', 'Batch'], ['graduationYear', 'Graduation year'], ['email', 'Email'], ['phone', 'Phone'], ['gender', 'Gender'],
  ['cgpa', 'CGPA'], ['tenth', '10th %'], ['twelfth', '12th %'], ['diploma', 'Diploma %'], ['backlogs', 'Active backlogs'], ['gap', 'Gap years'], ['marksSource', 'Marks from'], ['skills', 'Skills'], ['linkedin', 'LinkedIn'], ['github', 'GitHub'],
  ['status', 'Status'], ['round', 'Round'], ['appliedOn', 'Applied on'],
];
const DEFAULT = ['name', 'studentId', 'department', 'email', 'phone', 'cgpa', 'tenth', 'twelfth', 'backlogs', 'status', 'round'];
const memory = (orgId: string) => `etpo-export-columns:${orgId}`;
const remembered = (orgId: string): string[] => {
  try { const v = JSON.parse(localStorage.getItem(memory(orgId)) ?? 'null'); return Array.isArray(v) && v.length ? COLUMNS.map(([k]) => k).filter((k) => v.includes(k)) : DEFAULT; } catch { return DEFAULT; }
};

export function ExportDialog({ d, stageId, onClose }: { d: DriveDetail; stageId: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const [cols, setCols] = useState<string[]>(() => remembered(orgId));
  const [stage, setStage] = useState(stageId);
  const [status, setStatus] = useState('ACTIVE');
  const [scores, setScores] = useState(false);
  const [busy, setBusy] = useState('');
  const get = async (what: 'xlsx' | 'csv' | 'zip') => {
    setBusy(what);
    try {
      const pick = { status, ...(stage && { stageId: stage }) };
      if (what === 'zip') await files.download(`/orgs/${orgId}/drives/${d.id}/applicants/resumes.zip?${new URLSearchParams(pick)}`, 'resumes.zip');
      else {
        try { localStorage.setItem(memory(orgId), JSON.stringify(cols)); } catch { /* private mode */ }
        await files.download(`/orgs/${orgId}/drives/${d.id}/applicants/export?${new URLSearchParams({ ...pick, format: what, columns: cols.join(','), scores: String(scores) })}`, `applicants.${what}`);
      }
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Download applicants</DialogTitle><DialogDescription>The list the company asked for, or everyone’s résumés in one ZIP. Downloads are noted in the audit log.</DialogDescription></DialogHeader>
        <DialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Who" htmlFor="ex-status"><Select id="ex-status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ACTIVE">Still in the process</option><option value="SELECTED">Selected</option><option value="REJECTED">Not selected</option><option value="WITHDRAWN">Withdrew</option><option value="ALL">Everyone</option></Select></Field>
            <Field label="Now at" htmlFor="ex-stage"><Select id="ex-stage" value={stage} onChange={(e) => setStage(e.target.value)}><option value="">Any round</option>{d.stages.map((s, i) => <option key={s.id} value={s.id}>Round {i + 1}: {s.name}</option>)}</Select></Field>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Columns</legend>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
              {COLUMNS.map(([k, label]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={cols.includes(k)} onChange={(e) => setCols(e.target.checked ? COLUMNS.map(([c]) => c).filter((c) => c === k || cols.includes(c)) : cols.filter((c) => c !== k))} /> {label}</label>)}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={scores} onChange={(e) => setScores(e.target.checked)} /> Add each round’s result and score</label>
        </DialogBody>
        <DialogFooter className="flex-wrap">
          <Button variant="outline" className="sm:mr-auto" loading={busy === 'zip'} disabled={Boolean(busy)} onClick={() => get('zip')}><LuFileArchive /> Résumés (ZIP)</Button>
          <Button variant="outline" loading={busy === 'csv'} disabled={Boolean(busy) || !cols.length} onClick={() => get('csv')}>CSV</Button>
          <Button loading={busy === 'xlsx'} disabled={Boolean(busy) || !cols.length} onClick={() => get('xlsx')}><LuDownload /> Excel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type Change = { kind: 'correct'; row: ApplicationRow; stageId: string } | { kind: 'remove'; ids: string[] } | { kind: 'reinstate'; row: ApplicationRow };

/** Every one of these is seen by the student and kept in the audit log, so each asks for a reason. */
export function ChangeDialog({ d, change, onClose, onDone }: { d: DriveDetail; change: Change; onClose: () => void; onDone: () => void }) {
  const { orgId } = useOrg();
  const [reason, setReason] = useState('');
  const current = change.kind === 'correct' ? change.row.results.find((r) => r.stageId === change.stageId)?.outcome : undefined;
  const [outcome, setOutcome] = useState<'PASSED' | 'FAILED'>(current === 'PASSED' ? 'FAILED' : 'PASSED');
  const base = `/orgs/${orgId}/drives/${d.id}`;
  const run = useMutation({
    mutationFn: () => {
      const r = reason.trim();
      if (change.kind === 'correct') return api.post(`${base}/stages/${change.stageId}/correct`, { applicationId: change.row.id, outcome, reason: r });
      if (change.kind === 'remove') return api.post(`${base}/applications/remove`, { applicationIds: change.ids, reason: r });
      return api.post(`${base}/applications/${change.row.id}/reinstate`, { reason: r });
    },
    onSuccess: () => { toast.success(change.kind === 'correct' ? 'Result corrected. The student has been told.' : change.kind === 'remove' ? 'Taken out of the drive' : 'Back in the drive'); onDone(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const stage = change.kind === 'correct' ? d.stages.find((s) => s.id === change.stageId) : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{change.kind === 'correct' ? `Correct ${change.row.fullName}’s ${stage?.name} result` : change.kind === 'remove' ? `Take ${change.ids.length} student${change.ids.length === 1 ? '' : 's'} out of this drive` : `Put ${change.row.fullName} back in`}</DialogTitle>
          <DialogDescription>{change.kind === 'correct' ? 'This result is already published. The student moves to where they should be and is told.' : change.kind === 'remove' ? 'They are told, with your reason. You can put them back later.' : 'They return to the round they were in and are told.'}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {change.kind === 'correct' && <Field label="Correct result" htmlFor="ch-out"><Select id="ch-out" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}><option value="PASSED" disabled={current === 'PASSED'}>Passed</option><option value="FAILED" disabled={current === 'FAILED'}>Not selected</option></Select></Field>}
          <Field label="Reason" htmlFor="ch-why" required hint={change.kind === 'remove' ? 'The student reads this.' : 'Kept in the audit log.'}><Textarea id="ch-why" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant={change.kind === 'remove' ? 'destructive' : 'default'} loading={run.isPending} disabled={reason.trim().length < 5} onClick={() => run.mutate()}>{change.kind === 'correct' ? 'Correct result' : change.kind === 'remove' ? 'Take out' : 'Put back'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Marks and offers change after students apply. This lists who no longer meets the rules; the office decides what to do. */
export function RecheckDialog({ d, canRemove, onRemove, onClose }: { d: DriveDetail; canRemove: boolean; onRemove: (ids: string[]) => void; onClose: () => void }) {
  const { orgId } = useOrg();
  const [picked, setPicked] = useState<string[]>([]);
  const q = useQuery({ queryKey: ['org', orgId, 'drive-recheck', d.id], queryFn: () => api.get<{ checked: number; items: { applicationId: string; fullName: string; studentId: string | null; stage: string | null; reasons: string[] }[] }>(`/orgs/${orgId}/drives/${d.id}/recheck`), gcTime: 0, staleTime: 0 });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Check applicants again</DialogTitle><DialogDescription>Compares everyone still in this drive with today’s marks, offers and rules. Nothing changes unless you choose it.</DialogDescription></DialogHeader>
        <DialogBody className="max-h-[60vh] overflow-y-auto">
          {q.isLoading ? <p className="text-sm text-muted-foreground">Checking…</p> : q.error || !q.data ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data.items.length ? <p className="text-sm">{q.data.checked ? `All ${q.data.checked} still meet the rules.` : 'Nobody is in this drive right now.'}</p> : (
            <>
              <p className="mb-3 text-sm">{q.data.items.length} of {q.data.checked} no longer meet the rules.</p>
              <ul className="divide-y rounded-lg border text-sm">
                {q.data.items.map((i) => (
                  <li key={i.applicationId}><label className="flex items-start gap-3 px-3 py-2">
                    {canRemove && <input type="checkbox" className="mt-0.5 size-4" checked={picked.includes(i.applicationId)} onChange={(e) => setPicked(e.target.checked ? [...picked, i.applicationId] : picked.filter((x) => x !== i.applicationId))} />}
                    <span><span className="font-medium">{i.fullName}</span> <span className="text-xs text-muted-foreground">{i.studentId}</span> {i.stage && <Badge>{i.stage}</Badge>}<span className="block text-xs text-destructive">{i.reasons.join('. ')}</span></span>
                  </label></li>
                ))}
              </ul>
            </>
          )}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button>{canRemove && Boolean(q.data?.items.length) && <Button variant="destructive" disabled={!picked.length} onClick={() => onRemove(picked)}>Take {picked.length || ''} out</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
