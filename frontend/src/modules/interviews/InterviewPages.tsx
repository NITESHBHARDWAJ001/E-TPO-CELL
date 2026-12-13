import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuClock, LuMessagesSquare, LuMic, LuMicOff, LuPlay, LuPlus, LuSend, LuSparkles, LuVolume2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { InterviewFeedback, InterviewKind, InterviewSessionSummary, InterviewTemplate, InterviewView } from '@/types/interviews';
import { FormDialog, type FieldDef } from '../students/form';
import { AudiencePicker, TargetPicker } from '../learning/common';
import { useAiStatus } from '../ai/AiDrafts';
import { speechSupport, useDictation, useReadAloud } from './speech';

const KIND_LABEL: Record<InterviewKind, string> = { TECHNICAL: 'Technical', HR: 'HR', DSA: 'DSA', PROJECT: 'Project-based', ROLE_SPECIFIC: 'Role-specific', COMPANY_SPECIFIC: 'Company-specific', BEHAVIOURAL: 'Behavioural' };
const STATUS_TONE = { ASSIGNED: 'warning', IN_PROGRESS: 'primary', COMPLETED: 'success', EXPIRED: 'neutral' } as const;
const DIM_LABEL: Record<keyof InterviewFeedback['dimensions'], string> = { technicalAccuracy: 'Technical accuracy', conceptualUnderstanding: 'Conceptual understanding', problemSolving: 'Problem solving', communication: 'Communication', clarity: 'Clarity', completeness: 'Completeness' };
const kindOptions = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));
const diffOptions = [{ value: 'EASY', label: 'Easy' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HARD', label: 'Hard' }];

const Disclaimer = ({ text }: { text: string }) => <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{text}</p>;

// ───────────────────────── Hub (student or staff) ─────────────────────────

export function InterviewsPage() {
  const { can } = useOrg();
  if (can('interview.ai.practice')) return <StudentHub />;
  if (can('interview.ai.manage') || can('interview.ai.review')) return <StaffHub />;
  return <ErrorState error={new Error('You do not have access to mock interviews.')} />;
}

function StudentHub() {
  const { orgId, path } = useOrg();
  const nav = useNavigate();
  const qc = useQueryClient();
  const ai = useAiStatus();
  const [custom, setCustom] = useState(false);
  const mine = useQuery({ queryKey: ['org', orgId, 'interviews-mine'], queryFn: () => api.get<InterviewSessionSummary[]>(`/orgs/${orgId}/interviews/sessions/mine`) });
  const templates = useQuery({ queryKey: ['org', orgId, 'interview-templates', 'student'], queryFn: () => api.get<Paged<InterviewTemplate>>(`/orgs/${orgId}/interviews/templates`, { pageSize: 50 }) });
  const start = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ id: string }>(`/orgs/${orgId}/interviews/sessions`, body),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['org', orgId, 'interviews-mine'] }); nav(path(`/interviews/${r.id}`)); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const startAssigned = useMutation({
    mutationFn: (id: string) => api.post<{ id: string }>(`/orgs/${orgId}/interviews/sessions/mine/${id}/start`),
    onSuccess: (r) => nav(path(`/interviews/${r.id}`)),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unavailable = ai.data && !ai.data.configured;
  const assigned = (mine.data ?? []).filter((s) => s.status === 'ASSIGNED');
  const running = (mine.data ?? []).find((s) => s.status === 'IN_PROGRESS');
  const history = (mine.data ?? []).filter((s) => s.status === 'COMPLETED' || s.status === 'EXPIRED');
  const scored = history.filter((s) => s.overallScore != null).slice(0, 8).reverse();

  return (
    <>
      <PageHeader title="Mock interviews" description="Practise with an AI interviewer and get structured feedback. This is practice only; it is not a hiring decision." actions={<Button onClick={() => setCustom(true)} disabled={Boolean(unavailable)}><LuPlus /> Custom practice</Button>} />
      {unavailable && <Card className="mb-4"><CardContent className="py-4 text-sm">AI is not configured on this server, so new interviews cannot be started. You can still read your past feedback below.</CardContent></Card>}
      {running && (
        <Card className="mb-4 border-primary/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div><div className="text-sm font-semibold">Interview in progress</div><div className="text-[13px] text-muted-foreground">{running.title ?? `${KIND_LABEL[running.kind]} interview`} · question {running.questionIndex + 1} of {running.questionCount}</div></div>
            <Button asChild><Link to={path(`/interviews/${running.id}`)}><LuPlay /> Resume</Link></Button>
          </CardContent>
        </Card>
      )}
      {assigned.length > 0 && (
        <Card className="mb-4">
          <CardHeader><CardTitle className="text-base">Assigned to you</CardTitle></CardHeader>
          <CardContent className="divide-y p-0">
            {assigned.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div><div className="text-sm font-medium">{s.title ?? KIND_LABEL[s.kind]}</div><div className="text-xs text-muted-foreground">{KIND_LABEL[s.kind]} · {humanize(s.difficulty)} · {s.questionCount} questions{s.durationMinutes ? ` · ${s.durationMinutes} min` : ''}{s.dueAt ? ` · due ${formatDateTime(s.dueAt)}` : ''}</div></div>
                <Button size="sm" disabled={Boolean(unavailable) || Boolean(running)} loading={startAssigned.isPending && startAssigned.variables === s.id} onClick={() => startAssigned.mutate(s.id)}>Start</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Card className="mb-4">
        <CardHeader><CardTitle className="text-base">Practice interviews from your college</CardTitle><CardDescription>Published by your training team.</CardDescription></CardHeader>
        <CardContent className="p-0">
          {templates.isLoading ? <TableSkeleton rows={3} cols={3} /> : !templates.data?.items.length ? <EmptyState icon={<LuMessagesSquare />} title="No published interviews yet" description="Use Custom practice to set up your own." /> : (
            <ul className="divide-y">
              {templates.data.items.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div><div className="text-sm font-medium">{t.title}</div><div className="text-xs text-muted-foreground">{KIND_LABEL[t.kind]}{t.role ? ` · ${t.role}` : ''} · {humanize(t.difficulty)} · {t.questionCount} questions{t.durationMinutes ? ` · ${t.durationMinutes} min` : ''}</div></div>
                  <Button size="sm" variant="outline" disabled={Boolean(unavailable) || Boolean(running)} loading={start.isPending && start.variables?.templateId === t.id} onClick={() => start.mutate({ templateId: t.id })}>Start</Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {scored.length > 1 && (
        <Card className="mb-4">
          <CardHeader><CardTitle className="text-base">Your progress</CardTitle><CardDescription>Overall practice score (0–100) across your recent interviews.</CardDescription></CardHeader>
          <CardContent>
            <div className="flex h-24 items-end gap-2" role="img" aria-label={`Recent scores: ${scored.map((s) => s.overallScore).join(', ')}`}>
              {scored.map((s) => <div key={s.id} className="flex flex-1 flex-col items-center gap-1"><span className="tabular text-[11px]">{Math.round(s.overallScore!)}</span><div className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(4, s.overallScore!)}%` }} /></div>)}
            </div>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
        <CardContent className="p-0">
          {mine.isLoading ? <TableSkeleton rows={3} cols={3} /> : mine.error ? <ErrorState error={mine.error} onRetry={mine.refetch} /> : !history.length ? <EmptyState icon={<LuClock />} title="No completed interviews yet" /> : (
            <ul className="divide-y">
              {history.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div><div className="text-sm font-medium">{s.title ?? `${KIND_LABEL[s.kind]} interview`}</div><div className="text-xs text-muted-foreground">{formatDateTime(s.startedAt)} · {humanize(s.difficulty)}</div></div>
                  <div className="flex items-center gap-3">{s.overallScore != null && <span className="tabular text-sm font-semibold">{Math.round(s.overallScore)}<span className="text-xs font-normal text-muted-foreground">/100</span></span>}<Badge tone={STATUS_TONE[s.status]}>{s.status === 'EXPIRED' ? 'Not answered' : humanize(s.status)}</Badge><Button size="sm" variant="outline" asChild><Link to={path(`/interviews/${s.id}`)}>Open</Link></Button></div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <FormDialog
        open={custom}
        onOpenChange={setCustom}
        title="Custom practice interview"
        description="Describe what you want to practise. Questions are generated for you each time."
        submitLabel="Start interview"
        fields={[
          { name: 'kind', label: 'Interview type', type: 'select', required: true, options: kindOptions },
          { name: 'role', label: 'Target role (optional)', type: 'text', placeholder: 'e.g. Backend developer' },
          { name: 'skills', label: 'Skills to cover (comma separated)', type: 'tags', full: true },
          { name: 'difficulty', label: 'Difficulty', type: 'select', options: diffOptions },
          { name: 'questionCount', label: 'Questions (3–8)', type: 'number', min: 3, max: 8 },
        ] as FieldDef[]}
        initial={{ kind: 'TECHNICAL', difficulty: 'MEDIUM', questionCount: 5 }}
        onSubmit={(p) => start.mutateAsync({ kind: p.kind, role: p.role || null, skills: p.skills ?? [], difficulty: p.difficulty || 'MEDIUM', questionCount: p.questionCount ?? 5 })}
      />
    </>
  );
}

// ───────────────────────── Session: chat + feedback ─────────────────────────

export function InterviewSessionPage() {
  const { can } = useOrg();
  return can('interview.ai.practice') ? <StudentSession /> : <StaffSession />;
}

function fmtClock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function StudentSession() {
  const { orgId, path } = useOrg();
  const { sessionId } = useParams();
  const qc = useQueryClient();
  const key = ['org', orgId, 'interview', sessionId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<InterviewView>(`/orgs/${orgId}/interviews/sessions/mine/${sessionId}`) });
  const [text, setText] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const put = (v: InterviewView) => { qc.setQueryData(key, v); qc.invalidateQueries({ queryKey: ['org', orgId, 'interviews-mine'] }); };
  const support = useMemo(() => speechSupport(), []);
  const voiceUsed = useRef(false);
  const dictation = useDictation((t) => { if (t) { voiceUsed.current = true; setText((x) => (x ? `${x} ${t}` : t).slice(0, 4000)); } }, (m) => toast.error(m));
  const reader = useReadAloud();
  const send = useMutation({
    mutationFn: () => api.post<InterviewView>(`/orgs/${orgId}/interviews/sessions/mine/${sessionId}/answer`, { text: text.trim(), modality: voiceUsed.current ? 'VOICE' : 'TEXT' }),
    onSuccess: (v) => { setText(''); voiceUsed.current = false; put(v); if (v.timedOut) toast.message('Time is up. Your interview has ended.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const end = useMutation({ mutationFn: () => api.post<InterviewView>(`/orgs/${orgId}/interviews/sessions/mine/${sessionId}/end`), onSuccess: (v) => { setConfirmEnd(false); put(v); }, onError: (e) => toast.error(errorMessage(e)) });
  const retry = useMutation({ mutationFn: () => api.post<InterviewView>(`/orgs/${orgId}/interviews/sessions/mine/${sessionId}/feedback/retry`), onSuccess: put, onError: (e) => toast.error(errorMessage(e)) });

  const v = q.data;
  const live = v?.session.status === 'IN_PROGRESS';
  const skew = useMemo(() => (v?.serverNow ? new Date(v.serverNow).getTime() - Date.now() : 0), [v?.serverNow]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live || !v?.session.deadlineAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live, v?.session.deadlineAt]);
  const remaining = live && v?.session.deadlineAt ? new Date(v.session.deadlineAt).getTime() - (now + skew) : null;
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [v?.turns.length]);
  const lastTurn = v?.turns.at(-1);
  useEffect(() => { if (reader.on && live && lastTurn?.speaker === 'INTERVIEWER') reader.speak(lastTurn.content); }, [lastTurn?.id, reader.on]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!live) dictation.stop(); }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (remaining !== null && remaining <= -1000 && !send.isPending) q.refetch(); }, [remaining !== null && remaining <= -1000]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <TableSkeleton rows={4} cols={1} />;
  if (q.error || !v) return <ErrorState error={q.error ?? new Error('Not found')} onRetry={q.refetch} />;
  const s = v.session;
  return (
    <>
      <PageHeader title={s.title ?? `${KIND_LABEL[s.kind]} interview`} description={`${KIND_LABEL[s.kind]}${s.role ? ` · ${s.role}` : ''}${s.companyName ? ` · ${s.companyName}` : ''} · ${humanize(s.difficulty)}`} eyebrow={<Link to={path('/interviews')} className="hover:underline">Mock interviews</Link>}
        actions={live ? <div className="flex items-center gap-3">{remaining !== null && <span className={cn('tabular inline-flex items-center gap-1 text-sm font-medium', remaining < 60_000 && 'text-destructive')}><LuClock /> {fmtClock(remaining)}</span>}<Button variant="outline" onClick={() => setConfirmEnd(true)}>End interview</Button></div> : <Badge tone={STATUS_TONE[s.status]}>{s.status === 'EXPIRED' ? 'Not answered' : humanize(s.status)}</Badge>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Card>
          <CardHeader><CardTitle className="text-base">Conversation</CardTitle>{live && <CardDescription>Question {Math.min(s.questionIndex + 1, s.questionCount)} of {s.questionCount}. Answer in your own words; there is no need to be perfect.</CardDescription>}</CardHeader>
          <CardContent>
            <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1" aria-live="polite">
              {v.turns.map((t) => (
                <div key={t.id} className={cn('flex', t.speaker === 'CANDIDATE' ? 'justify-end' : 'justify-start')}>
                  <div className={cn('max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm', t.speaker === 'CANDIDATE' ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
                    {t.kind === 'FOLLOW_UP' && <div className="mb-0.5 text-[11px] font-semibold uppercase opacity-70">Follow-up</div>}
                    {t.content}
                  </div>
                </div>
              ))}
              {send.isPending && <div className="text-xs text-muted-foreground">The interviewer is reading your answer…</div>}
              <div ref={bottom} />
            </div>
            {live && (
              <form className="mt-4 space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !send.isPending) send.mutate(); }}>
                <Textarea aria-label="Your answer" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} disabled={send.isPending} placeholder={dictation.listening ? 'Listening… speak your answer' : 'Type your answer…'} />
                {dictation.listening && dictation.interim && <p className="text-xs italic text-muted-foreground" aria-live="polite">{dictation.interim}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">{text.length}/4000</span>
                    {support.dictation && <Button type="button" size="sm" variant={dictation.listening ? 'default' : 'outline'} aria-pressed={dictation.listening} disabled={send.isPending} onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}>{dictation.listening ? <><LuMicOff /> Stop dictation</> : <><LuMic /> Dictate</>}</Button>}
                    {support.readAloud && <Button type="button" size="sm" variant={reader.on ? 'default' : 'outline'} aria-pressed={reader.on} onClick={() => { const n = !reader.on; reader.setOn(n); if (!n) reader.stop(); }}><LuVolume2 /> {reader.on ? 'Reading aloud' : 'Read aloud'}</Button>}
                  </div>
                  <Button type="submit" loading={send.isPending} disabled={!text.trim()}><LuSend /> Send answer</Button>
                </div>
                {(support.dictation || support.readAloud) && <p className="text-[11px] text-muted-foreground">Voice runs in your browser. This app never records or stores audio; only the text you send is saved. Some browsers send dictation audio to their own speech service. Check your transcript before sending.</p>}
              </form>
            )}
            {!live && s.status === 'EXPIRED' && <p className="mt-4 text-sm text-muted-foreground">This interview ended without any answers, so there is no feedback.</p>}
          </CardContent>
        </Card>
        {!live && s.status !== 'EXPIRED' && (
          <div className="space-y-4">
            {v.feedback ? <FeedbackPanel fb={v.feedback} score={s.overallScore} disclaimer={v.disclaimer} /> : (
              <Card><CardContent className="space-y-3 py-6 text-sm">
                {s.feedbackStatus === 'FAILED' ? <><p>The feedback could not be generated this time. Your answers are saved.</p><Button loading={retry.isPending} onClick={() => retry.mutate()}><LuSparkles /> Try again</Button></> : <p>Preparing your feedback…</p>}
              </CardContent></Card>
            )}
            {v.relatedProgrammes && v.relatedProgrammes.length > 0 && (
              <Card><CardHeader><CardTitle className="text-base">Practice at your college</CardTitle></CardHeader><CardContent className="space-y-1 text-sm">{v.relatedProgrammes.map((p) => <div key={p.id}><Link className="text-primary hover:underline" to={path(`/learning/${p.id}`)}>{p.title}</Link></div>)}</CardContent></Card>
            )}
            {v.reviews.length > 0 && <ReviewsCard reviews={v.reviews} />}
          </div>
        )}
      </div>
      <ConfirmDialog open={confirmEnd} onOpenChange={setConfirmEnd} title="End this interview now?" description="Unanswered questions will count as not reached. Your feedback is based on what you answered so far." confirmLabel="End and get feedback" loading={end.isPending} onConfirm={() => end.mutate()} />
    </>
  );
}

function ReviewsCard({ reviews }: { reviews: InterviewView['reviews'] }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Faculty review</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {reviews.map((r) => <div key={r.id}><div className="font-medium">{r.reviewerName}{r.rating ? <span className="ml-2 text-xs font-normal text-muted-foreground">{r.rating}/5</span> : null}</div><p className="whitespace-pre-wrap">{r.comment}</p><div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</div></div>)}
      </CardContent>
    </Card>
  );
}

function FeedbackPanel({ fb, score, disclaimer }: { fb: InterviewFeedback; score: number | null; disclaimer: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base"><span className="flex items-center gap-2"><LuSparkles className="size-4" /> AI practice feedback</span>{score != null && <span className="tabular text-xl font-semibold">{Math.round(score)}<span className="text-xs font-normal text-muted-foreground">/100</span></span>}</CardTitle>
        <CardDescription>{fb.summary}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-2">
          {(Object.keys(DIM_LABEL) as (keyof typeof DIM_LABEL)[]).map((k) => (
            <div key={k}>
              <div className="flex justify-between text-[13px]"><span>{DIM_LABEL[k]}</span><span className="tabular font-medium">{fb.dimensions[k].score}/10</span></div>
              <div className="h-1.5 rounded bg-muted" aria-hidden><div className="h-1.5 rounded bg-primary" style={{ width: `${fb.dimensions[k].score * 10}%` }} /></div>
              <p className="mt-0.5 text-xs text-muted-foreground">{fb.dimensions[k].comment}</p>
            </div>
          ))}
        </div>
        <div><div className="mb-1 font-semibold">Strengths</div><ul className="list-disc space-y-0.5 pl-5">{fb.strengths.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
        <div><div className="mb-1 font-semibold">To improve</div><ul className="list-disc space-y-0.5 pl-5">{fb.improvements.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
        {fb.preparationTopics.length > 0 && <div><div className="mb-1 font-semibold">Topics to study next</div><div className="flex flex-wrap gap-1.5">{fb.preparationTopics.map((x) => <Badge key={x} tone="neutral">{x}</Badge>)}</div></div>}
        <Disclaimer text={disclaimer} />
      </CardContent>
    </Card>
  );
}

// ───────────────────────── Staff ─────────────────────────

function StaffHub() {
  const { can } = useOrg();
  const [tab, setTab] = useState<'sessions' | 'templates'>(can('interview.ai.review') ? 'sessions' : 'templates');
  return (
    <>
      <PageHeader title="Mock interviews" description="Create AI interview templates, assign them to students in your scope, and review how students did." />
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mb-4">
        <TabsList>{can('interview.ai.review') && <TabsTrigger value="sessions">Student sessions</TabsTrigger>}{can('interview.ai.manage') && <TabsTrigger value="templates">Templates</TabsTrigger>}</TabsList>
      </Tabs>
      {tab === 'sessions' ? <SessionsList /> : <TemplatesList />}
    </>
  );
}

function SessionsList() {
  const { orgId, path } = useOrg();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status]);
  const query = { status: status || undefined, page };
  const list = useQuery({ queryKey: ['org', orgId, 'interview-sessions', query], queryFn: () => api.get<Paged<InterviewSessionSummary>>(`/orgs/${orgId}/interviews/sessions`, query) });
  return (
    <>
      <div className="mb-3"><Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44" aria-label="Status"><option value="">All statuses</option><option value="ASSIGNED">Assigned</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option><option value="EXPIRED">Not answered</option></Select></div>
      <Card>
        {list.isLoading ? <TableSkeleton rows={5} cols={4} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? <EmptyState icon={<LuMessagesSquare />} title="No interview sessions yet" description="Sessions appear when students in your scope start or are assigned an interview." /> : (
          <>
            <ul className="divide-y">
              {list.data!.items.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0"><div className="truncate text-sm font-medium">{s.student?.fullName} <span className="font-normal text-muted-foreground">· {s.title ?? KIND_LABEL[s.kind]}</span></div><div className="text-xs text-muted-foreground">{s.student?.department} · {formatDateTime(s.startedAt)}{s.reviewCount ? ` · ${s.reviewCount} review${s.reviewCount === 1 ? '' : 's'}` : ''}</div></div>
                  <div className="flex items-center gap-3">{s.overallScore != null && <span className="tabular text-sm font-semibold">{Math.round(s.overallScore)}</span>}<Badge tone={STATUS_TONE[s.status]}>{s.status === 'EXPIRED' ? 'Not answered' : humanize(s.status)}</Badge><Button size="sm" variant="outline" asChild><Link to={path(`/interviews/${s.id}`)}>Open</Link></Button></div>
                </li>
              ))}
            </ul>
            <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

const templateFields: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true, full: true },
  { name: 'kind', label: 'Interview type', type: 'select', required: true, options: kindOptions },
  { name: 'difficulty', label: 'Difficulty', type: 'select', options: diffOptions },
  { name: 'role', label: 'Role (optional)', type: 'text', placeholder: 'e.g. Backend Developer' },
  { name: 'companyName', label: 'Company (optional)', type: 'text' },
  { name: 'skills', label: 'Skills to cover (comma separated)', type: 'tags', full: true },
  { name: 'questionCount', label: 'Questions (3–10)', type: 'number', min: 3, max: 10 },
  { name: 'durationMinutes', label: 'Time limit in minutes (optional)', type: 'number', min: 5, max: 120 },
  { name: 'instructions', label: 'Instructions for the interviewer AI (optional)', type: 'textarea', full: true, hint: 'e.g. "Focus on SQL joins and indexing; keep questions practical."' },
];

function TemplatesList() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const ai = useAiStatus();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<null | 'new' | InterviewTemplate>(null);
  const [assigning, setAssigning] = useState<InterviewTemplate | null>(null);
  const [audience, setAudience] = useState<InterviewTemplate | null>(null);
  const [deleting, setDeleting] = useState<InterviewTemplate | null>(null);
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/interviews/templates/${id}`), onSuccess: () => { setDeleting(null); refresh(); toast.success('Template deleted. Past sessions keep their feedback.'); }, onError: (e) => toast.error(errorMessage(e)) });
  const list = useQuery({ queryKey: ['org', orgId, 'interview-templates', page], queryFn: () => api.get<Paged<InterviewTemplate>>(`/orgs/${orgId}/interviews/templates`, { page }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'interview-templates'] });
  const setStatus = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.post(`/orgs/${orgId}/interviews/templates/${id}/status`, { status }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const clean = (p: Record<string, unknown>) => ({ ...p, role: p.role || null, companyName: p.companyName || null, instructions: p.instructions || null, durationMinutes: p.durationMinutes || null, skills: p.skills ?? [] });
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">{ai.data && !ai.data.configured ? 'AI is not configured on this server, so students cannot start interviews yet.' : 'Published templates can be started by students; any template can be assigned to students in your scope.'}</p>
        <Button onClick={() => setEditing('new')}><LuPlus /> New template</Button>
      </div>
      <Card>
        {list.isLoading ? <TableSkeleton rows={4} cols={4} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? <EmptyState icon={<LuMessagesSquare />} title="No templates yet" description="Create one to give students a structured mock interview." /> : (
          <>
            <ul className="divide-y">
              {list.data!.items.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0"><div className="truncate text-sm font-medium">{t.title} <Badge tone={t.status === 'PUBLISHED' ? 'success' : t.status === 'DRAFT' ? 'neutral' : 'warning'}>{humanize(t.status)}</Badge></div>
                    <div className="text-xs text-muted-foreground">{KIND_LABEL[t.kind]} · {humanize(t.difficulty)} · {t.questionCount} questions · {t.sessionCount} session{t.sessionCount === 1 ? '' : 's'}{t.averageScore != null ? ` · average ${t.averageScore}/100 (${t.scoredSessions})` : ''}</div></div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => setAudience(t)}>Audience</Button>
                    <Button size="sm" variant="outline" disabled={t.status === 'ARCHIVED'} onClick={() => setAssigning(t)}>Assign</Button>
                    {t.status === 'PUBLISHED' ? <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: t.id, status: 'ARCHIVED' })}>Archive</Button> : <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: t.id, status: 'PUBLISHED' })}>Publish</Button>}
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleting(t)}>Delete</Button>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === 'new' ? 'New interview template' : 'Edit template'}
        fields={templateFields}
        initial={editing === 'new' || !editing ? { kind: 'TECHNICAL', difficulty: 'MEDIUM', questionCount: 5 } : (editing as unknown as Record<string, unknown>)}
        onSubmit={async (p) => { if (editing === 'new') await api.post(`/orgs/${orgId}/interviews/templates`, clean(p)); else await api.patch(`/orgs/${orgId}/interviews/templates/${(editing as InterviewTemplate).id}`, clean(p)); refresh(); }}
      />
      {assigning && <AssignDialog template={assigning} onClose={() => setAssigning(null)} />}
      {audience && <AudienceDialog template={audience} onClose={() => setAudience(null)} />}
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this template?" description="Students can no longer start it. Interviews already taken keep their transcripts and feedback." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </>
  );
}

function AudienceDialog({ template, onClose }: { template: InterviewTemplate; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [aud, setAud] = useState({ departmentIds: template.departmentIds ?? [], batchIds: template.batchIds ?? [] });
  const m = useMutation({
    mutationFn: () => api.patch(`/orgs/${orgId}/interviews/templates/${template.id}`, aud),
    onSuccess: () => { toast.success('Audience saved'); qc.invalidateQueries({ queryKey: ['org', orgId, 'interview-templates'] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Who can start “{template.title}”?</DialogTitle><DialogDescription>Students outside these departments and batches will not see it. Leave everything unticked for all students. Assigned students can always start it.</DialogDescription></DialogHeader>
        <DialogBody><AudiencePicker departmentIds={aud.departmentIds} batchIds={aud.batchIds} onChange={setAud} /></DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignDialog({ template, onClose }: { template: InterviewTemplate; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [target, setTarget] = useState<{ type: 'INDIVIDUAL' | 'DEPARTMENT' | 'BATCH' | 'GROUP' | 'PATH'; refIds: string[] }>({ type: 'DEPARTMENT', refIds: [] });
  const [due, setDue] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<{ matched: number; added: number; alreadyAssigned: number }>(`/orgs/${orgId}/interviews/templates/${template.id}/assign`, { ...target, dueAt: due ? new Date(due).toISOString() : null }),
    onSuccess: (r) => { toast.success(`Assigned to ${r.added} student${r.added === 1 ? '' : 's'}${r.alreadyAssigned ? ` (${r.alreadyAssigned} already had it)` : ''}`); qc.invalidateQueries({ queryKey: ['org', orgId, 'interview-templates'] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Assign “{template.title}”</DialogTitle><DialogDescription>Only students inside your own scope can be selected. Each student gets an unstarted interview they begin when ready.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <TargetPicker types={['DEPARTMENT', 'BATCH', 'GROUP', 'PATH', 'INDIVIDUAL']} value={target} onChange={setTarget} />
          <Field label="Due date (optional)" htmlFor="as-due"><Input id="as-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="w-64" /></Field>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!target.refIds.length} onClick={() => m.mutate()}>Assign</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StaffSession() {
  const { orgId, path } = useOrg();
  const { sessionId } = useParams();
  const qc = useQueryClient();
  const key = ['org', orgId, 'interview-staff', sessionId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<InterviewView>(`/orgs/${orgId}/interviews/sessions/${sessionId}`) });
  const [comment, setComment] = useState('');
  const [rating, setRating] = useState('');
  const review = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/interviews/sessions/${sessionId}/reviews`, { comment: comment.trim(), rating: rating ? Number(rating) : null }),
    onSuccess: () => { toast.success('Review added. The student has been notified.'); setComment(''); setRating(''); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <TableSkeleton rows={4} cols={1} />;
  if (q.error || !q.data) return <ErrorState error={q.error ?? new Error('Not found')} onRetry={q.refetch} />;
  const v = q.data;
  const finished = v.session.status === 'COMPLETED' || v.session.status === 'EXPIRED';
  return (
    <>
      <PageHeader title={v.student?.fullName ?? 'Student'} description={`${v.session.title ?? KIND_LABEL[v.session.kind]} · ${humanize(v.session.difficulty)} · ${v.student?.department ?? ''} ${v.student?.studentId ?? ''}`} eyebrow={<Link to={path('/interviews')} className="hover:underline">Mock interviews</Link>} actions={<Badge tone={STATUS_TONE[v.session.status]}>{humanize(v.session.status)}</Badge>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Card>
          <CardHeader><CardTitle className="text-base">Transcript</CardTitle><CardDescription>AI scores per answer are shown to staff only.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {v.turns.map((t) => (
              <div key={t.id} className={cn('rounded-lg px-3 py-2 text-sm', t.speaker === 'CANDIDATE' ? 'bg-primary/10' : 'bg-muted')}>
                <div className="mb-0.5 text-[11px] font-semibold uppercase text-muted-foreground">{t.speaker === 'CANDIDATE' ? 'Student' : t.kind === 'FOLLOW_UP' ? 'Interviewer · follow-up' : 'Interviewer'}{t.modality === 'VOICE' && ' · dictated by voice (transcript)'}</div>
                <p className="whitespace-pre-wrap">{t.content}</p>
                {t.evaluation && <div className="mt-2 border-t pt-1.5 text-xs text-muted-foreground"><span className="font-medium text-foreground">AI score {t.evaluation.score}/10</span>{t.evaluation.gaps.length > 0 && <> · Gaps: {t.evaluation.gaps.join('; ')}</>}</div>}
              </div>
            ))}
            {!v.turns.length && <p className="text-sm text-muted-foreground">The student has not started yet.</p>}
          </CardContent>
        </Card>
        <div className="space-y-4">
          {v.feedback ? <FeedbackPanel fb={v.feedback} score={v.session.overallScore} disclaimer={v.disclaimer} /> : <Card><CardContent className="py-6 text-sm text-muted-foreground">{finished ? 'No AI feedback is available for this session.' : 'Feedback appears when the student finishes.'}</CardContent></Card>}
          {v.reviews.length > 0 && <ReviewsCard reviews={v.reviews} />}
          {finished && (
            <Card>
              <CardHeader><CardTitle className="text-base">Add your review</CardTitle><CardDescription>Visible to the student.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                <Field label="Comment" htmlFor="ir-c"><Textarea id="ir-c" rows={4} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} /></Field>
                <Field label="Rating (optional)" htmlFor="ir-r"><Select id="ir-r" value={rating} onChange={(e) => setRating(e.target.value)} className="w-32"><option value="">None</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} / 5</option>)}</Select></Field>
                <Button loading={review.isPending} disabled={!comment.trim()} onClick={() => review.mutate()}>Save review</Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
