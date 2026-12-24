/** Offers students got on their own: the student sends the letter, staff check it, then it becomes a normal offer. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload, LuFileUp, LuPencil, LuTrash2, LuTrophy } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { CompanyListItem } from '@/types/placements';
import { FormFields, toFormValues, toPayload, type FieldDef } from '../students/form';
import { bondFieldDefs, bondFromPayload, bondInitial, bondLine, type Bond } from './Bond';
import { formatCtc } from './common';

interface Report extends Bond {
  id: string; companyName: string; title: string; kind: 'JOB' | 'INTERNSHIP'; ctcLpa: number | null; stipendMonthly: number | null; location: string | null; joiningDate: string | null;
  letterFileId: string | null; status: 'NEEDS_LETTER' | 'PENDING' | 'APPROVED' | 'REJECTED'; reviewNote: string | null; createdAt: string; updatedAt: string;
}
interface StaffReport extends Report {
  student: { name: string; studentId: string | null; department: string | null };
  holds: { company: string; title: string; status: string }[];
  matches: { id: string; name: string; exact: boolean }[];
}

const letterOf = (orgId: string, id: string) => files.download(`/orgs/${orgId}/files/${id}/download`, 'offer-letter.pdf').catch((e) => toast.error(errorMessage(e)));
const summary = (r: Report) => [formatCtc(r.ctcLpa, null, r.stipendMonthly), r.location, r.joiningDate && `joining ${formatDate(r.joiningDate)}`].filter(Boolean).join(' · ');

// ───────────────────────── Student ─────────────────────────

const STATUS = { NEEDS_LETTER: ['Add the letter to send it', 'warning'], PENDING: ['Being checked', 'primary'], REJECTED: ['Needs a change', 'danger'], APPROVED: ['Recorded', 'success'] } as const;
const FIELDS: FieldDef[] = [
  { name: 'companyName', label: 'Company', type: 'text', required: true },
  { name: 'title', label: 'Role', type: 'text', required: true },
  { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'JOB', label: 'Job' }, { value: 'INTERNSHIP', label: 'Internship' }] },
  { name: 'ctcLpa', label: 'CTC (LPA)', type: 'number', step: '0.01', min: 0 },
  { name: 'stipendMonthly', label: 'Monthly stipend (₹)', type: 'number', min: 0 },
  { name: 'location', label: 'Location', type: 'text' },
  { name: 'joiningDate', label: 'Joining date', type: 'date' },
  ...bondFieldDefs(),
];

export function MyOfferReports() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'my-offer-reports'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ items: Report[] }>(`/orgs/${orgId}/my-offer-reports`).then((r) => r.items) });
  const [editing, setEditing] = useState<Report | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const send = useMutation({ mutationFn: (v: { id: string; file: File }) => files.upload(`/orgs/${orgId}/my-offer-reports/${v.id}/letter`, v.file, 'PUT'), onSuccess: () => toast.success('Sent to the placement office'), onError: (e) => toast.error(errorMessage(e)), onSettled: refresh });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/my-offer-reports/${id}`), onSuccess: () => { toast.success('Removed'); setRemoving(null); }, onError: (e) => toast.error(errorMessage(e)), onSettled: refresh });
  if (q.error) return <Card className="mb-5"><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  if (!q.data?.length) return null;
  return (
    <section className="mb-6" aria-label="Offers you reported">
      <h2 className="mb-2 font-semibold">Offers you reported</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {q.data.map((r) => (
          <Card key={r.id} className="p-4">
            <div className="flex items-start justify-between gap-2"><div><div className="font-semibold">{r.title}{r.kind === 'INTERNSHIP' && <Badge className="ml-2">Internship</Badge>}</div><div className="text-sm text-muted-foreground">{r.companyName}</div></div><Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge></div>
            <p className="mt-2 text-sm">{summary(r)}</p>
            {bondLine(r) && <p className="text-sm text-muted-foreground">{bondLine(r)}</p>}
            {r.status === 'REJECTED' && r.reviewNote && <p className="mt-2 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-sm">The placement office says: {r.reviewNote}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {r.letterFileId && <Button size="sm" variant="outline" onClick={() => letterOf(orgId, r.letterFileId!)}><LuDownload /> Letter</Button>}
              <Button size="sm" variant={r.letterFileId ? 'outline' : 'default'} asChild><label className="cursor-pointer"><LuFileUp /> {r.letterFileId ? 'Replace letter' : 'Add letter (PDF)'}<input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) send.mutate({ id: r.id, file }); }} /></label></Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(r)}><LuPencil /> Edit</Button>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(r.id)}><LuTrash2 /> Remove</Button>
            </div>
          </Card>
        ))}
      </div>
      {editing && <ReportOfferDialog initial={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Remove this offer?" description="The details and the letter are deleted." destructive confirmLabel="Remove" loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} />
    </section>
  );
}

export function ReportOfferDialog({ initial, onClose }: { initial?: Report; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [values, setValues] = useState(() => toFormValues(FIELDS, initial ? { ...initial, ...bondInitial(initial) } : { kind: 'JOB' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing: Record<string, string> = Object.fromEntries(FIELDS.filter((f) => f.required && !String(values[f.name] ?? '').trim()).map((f) => [f.name, 'Required']));
    if (!initial && !file) missing.letter = 'Attach the offer letter';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const { bond, rest } = bondFromPayload(toPayload(FIELDS, values));
      const body = { ...rest, ...bond };
      const base = `/orgs/${orgId}/my-offer-reports`;
      if (initial) await api.put(`${base}/${initial.id}`, body);
      else {
        const { id } = await api.post<{ id: string }>(base, body);
        // The details are saved by now, so a failed upload is retried from the card instead of typing it all again.
        try { await files.upload(`${base}/${id}/letter`, file!, 'PUT'); } catch (err) { toast.error(`Your details are saved, but the letter was not: ${errorMessage(err)}`); onClose(); return; }
      }
      toast.success(initial ? 'Saved' : 'Sent to the placement office');
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['org', orgId, 'my-offer-reports'] });
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={submit} noValidate>
          <DialogHeader><DialogTitle>{initial ? 'Edit your offer' : 'Report an offer'}</DialogTitle><DialogDescription>For an offer you got outside campus drives. The placement office checks the letter and records it. After that you accept or decline it here.</DialogDescription></DialogHeader>
          <DialogBody className="max-h-[50vh] sm:max-h-[65vh] space-y-4 overflow-y-auto">
            <FormFields fields={FIELDS} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} idPrefix="report-offer" />
            {!initial && <Field label="Offer letter (PDF, up to 10 MB)" htmlFor="report-letter" required error={errors.letter} hint="Only you and the staff who record offers can open it."><Input id="report-letter" type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          </DialogBody>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>{initial ? 'Save' : 'Send'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Staff ─────────────────────────

type List = Paged<StaffReport> & { waiting: number; canAddCompany: boolean };
export const reportsKey = (orgId: string) => ['org', orgId, 'offer-reports'];

export function useReportsWaiting(enabled: boolean) {
  const { orgId } = useOrg();
  return useQuery({ queryKey: [...reportsKey(orgId), 'count'], queryFn: () => api.get<List>(`/orgs/${orgId}/offer-reports`, { pageSize: 1 }), enabled }).data?.waiting ?? 0;
}

export function ReportedOffers() {
  const { orgId } = useOrg();
  const [status, setStatus] = useState<'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: [...reportsKey(orgId), status, page], queryFn: () => api.get<List>(`/orgs/${orgId}/offer-reports`, { status, page }) });
  return (
    <div className="space-y-4">
      <div className="w-48"><Select className="h-9" aria-label="Show" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }}><option value="PENDING">To check</option><option value="REJECTED">Sent back</option><option value="APPROVED">Recorded</option></Select></div>
      {q.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.error || !q.data ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data.items.length ? <Card><EmptyState icon={<LuTrophy />} title={status === 'PENDING' ? 'Nothing to check' : 'Nothing here'} description={status === 'PENDING' ? 'When a student reports an offer they got on their own, it appears here with the letter.' : undefined} /></Card> : q.data.items.map((r) => <ReportCard key={`${r.id}-${r.updatedAt}`} r={r} canAdd={q.data!.canAddCompany} />)}
      {q.data && q.data.totalPages > 1 && <Card><Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} /></Card>}
    </div>
  );
}

function ReportCard({ r, canAdd }: { r: StaffReport; canAdd: boolean }) {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const exact = r.matches.find((m) => m.exact);
  const [company, setCompany] = useState(exact?.id ?? '');
  const [find, setFind] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const found = useQuery({ queryKey: ['org', orgId, 'companies', 'picker', find], queryFn: () => api.get<Paged<CompanyListItem>>(`/orgs/${orgId}/companies`, { q: find, pageSize: 20 }), enabled: r.status === 'PENDING' && can('company.read') && find.length >= 2 });
  const options = [...r.matches, ...(found.data?.items ?? []).filter((c) => !r.matches.some((m) => m.id === c.id)).map((c) => ({ id: c.id, name: c.name }))];
  const review = useMutation({
    mutationFn: (v: { decision: 'APPROVE' | 'REJECT' }) => api.post(`/orgs/${orgId}/offer-reports/${r.id}/review`, { decision: v.decision, seen: r.updatedAt, ...(v.decision === 'APPROVE' ? { companyId: company === 'new' ? null : company } : { note: note?.trim() }) }),
    onSuccess: (_d, v) => { toast.success(v.decision === 'APPROVE' ? 'Offer recorded. The student can accept it now.' : 'Sent back to the student'); setNote(null); },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => ['offer-reports', 'offers', 'placement-stats', 'companies'].forEach((k) => qc.invalidateQueries({ queryKey: ['org', orgId, k] })),
  });
  const id = `rep-${r.id}`;
  return (
    <Card>
      <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{r.student.name}{r.kind === 'INTERNSHIP' && <Badge>Internship</Badge>}</CardTitle><CardDescription>{[r.student.studentId, r.student.department, `sent ${formatDate(r.updatedAt)}`].filter(Boolean).join(' · ')}</CardDescription></CardHeader>
      <CardContent className="space-y-3 pt-0 text-sm">
        <div><div className="font-medium">{r.title}, {r.companyName}</div><div className="text-muted-foreground">{summary(r)}</div></div>
        <p><span className="font-medium">Bond: </span>{bondLine(r) ?? 'the student did not say'}{r.bondNote ? `. ${r.bondNote}` : ''}</p>
        {r.holds.length > 0 && r.status === 'PENDING' && <p className="rounded-md border border-warning/35 bg-warning/10 px-3 py-2">Already has: {r.holds.map((h) => `${h.company}, ${h.title} (${humanize(h.status).toLowerCase()})`).join('; ')}. Make sure this isn’t the same offer.</p>}
        {r.status === 'REJECTED' && <p>Sent back: {r.reviewNote}</p>}
        {r.letterFileId && <Button size="sm" variant="outline" onClick={() => letterOf(orgId, r.letterFileId!)}><LuDownload /> Read the letter</Button>}
        {r.status === 'PENDING' && (
          <div className="grid items-end gap-3 border-t pt-3 sm:grid-cols-2">
            <Field label="Company on your list" htmlFor={id}>
              <Select id={id} value={company} onChange={(e) => setCompany(e.target.value)}>
                <option value="">Choose…</option>
                {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                {canAdd && !exact && <option value="new">Add “{r.companyName}” as a new company</option>}
              </Select>
            </Field>
            {can('company.read') && <SearchInput value={find} onChange={setFind} placeholder="Find another company" />}
            <div className="flex flex-wrap gap-2 sm:col-span-2"><Button size="sm" disabled={!company} loading={review.isPending && note === null} onClick={() => review.mutate({ decision: 'APPROVE' })}>Record offer</Button><Button size="sm" variant="outline" onClick={() => setNote('')}>Send back</Button></div>
          </div>
        )}
      </CardContent>
      <Dialog open={note !== null} onOpenChange={(o) => !o && setNote(null)}>
        <DialogContent><DialogHeader><DialogTitle>Send back to {r.student.name}</DialogTitle><DialogDescription>They read this, fix it and send it again.</DialogDescription></DialogHeader><DialogBody><Field label="What is wrong?" htmlFor={`${id}-note`} required><Textarea id={`${id}-note`} rows={3} maxLength={500} value={note ?? ''} onChange={(e) => setNote(e.target.value)} /></Field></DialogBody><DialogFooter><Button variant="outline" onClick={() => setNote(null)}>Cancel</Button><Button disabled={(note?.trim().length ?? 0) < 5} loading={review.isPending} onClick={() => review.mutate({ decision: 'REJECT' })}>Send back</Button></DialogFooter></DialogContent>
      </Dialog>
    </Card>
  );
}
