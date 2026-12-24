/** Students still looking for a job who have gone quiet or keep getting stuck, so someone can talk to them in time. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuMessageSquare, LuUserCheck } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, timeAgo } from '@/lib/utils';
import type { Paged } from '@/types/api';
import { RequirePerm, useBatches, useDepartments } from '../organization/shared';

interface Row { membershipId: string; fullName: string; studentId: string | null; department: string | null; batch: string | null; cgpa: number | null; cgpaScale: number | null; applications: number; roundOneExits: number; missedRounds: number; lastSeen: string | null; mentor: string | null; signals: string[] }
type Data = Paged<Row> & { season: string | null; notPlaced: number; counts: Record<string, number>; labels: Record<string, string> };

export function AtRiskPage() {
  return <RequirePerm perm="student.profile.read"><AtRisk /></RequirePerm>;
}

function AtRisk() {
  const { orgId, path, can } = useOrg();
  const depts = useDepartments();
  const batches = useBatches();
  const [signal, setSignal] = useState('');
  const [departmentId, setDepartment] = useState('');
  const [batchId, setBatch] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);
  const reset = () => { setPage(1); setPicked([]); };
  const q = useQuery({ queryKey: ['org', orgId, 'at-risk', { signal, departmentId, batchId, page }], queryFn: () => api.get<Data>(`/orgs/${orgId}/placements/at-risk`, { signal, departmentId, batchId, page }), placeholderData: keepPreviousData });
  const rows = q.data?.items ?? [];
  const write = can('announcement.create');
  const all = rows.length > 0 && rows.every((r) => picked.includes(r.membershipId));
  return (
    <>
      <PageHeader title="Students to check on" description={q.data ? `${q.data.notPlaced} student${q.data.notPlaced === 1 ? '' : 's'} ${q.data.season ? `in ${q.data.season} ` : ''}still looking for a job. Listed here are those with a reason to talk to them.` : 'Students still looking for a job who may need help.'} />
      {q.data && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Reason">
          {[['', 'Any reason'], ...Object.entries(q.data.labels)].map(([k, label]) => <button key={k} type="button" aria-pressed={signal === k} onClick={() => { setSignal(k!); reset(); }} className={cn('cursor-pointer rounded-lg border bg-card px-3 py-2 text-left text-sm', signal === k && 'border-primary bg-primary/10 text-primary')}>{label}{k && <span className="ml-2 font-semibold tabular">{q.data.counts[k] ?? 0}</span>}</button>)}
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <Select className="h-9 w-full sm:w-48" aria-label="Department" value={departmentId} onChange={(e) => { setDepartment(e.target.value); reset(); }}><option value="">All departments</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</Select>
          <Select className="h-9 w-full sm:w-48" aria-label="Batch" value={batchId} onChange={(e) => { setBatch(e.target.value); reset(); }}><option value="">All batches</option>{batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
          {write && <Button size="sm" className="sm:ml-auto" disabled={!picked.length} onClick={() => setWriting(true)}><LuMessageSquare /> Send a note{picked.length ? ` to ${picked.length}` : ''}</Button>}
        </div>
        {q.isLoading ? <TableSkeleton rows={8} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !rows.length ? <EmptyState icon={<LuUserCheck />} title="Nobody here" description="No student matches this reason." /> : (
          <>
            <Table stack>
              <THead><TR>{write && <TH className="w-8"><input type="checkbox" className="size-4" aria-label="Select all on this page" checked={all} onChange={() => setPicked(all ? [] : rows.map((r) => r.membershipId))} /></TH>}<TH>Student</TH><TH>CGPA</TH><TH>Applied to</TH><TH>Last here</TH><TH>Mentor</TH><TH>Why</TH></TR></THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.membershipId}>
                    {write && <TD><input type="checkbox" className="size-4" aria-label={`Select ${r.fullName}`} checked={picked.includes(r.membershipId)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.membershipId] : picked.filter((x) => x !== r.membershipId))} /></TD>}
                    <TD><Link to={path(`/students/${r.membershipId}`)} className="font-medium hover:underline">{r.fullName}</Link><div className="text-xs text-muted-foreground">{[r.studentId, r.department, r.batch].filter(Boolean).join(' · ')}</div></TD>
                    <TD className="tabular">{r.cgpa != null ? `${r.cgpa}/${r.cgpaScale ?? 10}` : '—'}</TD>
                    <TD className="tabular">{r.applications} drive{r.applications === 1 ? '' : 's'}</TD>
                    <TD className="text-sm">{r.lastSeen ? timeAgo(r.lastSeen) : 'Never'}</TD>
                    <TD className="text-sm">{r.mentor ?? '—'}</TD>
                    <TD><div className="flex flex-wrap gap-1">{r.signals.map((s) => <Badge key={s} tone="warning">{q.data!.labels[s]}</Badge>)}</div></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={q.data!.page} totalPages={q.data!.totalPages} total={q.data!.total} onPage={(p) => { setPage(p); setPicked([]); }} />
          </>
        )}
      </Card>
      {writing && <NoteDialog ids={picked} onClose={() => setWriting(false)} onSent={() => setPicked([])} />}
    </>
  );
}

function NoteDialog({ ids, onClose, onSent }: { ids: string[]; onClose: () => void; onSent: () => void }) {
  const { orgId } = useOrg();
  const [message, setMessage] = useState('');
  const send = useMutation({ mutationFn: () => api.post<{ sent: number }>(`/orgs/${orgId}/placements/at-risk/note`, { membershipIds: ids, message: message.trim() }), onSuccess: (r) => { toast.success(`Sent to ${r.sent} student${r.sent === 1 ? '' : 's'}`); onSent(); onClose(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Note to {ids.length} student{ids.length === 1 ? '' : 's'}</DialogTitle><DialogDescription>Each gets it privately as a notification, linked to their placement plan. It doesn’t say why they were picked.</DialogDescription></DialogHeader>
        <DialogBody><Field label="Message" htmlFor="nt-msg" required><Textarea id="nt-msg" rows={4} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Please drop by the placement office this week. We can go through your résumé together." /></Field></DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={send.isPending} disabled={message.trim().length < 10} onClick={() => send.mutate()}>Send note</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
