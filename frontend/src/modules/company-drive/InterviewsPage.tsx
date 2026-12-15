/** Company side: interviewers and their links, proposed slots, and the ratings that come back. */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { PlanSlots } from './PlanSlots';
import { PLAN_STATUS, RECOMMENDATIONS, type InterviewPlan, type Interviewer, type Recommendation } from './interviewTypes';

interface View {
  direct: boolean; title: string;
  stages: { id: string; name: string }[];
  candidates: { id: string; name: string; currentStageId: string | null }[];
  interviewers: Interviewer[];
  plans: InterviewPlan[];
  slots: { id: string; candidate: string; scheduledAt: string; durationMinutes: number; status: string; interviewers: string[]; feedback: { authorName: string; rating: number; recommendation: Recommendation; comments: string | null }[] }[];
}

export function InterviewsPage() {
  const { rid = '', driveId = '' } = useParams();
  const qc = useQueryClient();
  const base = `/recruiter/${rid}/company-drive/drives/${driveId}`;
  const key = ['recruiter', rid, 'company-drive', driveId, 'interviews'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<View>(`${base}/interviews`), retry: false });
  const [person, setPerson] = useState({ name: '', email: '' });
  /** Shown once: the server keeps only a hash of it. */
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [stageId, setStageId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [form, setForm] = useState({ startsAt: '', durationMinutes: 30, gapMinutes: 10, together: false, mode: 'ONLINE', meetingUrl: '', location: '' });
  const [confirming, setConfirming] = useState(false);

  const done = (message: string) => { toast.success(message); qc.invalidateQueries({ queryKey: key }); };
  const onError = (e: unknown) => { setConfirming(false); toast.error(errorMessage(e)); };
  const show = (name: string, token: string) => setLink({ name, url: `${window.location.origin}/interview#${token}` });
  const add = useMutation({ mutationFn: () => api.post<{ token: string }>(`${base}/interviewers`, { name: person.name, email: person.email.trim() || null }), onSuccess: (r) => { show(person.name, r.token); setPerson({ name: '', email: '' }); done('Interviewer added'); }, onError });
  const renew = useMutation({ mutationFn: (i: Interviewer) => api.post<{ token: string }>(`${base}/interviewers/${i.id}/link`), onSuccess: (r, i) => { show(i.name, r.token); done('New link made. The old one no longer works.'); }, onError });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`${base}/interviewers/${id}`), onSuccess: () => done('Link switched off'), onError });
  const withdraw = useMutation({ mutationFn: (id: string) => api.delete(`${base}/interview-plans/${id}`), onSuccess: () => done('Request withdrawn'), onError });
  const propose = useMutation({
    mutationFn: () => api.post<{ status: string; slots: number }>(`${base}/interview-plans`, {
      stageId: stage, applicationIds: picked, interviewerIds: people, together: form.together,
      startsAt: new Date(form.startsAt).toISOString(), durationMinutes: form.durationMinutes, gapMinutes: form.gapMinutes,
      mode: form.mode, meetingUrl: form.mode === 'ONLINE' ? form.meetingUrl.trim() : null, location: form.mode === 'IN_PERSON' ? form.location.trim() || null : null,
    }),
    onSuccess: (r) => { setConfirming(false); setPicked([]); done(r.status === 'APPROVED' ? 'Slots booked and students notified' : 'Sent to the placement office for approval'); },
    onError,
  });

  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const v = q.data;
  const stage = stageId || v.stages.find((s) => v.candidates.some((c) => c.currentStageId === s.id))?.id || v.stages[0]?.id || '';
  const here = v.candidates.filter((c) => c.currentStageId === stage);
  const active = v.interviewers.filter((i) => i.active);
  const toggle = (list: string[], set: (x: string[]) => void, id: string, on: boolean) => set(on ? [...list, id] : list.filter((x) => x !== id));
  const ready = picked.length > 0 && people.length > 0 && form.startsAt && (form.mode !== 'ONLINE' || form.meetingUrl.trim().startsWith('https://'));

  return (
    <>
      <PageHeader eyebrow={<Link to={`/app/recruiter/${rid}/drives/${driveId}`} className="hover:underline">{v.title}</Link>} title="Interviews" description={v.direct ? 'Slots you book go straight to students.' : 'The placement office approves your slots before students see them.'} />
      <div className="space-y-5">
        <Card>
          <CardHeader><CardTitle>Interviewers</CardTitle><CardDescription>They need no account. Each gets a private link to their own slots; send it to that person only.</CardDescription></CardHeader>
          <CardContent className="space-y-3 pt-0">
            {link && (
              <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
                <div className="font-medium">Link for {link.name}. Copy it now; it can’t be shown again.</div>
                <div className="mt-2 flex gap-2"><Input readOnly aria-label="Interviewer link" value={link.url} onFocus={(e) => e.target.select()} /><Button variant="outline" onClick={() => navigator.clipboard.writeText(link.url).then(() => toast.success('Copied'))}>Copy</Button></div>
              </div>
            )}
            {v.interviewers.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>{i.name}{i.email && <span className="text-muted-foreground"> · {i.email}</span>}<div className="text-xs text-muted-foreground">{i.active ? `Link works until ${formatDateTime(i.expiresAt)}` : 'Link switched off'}</div></div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => renew.mutate(i)}>New link</Button>
                  {i.active && <Button size="sm" variant="ghost" onClick={() => remove.mutate(i.id)}>Switch off</Button>}
                </div>
              </div>
            ))}
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
              <Input aria-label="Interviewer name" className="max-w-56" placeholder="Interviewer name" value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} />
              <Input aria-label="Interviewer email (optional)" className="max-w-56" type="email" placeholder="Email (optional)" value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} />
              <Button type="submit" disabled={person.name.trim().length < 2} loading={add.isPending}>Add</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Book slots</CardTitle></CardHeader>
          <CardContent className="grid gap-4 pt-0 sm:grid-cols-2">
            <Field label="Round" htmlFor="iv-round"><Select id="iv-round" value={stage} onChange={(e) => { setStageId(e.target.value); setPicked([]); }}>{v.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="First slot starts" htmlFor="iv-start"><Input id="iv-start" type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></Field>
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium">Candidates at this round</legend>
              {!here.length && <p className="text-muted-foreground">Nobody is waiting at this round.</p>}
              {here.map((c) => <label key={c.id} className="flex items-center gap-2 py-0.5"><Checkbox checked={picked.includes(c.id)} onCheckedChange={(x) => toggle(picked, setPicked, c.id, x === true)} />{c.name}</label>)}
            </fieldset>
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium">Interviewers</legend>
              {!active.length && <p className="text-muted-foreground">Add an interviewer first.</p>}
              {active.map((i) => <label key={i.id} className="flex items-center gap-2 py-0.5"><Checkbox checked={people.includes(i.id)} onCheckedChange={(x) => toggle(people, setPeople, i.id, x === true)} />{i.name}</label>)}
              {people.length > 1 && <label className="mt-2 flex items-center gap-2"><Checkbox checked={form.together} onCheckedChange={(x) => setForm({ ...form, together: x === true })} />They interview together, as one panel</label>}
            </fieldset>
            <Field label="Minutes each" htmlFor="iv-dur"><Input id="iv-dur" type="number" min={5} max={240} value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })} /></Field>
            <Field label="Break between slots" htmlFor="iv-gap"><Input id="iv-gap" type="number" min={0} max={240} value={form.gapMinutes} onChange={(e) => setForm({ ...form, gapMinutes: Number(e.target.value) })} /></Field>
            <Field label="How" htmlFor="iv-mode"><Select id="iv-mode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}><option value="ONLINE">Online</option><option value="IN_PERSON">In person</option></Select></Field>
            {form.mode === 'ONLINE'
              ? <Field label="Meeting link" htmlFor="iv-url" hint="Create it in Meet, Teams or Zoom and paste it here"><Input id="iv-url" type="url" placeholder="https://" value={form.meetingUrl} onChange={(e) => setForm({ ...form, meetingUrl: e.target.value })} /></Field>
              : <Field label="Room or place" htmlFor="iv-loc"><Input id="iv-loc" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>}
            <div className="sm:col-span-2"><Button disabled={!ready} onClick={() => setConfirming(true)}>{v.direct ? 'Book slots' : 'Send for approval'}</Button></div>
          </CardContent>
        </Card>

        {v.plans.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Your requests</CardTitle></CardHeader>
            <CardContent className="space-y-3 pt-0">
              {v.plans.map((p) => (
                <div key={p.id} className="border-b pb-3 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>{p.stageName} <Badge tone={p.status === 'APPROVED' ? 'success' : p.status === 'PENDING' ? 'warning' : 'neutral'}>{PLAN_STATUS[p.status]}</Badge></span>
                    {p.status === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => withdraw.mutate(p.id)}>Withdraw</Button>}
                  </div>
                  {p.decisionNote && <p className="text-sm">Reason: {p.decisionNote}</p>}
                  <PlanSlots plan={p} />
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {v.slots.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Booked interviews and ratings</CardTitle></CardHeader>
            <Table>
              <THead><TR><TH>Candidate</TH><TH>When</TH><TH>Interviewers</TH><TH>Status</TH><TH>Ratings</TH></TR></THead>
              <TBody>{v.slots.map((s) => (
                <TR key={s.id}>
                  <TD className="font-medium">{s.candidate}</TD>
                  <TD>{formatDateTime(s.scheduledAt)}</TD>
                  <TD className="text-xs">{s.interviewers.join(', ') || 'Set by the placement office'}</TD>
                  <TD>{s.status === 'COMPLETED' ? 'Done' : s.status === 'NO_SHOW' ? 'Did not attend' : 'Scheduled'}</TD>
                  <TD className="text-xs">{s.feedback.length ? s.feedback.map((f, i) => <div key={i}>{f.authorName}: {f.rating}/5, {RECOMMENDATIONS[f.recommendation]}{f.comments && <div className="text-muted-foreground">{f.comments}</div>}</div>) : '—'}</TD>
                </TR>
              ))}</TBody>
            </Table>
          </Card>
        )}
      </div>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={`${v.direct ? 'Book' : 'Send'} ${picked.length} interview slot${picked.length === 1 ? '' : 's'}?`} description={v.direct ? 'Students are notified now. An earlier slot for the same round is replaced.' : 'Students see nothing until the placement office approves.'} confirmLabel={v.direct ? 'Book slots' : 'Send'} loading={propose.isPending} onConfirm={() => propose.mutate()} />
    </>
  );
}
