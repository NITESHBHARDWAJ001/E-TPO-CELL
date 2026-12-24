/** Placement office: approve a company's test, see results and flags, allow a retake. */
import { SearchInput } from '@/components/shared';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDateTime } from '@/lib/utils';
import { flagLabel, flagSummary, photoSummary, type CompanyTest, type TestResult } from './testTypes';

export function OfficeTests({ driveId, canManage }: { driveId: string; canManage: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [who, setWho] = useState('');
  const key = ['org', orgId, 'company-drive', driveId, 'tests'];
  const q = useQuery({ queryKey: [...key, who], placeholderData: (prev) => prev, queryFn: () => api.get<{ items: (CompanyTest & { stageName: string; results: TestResult[]; exemptions: { applicationId: string; reason: string }[]; candidateCount: number; candidates: { applicationId: string; name: string }[] })[] }>(`/orgs/${orgId}/company-drive/drives/${driveId}/tests`, { q: who || undefined }), retry: false });
  const [note, setNote] = useState('');
  const [retaking, setRetaking] = useState<{ testId: string; attemptId: string; name: string } | null>(null);
  const opts = (message: string) => ({ onSuccess: () => { toast.success(message); setNote(''); setRetaking(null); qc.invalidateQueries({ queryKey: key }); }, onError: (e: unknown) => toast.error(errorMessage(e)) });
  const decide = useMutation({ mutationFn: (v: { id: string; approve: boolean }) => api.post(`/orgs/${orgId}/company-drive/tests/${v.id}/decision`, { approve: v.approve, note: note.trim() || undefined }), ...opts('Saved') });
  const retake = useMutation({ mutationFn: (v: { testId: string; attemptId: string }) => api.delete(`/orgs/${orgId}/company-drive/tests/${v.testId}/attempts/${v.attemptId}`), ...opts('The student can take the test again') });
  const [viewing, setViewing] = useState<{ testId: string; attemptId: string; name: string } | null>(null);
  const [reason, setReason] = useState('');
  const excuse = useMutation({ mutationFn: (v: { testId: string; applicationId: string }) => api.put(`/orgs/${orgId}/company-drive/tests/${v.testId}/exemptions`, { applicationId: v.applicationId, reason }), ...opts('This student can take the test without photos') });
  const unexcuse = useMutation({ mutationFn: (v: { testId: string; applicationId: string }) => api.delete(`/orgs/${orgId}/company-drive/tests/${v.testId}/exemptions/${v.applicationId}`), ...opts('Photos are required again') });
  if (!q.data?.items.length) return null;
  return (
    <>
      {q.data.items.map((t) => (
        <Card key={t.id} className="mt-5">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">Company test: {t.title} <Badge tone={t.status === 'APPROVED' ? 'success' : 'warning'}>{t.status === 'APPROVED' ? 'Approved' : 'Needs your approval'}</Badge></CardTitle>
            <CardDescription>{t.stageName} · {t.durationMinutes} minutes · {t.questions.length} questions · {formatDateTime(t.opensAt)} to {formatDateTime(t.closesAt)}. Safeguards: {t.level === 'STANDARD' ? 'Standard (camera and whole-screen photos, face count, leaving the page and copying).' : 'Basic (leaving the page and copying are recorded).'}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <details>
              <summary className="cursor-pointer text-sm font-medium">Read the questions</summary>
              <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
                {t.questions.map((x) => (
                  <li key={x.id}>
                    <span className="whitespace-pre-wrap">{x.prompt}</span>
                    <span className="block text-xs text-muted-foreground">{x.options.length ? x.options.map((o) => (x.answer.optionIds?.includes(o.id) ? `✓ ${o.text}` : o.text)).join(' · ') : `Answer: ${x.answer.value ?? x.answer.accepted?.join(' / ')}`}</span>
                  </li>
                ))}
              </ol>
            </details>
            {t.status === 'SUBMITTED' && canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <Button loading={decide.isPending && decide.variables?.approve} onClick={() => decide.mutate({ id: t.id, approve: true })}>Approve test</Button>
                <Input aria-label="Reason for sending back" className="max-w-xs" placeholder="Reason for sending back" value={note} onChange={(e) => setNote(e.target.value)} />
                <Button variant="outline" disabled={!note.trim()} onClick={() => decide.mutate({ id: t.id, approve: false })}>Send back</Button>
              </div>
            )}
            {t.level === 'STANDARD' && canManage && (t.candidateCount > 0 || who) && (
              <details>
                <summary className="cursor-pointer text-sm font-medium">Supervised alternative (no photos)</summary>
                <Input aria-label="Reason for excusing from photos" className="my-2 max-w-sm" placeholder="Reason, e.g. supervised lab, no camera" value={reason} onChange={(e) => setReason(e.target.value)} />
                <SearchInput value={who} onChange={setWho} placeholder="Find a candidate" className="mb-2 max-w-sm" />
                {t.candidateCount > t.candidates.length && <p className="mb-2 text-xs text-muted-foreground">Showing {t.candidates.length} of {t.candidateCount}. Search by name to find others.</p>}
                <ul className="space-y-1 text-sm">
                  {t.candidates.map((c) => {
                    const done = t.exemptions.find((x) => x.applicationId === c.applicationId);
                    return (
                      <li key={c.applicationId} className="flex items-center justify-between gap-3">
                        <span>{c.name}{done && <span className="text-xs text-muted-foreground"> · excused: {done.reason}</span>}</span>
                        {done
                          ? <Button size="sm" variant="ghost" onClick={() => unexcuse.mutate({ testId: t.id, applicationId: c.applicationId })}>Require photos</Button>
                          : <Button size="sm" variant="outline" disabled={reason.trim().length < 3} onClick={() => excuse.mutate({ testId: t.id, applicationId: c.applicationId })}>Excuse</Button>}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </CardContent>
          {t.results.length > 0 && (
            <Table stack>
              <THead><TR><TH>Student</TH><TH>Score</TH><TH>Flags</TH><TH>Photos</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
              <TBody>{t.results.map((r) => (
                <TR key={r.id}>
                  <TD className="font-medium">{r.name}</TD>
                  <TD className="tabular">{r.percent == null ? 'In progress' : `${r.percent}%`}</TD>
                  <TD className="text-xs">
                    {flagSummary(r.flags)}
                    {r.events.length > 0 && <details><summary className="cursor-pointer text-muted-foreground">Times</summary>{r.events.map((e, i) => <div key={i}>{formatDateTime(e.at)} · {flagLabel(e.kind)}</div>)}</details>}
                  </TD>
                  <TD className="text-xs">
                    {photoSummary(r.photos)}
                    {canManage && r.photos && r.photos.camera + r.photos.screen > 0 && <Button size="sm" variant="ghost" className="mt-1 block" onClick={() => setViewing({ testId: t.id, attemptId: r.id, name: r.name })}>Review</Button>}
                  </TD>
                  <TD className="text-right">{canManage && <Button size="sm" variant="outline" onClick={() => setRetaking({ testId: t.id, attemptId: r.id, name: r.name })}>Allow retake</Button>}</TD>
                </TR>
              ))}</TBody>
            </Table>
          )}
        </Card>
      ))}
      {viewing && <Evidence key={viewing.attemptId} {...viewing} onClose={() => setViewing(null)} />}
      <ConfirmDialog open={Boolean(retaking)} onOpenChange={(o) => !o && setRetaking(null)} title={`Let ${retaking?.name ?? 'this student'} take the test again?`} description="Their current answers, score and flags are removed." confirmLabel="Allow retake" destructive loading={retake.isPending} onConfirm={() => retaking && retake.mutate(retaking)} />
    </>
  );
}

/** Photos of one attempt. Each one is fetched only when asked for, and the server logs it. */
function Evidence({ testId, attemptId, name, onClose }: { testId: string; attemptId: string; name: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const base = `/orgs/${orgId}/company-drive/tests/${testId}/attempts/${attemptId}`;
  const q = useQuery({ queryKey: ['org', orgId, 'evidence', attemptId], queryFn: () => api.get<{ items: { id: string; kind: string; at: string }[]; hold: boolean; retentionDays: number }>(`${base}/photos`), gcTime: 0, refetchOnWindowFocus: false });
  const [shown, setShown] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown.url); }, [shown]);
  const open = (id: string) => files.objectUrl(`${base}/photos/${id}`).then((url) => setShown({ id, url })).catch((e) => toast.error(errorMessage(e)));
  const hold = useMutation({ mutationFn: (value: boolean) => api.put(`${base}/hold`, { hold: value }), onSuccess: () => q.refetch(), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card className="mt-5">
      <CardHeader>
        <CardTitle>Photos: {name}</CardTitle>
        <CardDescription>Opening a photo is logged under your name. {q.data?.hold ? 'Kept until you release the hold.' : `Deleted ${q.data?.retentionDays ?? 90} days after they were taken.`}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        <div className="flex flex-wrap gap-2">
          {q.data && <Button size="sm" variant="outline" loading={hold.isPending} onClick={() => hold.mutate(!q.data.hold)}>{q.data.hold ? 'Release hold' : 'Keep for a dispute'}</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
        <div className="flex flex-wrap gap-1">
          {q.data?.items.map((p) => <Button key={p.id} size="sm" variant={shown?.id === p.id ? 'default' : 'outline'} onClick={() => open(p.id)}>{p.kind === 'CAMERA' ? 'Camera' : 'Screen'} · {formatDateTime(p.at)}</Button>)}
        </div>
        {shown && <img src={shown.url} alt={`Photo from ${name}’s test`} className="max-h-[480px] w-auto max-w-full rounded-md border" />}
      </CardContent>
    </Card>
  );
}
