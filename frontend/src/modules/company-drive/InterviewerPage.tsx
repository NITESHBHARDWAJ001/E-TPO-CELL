/**
 * What an interviewer sees from their private link: only their own slots. No account or sign-in.
 * The link's secret sits after the "#", which browsers never send to the server as part of the address.
 */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { TableSkeleton } from '@/components/shared';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { RECOMMENDATIONS, type Recommendation } from './interviewTypes';

interface Slot {
  id: string; round: string; scheduledAt: string; durationMinutes: number; mode: 'IN_PERSON' | 'ONLINE'; location: string | null; meetingUrl: string | null; status: string;
  candidate: {
    name: string;
    academics: { cgpa: number | null; cgpaScale: number | null; activeBacklogs: number } | null;
    skills: { name: string }[] | null;
    projects: { title: string; description: string | null }[] | null;
    experiences: { role: string; organization: string }[] | null;
  };
  myFeedback: { rating: number; recommendation: Recommendation; comments: string | null } | null;
}
interface View { name: string; company: string; college: string; drive: string; expiresAt: string; slots: Slot[] }

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/interviewer${path}`, {
    method,
    credentials: 'omit',
    headers: { 'X-Interviewer-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: { message?: string } }).error?.message ?? 'Request failed');
  return data as T;
}

export function InterviewerPage() {
  const token = useLocation().hash.slice(1);
  const q = useQuery({ queryKey: ['interviewer', token], queryFn: () => call<View>(token, 'GET', '/slots'), retry: false, enabled: Boolean(token) });

  if (q.isLoading) return <main className="mx-auto max-w-3xl p-5"><Card><TableSkeleton rows={5} /></Card></main>;
  if (!q.data) {
    return (
      <main className="mx-auto max-w-md p-8">
        <Card><CardHeader><CardTitle>This link doesn’t work</CardTitle><CardDescription>It may have expired or been switched off. Ask the company for a new one.</CardDescription></CardHeader></Card>
      </main>
    );
  }
  const v = q.data;
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{v.company} at {v.college}</p>
        <h1 className="text-2xl font-bold">{v.drive}</h1>
        <p className="text-sm text-muted-foreground">Your interviews, {v.name}. This link is private and works until {formatDateTime(v.expiresAt)}.</p>
      </header>
      {!v.slots.length && <Card><CardContent className="pt-5 text-sm">No interviews are booked for you yet.</CardContent></Card>}
      {v.slots.map((s) => <SlotCard key={s.id} slot={s} token={token} onSaved={() => q.refetch()} />)}
    </main>
  );
}

function SlotCard({ slot: s, token, onSaved }: { slot: Slot; token: string; onSaved: () => void }) {
  const [rating, setRating] = useState(s.myFeedback?.rating ?? 3);
  const [recommendation, setRecommendation] = useState<Recommendation>(s.myFeedback?.recommendation ?? 'UNDECIDED');
  const [comments, setComments] = useState(s.myFeedback?.comments ?? '');
  const opts = (message: string) => ({ onSuccess: () => { toast.success(message); onSaved(); }, onError: (e: unknown) => toast.error(errorMessage(e)) });
  const save = useMutation({ mutationFn: () => call(token, 'PUT', `/slots/${s.id}/feedback`, { rating, recommendation, comments: comments.trim() || null }), ...opts('Rating saved') });
  const mark = useMutation({ mutationFn: (status: 'COMPLETED' | 'NO_SHOW') => call(token, 'PUT', `/slots/${s.id}/attendance`, { status }), ...opts('Saved') });
  const c = s.candidate;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">{c.name} <Badge tone={s.status === 'COMPLETED' ? 'success' : s.status === 'NO_SHOW' ? 'danger' : 'primary'}>{s.status === 'COMPLETED' ? 'Done' : s.status === 'NO_SHOW' ? 'Did not attend' : 'Scheduled'}</Badge></CardTitle>
        <CardDescription>{s.round} · {formatDateTime(s.scheduledAt)} · {s.durationMinutes} minutes{s.mode === 'IN_PERSON' && s.location ? ` · ${s.location}` : ''}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0 text-sm">
        {s.meetingUrl && <Button asChild size="sm"><a href={s.meetingUrl} target="_blank" rel="noreferrer noopener">Join meeting</a></Button>}
        <div className="text-muted-foreground">
          {c.academics && <div>CGPA {c.academics.cgpa ?? '—'}{c.academics.cgpaScale ? `/${c.academics.cgpaScale}` : ''} · {c.academics.activeBacklogs} active backlogs</div>}
          {c.skills?.length ? <div>Skills: {c.skills.map((k) => k.name).join(', ')}</div> : null}
          {c.projects?.map((p, i) => <div key={i}>Project: {p.title}{p.description ? ` — ${p.description}` : ''}</div>)}
          {c.experiences?.map((x, i) => <div key={i}>Experience: {x.role}, {x.organization}</div>)}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Rating" htmlFor={`r-${s.id}`}><Select id={`r-${s.id}`} value={rating} onChange={(e) => setRating(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} of 5</option>)}</Select></Field>
          <Field label="Recommendation" htmlFor={`rec-${s.id}`}><Select id={`rec-${s.id}`} value={recommendation} onChange={(e) => setRecommendation(e.target.value as Recommendation)}>{Object.entries(RECOMMENDATIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        </div>
        <Textarea aria-label={`Comments on ${c.name}`} rows={3} maxLength={5000} placeholder="Comments (seen by the company and the placement office)" value={comments} onChange={(e) => setComments(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>{s.myFeedback ? 'Update rating' : 'Save rating'}</Button>
          <Button size="sm" variant="outline" onClick={() => mark.mutate('COMPLETED')}>Mark done</Button>
          <Button size="sm" variant="ghost" onClick={() => mark.mutate('NO_SHOW')}>Did not attend</Button>
        </div>
      </CardContent>
    </Card>
  );
}
