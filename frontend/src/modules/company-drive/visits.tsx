/** Campus visits: the company asks, the placement office answers, both see the calendar. */
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDateTime } from '@/lib/utils';

type Status = 'REQUESTED' | 'PROPOSED' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED';
interface Visit {
  id: string;
  purpose: keyof typeof PURPOSE;
  driveTitle: string | null;
  preferred: string[];
  durationMinutes: number;
  visitors: number;
  needs: string | null;
  status: Status;
  startsAt: string | null;
  venue: string | null;
  note: string | null;
  companyName?: string;
}
interface CalendarItem { at: string; kind: 'VISIT' | 'DRIVE' | 'ROUND' | 'BUSY'; label: string }
interface CompanyData { organization: string; drives: { id: string; title: string }[]; visits: Visit[]; calendar: CalendarItem[] }
interface OfficeData { visits: Visit[]; calendar: CalendarItem[] }

const PURPOSE = { PRESENTATION: 'Company presentation', TEST: 'Test', INTERVIEWS: 'Interviews', OTHER: 'Other' };
const STATUS: Record<Status, { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  REQUESTED: { label: 'Waiting for the placement office', tone: 'warning' },
  PROPOSED: { label: 'Another time suggested', tone: 'warning' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

const KIND = { VISIT: 'bg-primary/15 text-foreground', DRIVE: 'bg-teal-500/15 text-foreground', ROUND: 'bg-muted text-foreground', BUSY: 'bg-amber-500/20 text-foreground' };
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const time = (d: string) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function Calendar({ items }: { items: CalendarItem[] }) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const move = (by: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + by, 1));
  // Weeks start on Monday.
  const lead = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const byDay = new Map<string, CalendarItem[]>();
  for (const i of items) byDay.set(dayKey(new Date(i.at)), [...(byDay.get(dayKey(new Date(i.at))) ?? []), i]);
  const name = month.toLocaleDateString([], { month: 'long', year: 'numeric' });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>{name}</CardTitle>
        <div className="flex gap-1">
          <Button size="icon" variant="ghost" aria-label="Previous month" onClick={() => move(-1)}><LuChevronLeft /></Button>
          <Button size="icon" variant="ghost" aria-label="Next month" onClick={() => move(1)}><LuChevronRight /></Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto pt-0">
        <div className="grid min-w-[40rem] grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border text-xs">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="bg-card px-2 py-1 font-medium text-muted-foreground">{d}</div>)}
          {Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => {
            const n = i - lead + 1;
            if (n < 1 || n > days) return <div key={i} className="min-h-20 bg-muted/40" />;
            const date = new Date(month.getFullYear(), month.getMonth(), n);
            const today = dayKey(date) === dayKey(new Date());
            return (
              <div key={i} className="min-h-20 space-y-1 bg-card p-1">
                <div className={cn('px-1', today && 'font-semibold text-primary')}>{n}{today ? ' · today' : ''}</div>
                {(byDay.get(dayKey(date)) ?? []).map((e, j) => (
                  <div key={j} className={cn('rounded px-1 py-0.5 leading-tight', KIND[e.kind])} title={`${time(e.at)} ${e.label}`}>{time(e.at)} {e.label}</div>
                ))}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function VisitRow({ v, children }: { v: Visit; children?: React.ReactNode }) {
  return (
    <div className="space-y-1 border-b pb-3 text-sm last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{v.companyName ? `${v.companyName} · ` : ''}{PURPOSE[v.purpose]}{v.driveTitle ? ` for ${v.driveTitle}` : ''}</span>
        <Badge tone={STATUS[v.status].tone}>{v.companyName && v.status === 'REQUESTED' ? 'Needs your answer' : STATUS[v.status].label}</Badge>
      </div>
      <div className="text-muted-foreground">
        {v.startsAt ? `${formatDateTime(v.startsAt)}${v.venue ? ` · ${v.venue}` : ''}` : `Asked for ${v.preferred.map((p) => formatDateTime(p)).join(', or ')}`}
        {` · ${v.durationMinutes} min · ${v.visitors} visitor${v.visitors === 1 ? '' : 's'}`}
      </div>
      {v.needs && <div className="text-muted-foreground">Needs: {v.needs}</div>}
      {v.note && <div>Note: {v.note}</div>}
      {children}
    </div>
  );
}

function useAction<T>(queryKey: unknown[], run: (v: T) => Promise<unknown>, message: string, after?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => { toast.success(message); after?.(); },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey }),
  });
}

// ───────── Company ─────────

export function CompanyVisitsPage() {
  const { rid = '' } = useParams();
  const base = `/recruiter/${rid}/company-drive/visits`;
  const key = ['recruiter', rid, 'company-drive', 'visits'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CompanyData>(base), retry: false });
  const header = <PageHeader title="Campus visits" description={q.data ? `Ask to visit ${q.data.organization}. The placement office confirms the time and venue.` : undefined} />;
  if (q.isLoading) return <>{header}<TableSkeleton rows={4} cols={3} /></>;
  if (q.error || !q.data) return <>{header}<ErrorState error={q.error} onRetry={q.refetch} /></>;
  return (
    <>
      {header}
      <div className="space-y-5">
        <RequestForm base={base} queryKey={key} drives={q.data.drives} />
        <Card>
          <CardHeader><CardTitle>Your requests</CardTitle></CardHeader>
          <CardContent className="space-y-3 pt-0">
            {!q.data.visits.length && <EmptyState title="No visits requested yet" />}
            {q.data.visits.map((v) => <CompanyRow key={v.id} v={v} base={base} queryKey={key} />)}
          </CardContent>
        </Card>
        <Calendar items={q.data.calendar} />
      </div>
    </>
  );
}

function RequestForm({ base, queryKey, drives }: { base: string; queryKey: unknown[]; drives: CompanyData['drives'] }) {
  const empty = { purpose: 'PRESENTATION', driveId: '', first: '', second: '', third: '', duration: '120', visitors: '2', needs: '' };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const send = useAction(queryKey, () => api.post(base, {
    purpose: f.purpose,
    driveId: f.driveId || null,
    preferred: [f.first, f.second, f.third].filter(Boolean).map((x) => new Date(x).toISOString()),
    durationMinutes: Number(f.duration),
    visitors: Number(f.visitors),
    needs: f.needs || null,
  }), 'Sent to the placement office', () => setF(empty));
  function submit(e: FormEvent) {
    e.preventDefault();
    send.mutate(undefined);
  }
  return (
    <Card>
      <CardHeader><CardTitle>Ask for a visit</CardTitle><CardDescription>Give up to three times that suit you.</CardDescription></CardHeader>
      <CardContent className="pt-0">
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
          <Field label="Purpose" htmlFor="v-purpose"><Select id="v-purpose" value={f.purpose} onChange={set('purpose')}>{Object.entries(PURPOSE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></Field>
          <Field label="For drive" htmlFor="v-drive"><Select id="v-drive" value={f.driveId} onChange={set('driveId')}><option value="">Not tied to a drive</option>{drives.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</Select></Field>
          <Field label="Minutes needed" htmlFor="v-duration"><Input id="v-duration" type="number" min={30} max={720} required value={f.duration} onChange={set('duration')} /></Field>
          <Field label="First choice" htmlFor="v-first"><Input id="v-first" type="datetime-local" required value={f.first} onChange={set('first')} /></Field>
          <Field label="Second choice" htmlFor="v-second"><Input id="v-second" type="datetime-local" value={f.second} onChange={set('second')} /></Field>
          <Field label="Third choice" htmlFor="v-third"><Input id="v-third" type="datetime-local" value={f.third} onChange={set('third')} /></Field>
          <Field label="Visitors" htmlFor="v-visitors"><Input id="v-visitors" type="number" min={1} max={100} required value={f.visitors} onChange={set('visitors')} /></Field>
          <Field label="What you need" htmlFor="v-needs" className="sm:col-span-2"><Textarea id="v-needs" rows={2} maxLength={1000} value={f.needs} onChange={set('needs')} /></Field>
          <div className="sm:col-span-3"><Button type="submit" loading={send.isPending}>Send request</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

function CompanyRow({ v, base, queryKey }: { v: Visit; base: string; queryKey: unknown[] }) {
  const [note, setNote] = useState('');
  const accept = useAction(queryKey, () => api.post(`${base}/${v.id}/accept`), 'Visit confirmed');
  const cancel = useAction(queryKey, () => api.post(`${base}/${v.id}/cancel`, { note: note.trim() || undefined }), 'Cancelled');
  const open = v.status === 'REQUESTED' || v.status === 'PROPOSED' || v.status === 'CONFIRMED';
  return (
    <VisitRow v={v}>
      {open && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {v.status === 'PROPOSED' && <Button size="sm" loading={accept.isPending} onClick={() => accept.mutate(undefined)}>Accept this time</Button>}
          {v.status === 'CONFIRMED' && <Input aria-label="Reason for cancelling" className="max-w-xs" placeholder="Reason for cancelling" value={note} onChange={(e) => setNote(e.target.value)} />}
          <Button size="sm" variant="outline" disabled={v.status === 'CONFIRMED' && !note.trim()} loading={cancel.isPending} onClick={() => cancel.mutate(undefined)}>Cancel visit</Button>
        </div>
      )}
    </VisitRow>
  );
}

// ───────── Placement office ─────────

export function OfficeVisitsPage() {
  const { orgId } = useOrg();
  const base = `/orgs/${orgId}/company-drive/visits`;
  const key = ['org', orgId, 'company-drive', 'visits'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<OfficeData>(base), retry: false });
  const header = <PageHeader title="Campus visits" description="Requests from companies, and everything dated on the placement calendar." />;
  if (q.isLoading) return <>{header}<TableSkeleton rows={4} cols={3} /></>;
  if (q.error || !q.data) return <>{header}<ErrorState error={q.error} onRetry={q.refetch} /></>;
  return (
    <>
      {header}
      <div className="space-y-5">
        <Card>
          <CardHeader><CardTitle>Visit requests</CardTitle></CardHeader>
          <CardContent className="space-y-3 pt-0">
            {!q.data.visits.length && <EmptyState title="No visit requests yet" />}
            {q.data.visits.map((v) => <OfficeRow key={v.id} v={v} base={base} queryKey={key} />)}
          </CardContent>
        </Card>
        <Calendar items={q.data.calendar} />
      </div>
    </>
  );
}

/** A datetime-local value in the viewer's own time. */
const local = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function OfficeRow({ v, base, queryKey }: { v: Visit; base: string; queryKey: unknown[] }) {
  const [choice, setChoice] = useState(v.preferred[0] ?? '');
  const [other, setOther] = useState(() => local(v.preferred[0] ?? new Date().toISOString()));
  const [venue, setVenue] = useState('');
  const [note, setNote] = useState('');
  const decide = useAction(queryKey, (action: 'confirm' | 'suggest' | 'decline' | 'cancel') => api.post(`${base}/${v.id}/decision`, {
    action,
    startsAt: action === 'confirm' ? choice : action === 'suggest' ? new Date(other).toISOString() : undefined,
    venue: venue.trim() || undefined,
    note: note.trim() || undefined,
  }), 'Saved');
  const suggesting = choice === '';
  const who = `${v.companyName} ${PURPOSE[v.purpose]}`;
  return (
    <VisitRow v={v}>
      {v.status === 'REQUESTED' && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Select aria-label={`Time for ${who}`} className="w-60" value={choice} onChange={(e) => setChoice(e.target.value)}>
            {v.preferred.map((p) => <option key={p} value={p}>{formatDateTime(p)}</option>)}
            <option value="">Suggest another time</option>
          </Select>
          {suggesting && <Input type="datetime-local" aria-label={`Suggested time for ${who}`} className="w-56" value={other} onChange={(e) => setOther(e.target.value)} />}
          <Input aria-label={`Venue for ${who}`} className="w-48" placeholder="Venue" value={venue} onChange={(e) => setVenue(e.target.value)} />
          <Button size="sm" disabled={!venue.trim()} onClick={() => decide.mutate(suggesting ? 'suggest' : 'confirm')}>{suggesting ? 'Send suggestion' : 'Confirm visit'}</Button>
        </div>
      )}
      {(v.status === 'REQUESTED' || v.status === 'PROPOSED' || v.status === 'CONFIRMED') && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Input aria-label={`Note to the company about ${who}`} className="max-w-xs" placeholder={v.status === 'CONFIRMED' ? 'Reason for cancelling' : 'Note or reason'} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" variant="outline" disabled={!note.trim()} onClick={() => decide.mutate(v.status === 'CONFIRMED' ? 'cancel' : 'decline')}>{v.status === 'CONFIRMED' ? 'Cancel visit' : 'Decline'}</Button>
        </div>
      )}
    </VisitRow>
  );
}
