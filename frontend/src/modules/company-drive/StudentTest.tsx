/** Student side of a company test: the card on the drive page and the test itself. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Input, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { ErrorState, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDateTime } from '@/lib/utils';
import type { TestQuestionType } from './testTypes';
import { openCamera, openScreen, stopStream, type CaptureKind, type Streams } from './proctoring';
import { useProctoring } from './useProctoring';

interface Summary { id: string; title: string; instructions: string | null; durationMinutes: number; opensAt: string; closesAt: string; questionCount: number; capture: boolean; state: 'UPCOMING' | 'OPEN' | 'IN_PROGRESS' | 'SUBMITTED' | 'MISSED' }
type Answer = Record<string, unknown> | null;
interface Paper { capture: boolean; sessionKey: string; title: string; deadlineAt: string; serverNow: string; questions: { id: string; type: TestQuestionType; prompt: string; marks: number; negativeMarks: number; options?: { id: string; text: string }[]; response: Answer }[] }
const STATE = { UPCOMING: 'Not open yet', OPEN: 'Open now', IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', MISSED: 'Closed' } as const;

export function StudentTestsCard({ driveId }: { driveId: string }) {
  const { orgId, path } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'opportunity', driveId, 'tests'], queryFn: () => api.get<{ items: Summary[] }>(`/orgs/${orgId}/company-drive/journey/${driveId}/tests`), retry: false });
  if (!q.data?.items.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Online test</CardTitle></CardHeader>
      <CardContent className="space-y-3 pt-0">
        {q.data.items.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-medium">{t.title} <Badge tone={t.state === 'OPEN' || t.state === 'IN_PROGRESS' ? 'primary' : 'neutral'}>{STATE[t.state]}</Badge></div>
              <div className="text-xs text-muted-foreground">{t.durationMinutes} minutes · {t.questionCount} questions · {formatDateTime(t.opensAt)} to {formatDateTime(t.closesAt)}</div>
            </div>
            {(t.state === 'OPEN' || t.state === 'IN_PROGRESS') && <Button size="sm" asChild><Link to={path(`/company-test/${t.id}`)}>{t.state === 'OPEN' ? 'Read the rules' : 'Continue'}</Link></Button>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function CompanyTestPage() {
  const { testId = '' } = useParams();
  const { orgId, path } = useOrg();
  const base = `/orgs/${orgId}/company-drive/my-tests/${testId}`;
  const info = useQuery({ queryKey: ['org', orgId, 'company-test', testId], queryFn: () => api.get<Summary>(base), retry: false, refetchOnWindowFocus: false, gcTime: 0 });
  const [agreed, setAgreed] = useState(false);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  // Every camera and screen stream opened for this test. Leaving the page switches them all off.
  const held = useRef<MediaStream[]>([]);
  useEffect(() => () => held.current.forEach(stopStream), []);
  const keep = useCallback((stream: MediaStream) => { held.current.push(stream); }, []);
  const choose = async (kind: CaptureKind) => {
    try {
      const stream = await (kind === 'CAMERA' ? openCamera() : openScreen());
      keep(stream);
      (kind === 'CAMERA' ? setCamera : setScreen)(stream);
    } catch (e) {
      toast.error(e instanceof DOMException ? `${kind === 'CAMERA' ? 'Camera' : 'Screen sharing'} was not allowed` : errorMessage(e));
    }
  };
  const start = useMutation({ mutationFn: () => api.post<Paper>(`${base}/start`, { acknowledge: true, captureConsent: Boolean(info.data?.capture) }), onSuccess: setPaper, onError: (e) => toast.error(errorMessage(e)) });
  const begin = () => {
    // Has to be asked for directly from the click. Some browsers refuse, and the test still works.
    document.documentElement.requestFullscreen?.().catch(() => undefined);
    start.mutate();
  };
  const finish = useCallback((message: string) => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    setPaper(null);
    held.current.forEach(stopStream);
    setEnded(message);
  }, []);

  if (ended) return <Card className="mx-auto max-w-xl"><CardHeader><CardTitle>{ended}</CardTitle><CardDescription>You’ll see the outcome on the drive page once the placement office publishes this round.</CardDescription></CardHeader><CardContent className="pt-0"><Button asChild><Link to={path('/opportunities')}>Back to opportunities</Link></Button></CardContent></Card>;
  if (paper) return <Runner paper={paper} streams={paper.capture && camera && screen ? { camera, screen } : null} base={base} onEnd={finish} keep={keep} />;
  if (info.isLoading) return <Card><TableSkeleton rows={5} /></Card>;
  if (info.error || !info.data) return <Card><ErrorState error={info.error} onRetry={info.refetch} /></Card>;
  const t = info.data;
  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader><CardTitle>{t.title}</CardTitle><CardDescription>{t.durationMinutes} minutes · {t.questionCount} questions · closes {formatDateTime(t.closesAt)}</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0 text-sm">
        {t.instructions && <p className="whitespace-pre-line rounded-md bg-muted/50 px-3 py-2">{t.instructions}</p>}
        <ul className="list-disc space-y-1 pl-5">
          <li>The timer runs on the server and keeps running if you close the page.</li>
          <li>Answers save as you go. Only one window can answer at a time.</li>
          <li>Copying, pasting and right-clicking are blocked.</li>
          <li><strong>Recorded, with the time:</strong> leaving this tab or window, leaving full screen, trying to copy, paste or right-click, and reopening the test.</li>
          <li>The placement office and the company can see that record. A person reviews it; it does not fail you by itself.</li>
          {t.capture ? (
            <>
              <li><strong>A photo from your camera and one of your whole screen</strong> are taken about every 30 seconds. Your screen photo shows whatever is on it, so close anything private.</li>
              <li>Your browser counts the faces in front of the camera. It does not recognise who they are. No video or sound is recorded.</li>
              <li><strong>Only placement office staff</strong> can open the photos, and each viewing is logged. The company sees how many there are, not the photos.</li>
              <li>Photos are deleted after 90 days, unless the office keeps them for an open dispute.</li>
              <li>If you can’t use a camera or share your screen, ask the placement office for a supervised alternative before the test closes.</li>
            </>
          ) : <li>Your camera, microphone and screen are not captured.</li>}
        </ul>
        {t.state === 'OPEN' || t.state === 'IN_PROGRESS' ? (
          <>
            <label className="flex items-start gap-3"><Checkbox className="mt-0.5" checked={agreed} onCheckedChange={(c) => setAgreed(c === true)} /><span>I have read these rules and agree to this record{t.capture ? ' and these photos' : ''} being kept for this drive.</span></label>
            {t.capture && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={!agreed || Boolean(camera)} onClick={() => choose('CAMERA')}>{camera ? '✓ Camera ready' : '1. Turn on camera'}</Button>
                <Button variant="outline" disabled={!agreed || Boolean(screen)} onClick={() => choose('SCREEN')}>{screen ? '✓ Screen shared' : '2. Share entire screen'}</Button>
                {camera && <Preview stream={camera} className="h-24 rounded-md border" />}
              </div>
            )}
            <Button disabled={!agreed || (t.capture && (!camera || !screen))} loading={start.isPending} onClick={begin}>{t.state === 'OPEN' ? 'Start test' : 'Continue test'}</Button>
          </>
        ) : <p className="font-medium">{STATE[t.state]}</p>}
      </CardContent>
    </Card>
  );
}

function Preview({ stream, className }: { stream: MediaStream; className: string }) {
  return <video className={className} muted playsInline autoPlay aria-label="Your camera" ref={(v) => { if (v && v.srcObject !== stream) v.srcObject = stream; }} />;
}

function Runner({ paper, streams, base, onEnd, keep }: { paper: Paper; streams: Streams | null; base: string; onEnd: (message: string) => void; keep: (s: MediaStream) => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(paper.questions.map((q) => [q.id, q.response])));
  const [left, setLeft] = useState(() => new Date(paper.deadlineAt).getTime() - new Date(paper.serverNow).getTime());
  const [confirming, setConfirming] = useState(false);
  const latest = useRef(answers);
  const timers = useRef(new Map<string, number>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const over = useRef(false);
  const key = paper.sessionKey;
  const watch = useProctoring(paper.capture, streams, base, key, keep);

  const stop = useCallback((message: string) => { if (!over.current) { over.current = true; onEnd(message); } }, [onEnd]);
  const save = useCallback((id: string) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    queue.current = queue.current.then(() => api.put(`${base}/answer`, { sessionKey: key, questionId: id, response: latest.current[id] ?? null }).catch((e) => {
      if (e instanceof ApiError && e.status === 409) stop(e.message);
      else toast.error(`Couldn’t save an answer: ${errorMessage(e)}`);
    }));
  }, [base, key, stop]);
  const change = (id: string, response: Answer, now: boolean) => {
    latest.current = { ...latest.current, [id]: response };
    setAnswers(latest.current);
    window.clearTimeout(timers.current.get(id));
    if (now) save(id);
    else timers.current.set(id, window.setTimeout(() => save(id), 600));
  };
  const submit = useCallback(async () => {
    [...timers.current.keys()].forEach(save);
    await queue.current;
    if (over.current) return;
    try {
      await api.post(`${base}/submit`, { sessionKey: key });
      stop('Your test is submitted');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) stop(e.message);
      else toast.error(errorMessage(e));
    }
  }, [base, key, save, stop]);

  useEffect(() => {
    const end = Date.now() + left;
    const t = window.setInterval(() => {
      const ms = end - Date.now();
      setLeft(Math.max(0, ms));
      if (ms <= 0) { window.clearInterval(t); void submit(); }
    }, 1000);
    return () => window.clearInterval(t);
    // The deadline is fixed for this session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const note = (kind: string) => { if (!over.current) api.post(`${base}/event`, { sessionKey: key, kind }).catch(() => undefined); };
    const hidden = () => { if (document.hidden) note('TAB_HIDDEN'); };
    const blur = () => note('WINDOW_BLUR');
    const full = () => { if (!document.fullscreenElement) note('FULLSCREEN_EXIT'); };
    const block = (kind: string) => (e: Event) => { e.preventDefault(); note(kind); toast.warning('That is turned off during the test, and was recorded.'); };
    const listeners: [EventTarget, string, (e: Event) => void][] = [
      [document, 'visibilitychange', hidden], [window, 'blur', blur], [document, 'fullscreenchange', full],
      [document, 'copy', block('COPY')], [document, 'cut', block('COPY')], [document, 'paste', block('PASTE')], [document, 'contextmenu', block('CONTEXT_MENU')],
    ];
    listeners.forEach(([target, type, fn]) => target.addEventListener(type, fn));
    return () => listeners.forEach(([target, type, fn]) => target.removeEventListener(type, fn));
  }, [base, key]);

  const done = Object.values(answers).filter(Boolean).length;
  const clock = `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')}`;
  return (
    <div className="fixed inset-0 z-40 select-none overflow-y-auto bg-background">
      <div className="sticky top-0 z-10 flex items-center gap-4 border-b bg-card px-5 py-3">
        <div className="min-w-0 flex-1 truncate font-semibold">{paper.title}</div>
        <span className="text-sm text-muted-foreground">{done}/{paper.questions.length} answered</span>
        <span className="font-mono text-lg tabular-nums" aria-label="Time left">{clock}</span>
        <Button size="sm" onClick={() => setConfirming(true)}>Submit</Button>
      </div>
      {watch.warning && <div role="alert" className="mx-auto mt-3 max-w-3xl rounded-lg border border-warning/35 bg-warning/10 px-4 py-2 text-sm">{watch.warning}</div>}
      {watch.camera && <Preview stream={watch.camera} className="fixed bottom-3 right-3 z-10 w-32 rounded-md border shadow-lg" />}
      {watch.stopped.length > 0 && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-background p-5" role="alertdialog" aria-label="Test paused">
          <Card className="max-w-md">
            <CardHeader><CardTitle>Test paused</CardTitle><CardDescription>The timer is still running. This was recorded. Turn it back on to continue.</CardDescription></CardHeader>
            <CardContent className="flex flex-wrap gap-2 pt-0">
              {watch.stopped.map((k) => <Button key={k} onClick={() => watch.restart(k).catch((e) => toast.error(errorMessage(e)))}>{k === 'CAMERA' ? 'Turn on camera' : 'Share entire screen'}</Button>)}
            </CardContent>
          </Card>
        </div>
      )}
      <ol className="mx-auto max-w-3xl space-y-5 p-5">
        {paper.questions.map((q, i) => {
          const chosen = (answers[q.id]?.optionIds as string[] | undefined) ?? [];
          return (
            <li key={q.id}>
              <Card>
                <CardHeader><CardTitle className="text-base">Question {i + 1}</CardTitle><CardDescription>{q.marks} mark{q.marks === 1 ? '' : 's'}{q.negativeMarks ? ` · ${q.negativeMarks} off if wrong` : ''}</CardDescription></CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="whitespace-pre-wrap text-sm">{q.prompt}</p>
                  {q.options?.map((o) => (
                    <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm">
                      <input type={q.type === 'MCQ_SINGLE' ? 'radio' : 'checkbox'} name={q.id} checked={chosen.includes(o.id)} onChange={(e) => {
                        const ids = q.type === 'MCQ_SINGLE' ? [o.id] : e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id);
                        change(q.id, ids.length ? { optionIds: ids } : null, true);
                      }} />
                      {o.text}
                    </label>
                  ))}
                  {q.type === 'NUMERIC' && <Input aria-label={`Answer ${i + 1}`} type="number" defaultValue={(q.response?.value as number | undefined) ?? ''} onChange={(e) => change(q.id, e.target.value === '' ? null : { value: Number(e.target.value) }, false)} />}
                  {q.type === 'SHORT_TEXT' && <Textarea aria-label={`Answer ${i + 1}`} rows={2} maxLength={2000} defaultValue={(q.response?.text as string | undefined) ?? ''} onChange={(e) => change(q.id, e.target.value ? { text: e.target.value } : null, false)} />}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ol>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Submit your test?" description={`${done} of ${paper.questions.length} answered. You can’t change anything afterwards.`} confirmLabel="Submit test" onConfirm={() => { setConfirming(false); void submit(); }} />
    </div>
  );
}
