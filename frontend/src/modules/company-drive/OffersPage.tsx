/** Company console: propose offers for selected candidates and follow their replies. */
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { BondInputs, bondLine, bondProblem, emptyBond, toBond } from '@/modules/placements/Bond';
import { formatCtc, OfferStatusBadge } from '@/modules/placements/common';
import { api, errorMessage, files } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { PROPOSAL_STATUS, type OfferCandidate } from './offerTypes';

export function OffersPage() {
  const { rid = '', driveId = '' } = useParams();
  const base = `/recruiter/${rid}/company-drive/drives/${driveId}/offers`;
  const key = ['recruiter', rid, 'company-drive', driveId, 'offers'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ title: string; candidates: OfferCandidate[] }>(base) });
  const header = (title?: string) => (
    <PageHeader
      eyebrow={<Link to={`/app/recruiter/${rid}/console`} className="hover:underline">Drive console</Link>}
      title={title ? `Offers: ${title}` : 'Offers'}
      description="Propose an offer for each selected candidate. The student sees it only after the placement office records it."
    />
  );
  if (q.isLoading) return <>{header()}<TableSkeleton rows={4} cols={3} /></>;
  if (q.error || !q.data) return <>{header()}<ErrorState error={q.error} onRetry={q.refetch} /></>;
  return (
    <>
      {header(q.data.title)}
      {!q.data.candidates.length
        ? <Card><EmptyState title="No selected candidates yet" description="Candidates appear here once the placement office publishes them as selected." /></Card>
        : <div className="space-y-4">{q.data.candidates.map((c) => <Candidate key={c.applicationId} c={c} base={base} queryKey={key} />)}</div>}
    </>
  );
}

function Candidate({ c, base, queryKey }: { c: OfferCandidate; base: string; queryKey: unknown[] }) {
  const qc = useQueryClient();
  const done = (message: string) => ({ onSuccess: () => { toast.success(message); }, onError: (e: unknown) => toast.error(errorMessage(e)), onSettled: () => qc.invalidateQueries({ queryKey }) });
  const [form, setForm] = useState({ title: '', ctc: '', stipend: '', location: '', joining: '' });
  const [file, setFile] = useState<File | null>(null);
  const [bond, setBond] = useState(emptyBond);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const send = useMutation({
    mutationFn: async () => {
      const { id } = await api.post<{ id: string }>(base, {
        applicationId: c.applicationId,
        title: form.title,
        ctcLpa: form.ctc ? Number(form.ctc) : null,
        stipendMonthly: form.stipend ? Number(form.stipend) : null,
        location: form.location || null,
        joiningDate: form.joining || null,
        ...toBond(bond),
      });
      if (file) await files.upload(`${base}/${id}/letter`, file, 'PUT');
    },
    ...done('Sent to the placement office'),
  });
  const attach = useMutation({ mutationFn: (v: { id: string; file: File }) => files.upload(`${base}/${v.id}/letter`, v.file, 'PUT'), ...done('Letter attached') });
  const withdraw = useMutation({ mutationFn: (id: string) => api.delete(`${base}/${id}`), ...done('Withdrawn') });

  const p = c.offer && c.offer.status !== 'REVOKED' ? null : c.proposal;
  const waiting = p?.status === 'PENDING';
  const canPropose = (!c.offer || c.offer.status === 'REVOKED') && !waiting;
  const shown = c.offer ?? (waiting ? p : null);
  const id = `of-${c.applicationId}`;

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = bondProblem(bond);
    if (problem) return void toast.error(problem);
    send.mutate();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {c.name}
          {c.offer ? <OfferStatusBadge status={c.offer.status} /> : p && p.status !== 'APPROVED' ? <Badge tone={waiting ? 'warning' : 'danger'}>{PROPOSAL_STATUS[p.status]}</Badge> : <Badge tone="neutral">No offer yet</Badge>}
        </CardTitle>
        {shown && (
          <CardDescription>
            {shown.title} · {formatCtc(shown.ctcLpa, null, shown.stipendMonthly)}{shown.location ? ` · ${shown.location}` : ''}{shown.joiningDate ? ` · joining ${formatDate(shown.joiningDate)}` : ''}{bondLine(shown) ? ` · ${bondLine(shown)}` : ''}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {c.offer?.joinedAt && <p className="text-sm">Joined on {formatDate(c.offer.joinedAt)}.</p>}
        {p?.status === 'REJECTED' && <p className="text-sm text-destructive">The placement office did not record it: {p.decisionNote}</p>}
        {waiting && p && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {p.hasLetter
              ? <Button size="sm" variant="outline" onClick={() => files.download(`${base}/${p.id}/letter`, 'offer-letter.pdf').catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Letter sent</Button>
              : <span className="text-muted-foreground">No letter attached.</span>}
            <Input type="file" accept="application/pdf" aria-label={`Offer letter for ${c.name}`} className="max-w-xs" onChange={(e) => { const f = e.target.files?.[0]; if (f) attach.mutate({ id: p.id, file: f }); }} />
            <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate(p.id)}>Withdraw</Button>
          </div>
        )}
        {canPropose && (
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Role" htmlFor={`${id}-title`}><Input id={`${id}-title`} required minLength={2} value={form.title} onChange={set('title')} /></Field>
            <Field label="CTC (LPA)" htmlFor={`${id}-ctc`}><Input id={`${id}-ctc`} type="number" min={0} max={1000} step="0.01" value={form.ctc} onChange={set('ctc')} /></Field>
            <Field label="Monthly stipend" htmlFor={`${id}-stipend`}><Input id={`${id}-stipend`} type="number" min={0} step="1" value={form.stipend} onChange={set('stipend')} /></Field>
            <Field label="Location" htmlFor={`${id}-location`}><Input id={`${id}-location`} maxLength={120} value={form.location} onChange={set('location')} /></Field>
            <Field label="Joining date" htmlFor={`${id}-joining`}><Input id={`${id}-joining`} type="date" value={form.joining} onChange={set('joining')} /></Field>
            <Field label="Offer letter (PDF)" htmlFor={`${id}-letter`}><Input id={`${id}-letter`} type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <BondInputs id={id} value={bond} onChange={setBond} />
            <div className="sm:col-span-2 lg:col-span-3"><Button type="submit" size="sm" loading={send.isPending}>Send to placement office</Button></div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
