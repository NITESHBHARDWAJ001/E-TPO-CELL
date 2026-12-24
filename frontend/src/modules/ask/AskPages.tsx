/** Ask the placement office: a student's private questions, the staff queue, and answers the office shared with everyone. */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCircleHelp, LuPlus } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDateTime, timeAgo } from '@/lib/utils';
import type { Paged } from '@/types/api';
import { RequirePerm } from '../organization/shared';

type View = 'common' | 'mine' | 'waiting' | 'answered' | 'closed';
type Status = 'WAITING' | 'ANSWERED' | 'CLOSED';
interface Drive { id: string; title: string; company: { name: string } }
interface Row { id: string; status: Status; preview: string; lastMessageAt: string; published: boolean; drive: Drive | null; student: { name: string; studentId: string | null; department: string | null } | null }
interface Common { key: string | null; question: string; answer: string; publishedAt: string; drive: Drive | null }
type List<T> = Paged<T> & { canAnswer: boolean; canAsk: boolean; waiting: number };
interface Thread { id: string; status: Status; office: boolean; drive: Drive | null; student: { name: string; studentId: string | null; department: string | null }; published: { question: string; answer: string } | null; messages: { id: string; body: string; createdAt: string; fromOffice: boolean; author: string; mine: boolean }[] }

const STATUS = { WAITING: ['Waiting for an answer', 'warning'], ANSWERED: ['Answered', 'success'], CLOSED: ['Closed', 'neutral'] } as const;
const PERMS = ['placement.application.apply', 'placement.drive.manage'];
const aboutDrive = (d: Drive) => `${d.company.name}: ${d.title}`;

export function AskPage() {
  return <RequirePerm perm={PERMS}><Ask /></RequirePerm>;
}
export function QuestionPage() {
  return <RequirePerm perm={PERMS}><Question /></RequirePerm>;
}

function Ask() {
  const { orgId, me } = useOrg();
  const student = me.userType === 'STUDENT_ALUMNI';
  const [params, setParams] = useSearchParams();
  const views: [View, string][] = student ? [['common', 'Common questions'], ['mine', 'My questions']] : [['waiting', 'Waiting'], ['answered', 'Answered'], ['closed', 'Closed'], ['common', 'Common questions']];
  const view = views.find(([v]) => v === params.get('view'))?.[0] ?? views[0]![0];
  const [find, setFind] = useState('');
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['org', orgId, 'ask', view, find, page], queryFn: () => api.get<List<Row> | List<Common>>(`/orgs/${orgId}/office-questions`, { view, q: find, page }) });
  return (
    <>
      <PageHeader title={student ? 'Ask the placement office' : 'Student questions'} description={student ? 'Your question goes only to the staff who look after your department. Check the common questions first.' : 'Questions from students you look after. Share an answer with everyone when it would help others.'} actions={student && <Button onClick={() => setAsking(true)}><LuPlus /> Ask a question</Button>} />
      <Tabs value={view} onValueChange={(v) => { setPage(1); setParams({ view: v }, { replace: true }); }}>
        <TabsList>{views.map(([v, label]) => <TabsTrigger key={v} value={v}>{label}{v === 'waiting' && Boolean(q.data?.waiting) && <Badge tone="warning">{q.data!.waiting}</Badge>}</TabsTrigger>)}</TabsList>
      </Tabs>
      <div className="mt-4 space-y-4">
        <SearchInput value={find} onChange={(v) => { setFind(v); setPage(1); }} placeholder={view === 'common' || student ? 'Search questions' : 'Search questions or students'} className="w-full sm:w-80" />
        {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : q.error || !q.data ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data.items.length ? (
          <Card><EmptyState icon={<LuCircleHelp />} title={find ? 'Nothing matches' : view === 'waiting' ? 'Nobody is waiting' : view === 'common' ? 'No common questions yet' : view === 'mine' ? 'You haven’t asked anything yet' : 'Nothing here'} description={!find && view === 'common' ? (student ? 'Answers that help everyone appear here.' : 'Open an answered question and choose “Share with everyone”.') : undefined} /></Card>
        ) : view === 'common' ? <CommonList items={q.data.items as Common[]} /> : (
          <Card><ul className="divide-y">{(q.data.items as Row[]).map((r) => <QuestionRow key={r.id} r={r} />)}</ul></Card>
        )}
        {q.data && q.data.totalPages > 1 && <Card><Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} /></Card>}
      </div>
      {asking && <AskDialog onClose={() => setAsking(false)} />}
    </>
  );
}

function QuestionRow({ r }: { r: Row }) {
  const { path } = useOrg();
  return (
    <li><Link to={path(`/ask/${r.id}`)} className="block px-4 py-3 hover:bg-muted/40">
      <div className="flex items-start justify-between gap-3"><span className="line-clamp-2 min-w-0 font-medium">{r.preview}</span><Badge tone={STATUS[r.status][1]} className="shrink-0">{STATUS[r.status][0]}</Badge></div>
      <div className="mt-1 text-xs text-muted-foreground">{[r.student && [r.student.name, r.student.department].filter(Boolean).join(', '), r.drive && aboutDrive(r.drive), timeAgo(r.lastMessageAt), r.published && 'shared with everyone'].filter(Boolean).join(' · ')}</div>
    </Link></li>
  );
}

function CommonList({ items, hideDrive }: { items: Common[]; hideDrive?: boolean }) {
  const { path } = useOrg();
  return (
    <Card><ul className="divide-y">{items.map((c, i) => (
      <li key={c.key ?? i} className="px-4 py-3 text-sm">
        <div className="font-medium">{c.question}</div>
        <p className="mt-1 whitespace-pre-line">{c.answer}</p>
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">{!hideDrive && c.drive && <span>{aboutDrive(c.drive)}</span>}{c.key && <Link to={path(`/ask/${c.key}`)} className="text-primary hover:underline">Open the conversation</Link>}</div>
      </li>
    ))}</ul></Card>
  );
}

/** On a drive's page: what others already asked about it, and a way to ask something new. */
export function DriveQuestions({ driveId, name }: { driveId: string; name: string }) {
  const { orgId } = useOrg();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['org', orgId, 'ask', 'drive', driveId], queryFn: () => api.get<List<Common>>(`/orgs/${orgId}/office-questions`, { driveId, pageSize: 10 }) });
  return (
    <Card>
      <CardHeader><CardTitle>Questions about this drive</CardTitle><CardDescription>Your question is private. The office may share the answer, without your name, if it helps others.</CardDescription></CardHeader>
      <CardContent className="space-y-3 pt-0">
        {Boolean(q.data?.items.length) && <CommonList items={q.data!.items} hideDrive />}
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}><LuCircleHelp /> Ask the placement office</Button>
      </CardContent>
      {asking && <AskDialog driveId={driveId} about={name} onClose={() => setAsking(false)} />}
    </Card>
  );
}

function AskDialog({ driveId, about, onClose }: { driveId?: string; about?: string; onClose: () => void }) {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [body, setBody] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<{ id: string }>(`/orgs/${orgId}/office-questions`, { body: body.trim(), driveId: driveId ?? null }),
    onSuccess: (r) => { toast.success('Sent. You’ll be notified when they answer.'); void qc.invalidateQueries({ queryKey: ['org', orgId, 'ask'] }); onClose(); navigate(path(`/ask/${r.id}`)); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Ask the placement office</DialogTitle><DialogDescription>{about ? `About ${about}. ` : ''}Only you and the staff who look after your department can read this.</DialogDescription></DialogHeader>
      <DialogBody><Field label="Your question" htmlFor="ask-body" required><Textarea id="ask-body" rows={5} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></Field></DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={body.trim().length < 5} loading={m.isPending} onClick={() => m.mutate()}>Send</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function Question() {
  const { questionId = '' } = useParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'ask', 'one', questionId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Thread>(`/orgs/${orgId}/office-questions/${questionId}`), refetchInterval: 30_000 });
  const [text, setText] = useState('');
  const [sharing, setSharing] = useState(false);
  const base = `/orgs/${orgId}/office-questions/${questionId}`;
  const done = { onError: (e: unknown) => toast.error(errorMessage(e)), onSettled: () => qc.invalidateQueries({ queryKey: ['org', orgId, 'ask'] }) };
  const send = useMutation({ mutationFn: () => api.post(`${base}/messages`, { body: text.trim() }), ...done, onSuccess: () => setText('') });
  const close = useMutation({ mutationFn: () => api.post(`${base}/close`), ...done, onSuccess: () => toast.success('Closed') });
  const unshare = useMutation({ mutationFn: () => api.delete(`${base}/published`), ...done, onSuccess: () => toast.success('No longer shared') });
  const end = useRef<HTMLDivElement>(null);
  const count = q.data?.messages.length ?? 0;
  useEffect(() => { if (count > 3) end.current?.scrollIntoView({ block: 'nearest' }); }, [count]);
  if (q.isLoading) return <Card><TableSkeleton rows={5} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const t = q.data;
  const answered = t.messages.some((m) => m.fromOffice);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow={<Link to={path('/ask')} className="hover:underline">{t.office ? 'Student questions' : 'Ask the placement office'}</Link>}
        title={t.office ? t.student.name : 'Your question'}
        description={[t.office && [t.student.studentId, t.student.department].filter(Boolean).join(', '), t.drive && `About ${aboutDrive(t.drive)}`].filter(Boolean).join(' · ') || undefined}
        actions={<><Badge tone={STATUS[t.status][1]}>{STATUS[t.status][0]}</Badge>{t.office && answered && !t.published && <Button size="sm" variant="outline" onClick={() => setSharing(true)}>Share with everyone</Button>}{t.status !== 'CLOSED' && <Button size="sm" variant="ghost" loading={close.isPending} onClick={() => close.mutate()}>Close</Button>}</>}
      />
      {t.office && t.published && <Card className="mb-4"><CardHeader><CardTitle>Shared with everyone</CardTitle><CardDescription>Students see this wording, without the student’s name.</CardDescription></CardHeader><CardContent className="space-y-2 pt-0 text-sm"><div className="font-medium">{t.published.question}</div><p className="whitespace-pre-line">{t.published.answer}</p><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setSharing(true)}>Edit</Button><Button size="sm" variant="ghost" loading={unshare.isPending} onClick={() => unshare.mutate()}>Stop sharing</Button></div></CardContent></Card>}
      <ol className="space-y-3" aria-label="Messages">
        {t.messages.map((m) => (
          <li key={m.id} className={cn('flex', m.fromOffice === t.office ? 'justify-end' : 'justify-start')}>
            <div className={cn('max-w-[85%] rounded-xl border px-4 py-2.5 text-sm', m.fromOffice ? 'bg-primary/5' : 'bg-card')}>
              <div className="text-xs text-muted-foreground">{m.mine ? 'You' : m.author}{m.fromOffice ? ', placement office' : ''} · {formatDateTime(m.createdAt)}</div>
              <p className="mt-1 whitespace-pre-line break-words">{m.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div ref={end} />
      <form className="mt-4 space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(); }}>
        <Field label={t.office ? 'Your answer' : 'Add something'} htmlFor="ask-reply" hint={t.status === 'CLOSED' ? 'Sending a message opens the question again.' : undefined}><Textarea id="ask-reply" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Button type="submit" disabled={!text.trim()} loading={send.isPending}>Send</Button>
      </form>
      {sharing && <ShareDialog t={t} base={base} onClose={() => setSharing(false)} />}
    </div>
  );
}

function ShareDialog({ t, base, onClose }: { t: Thread; base: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [question, setQuestion] = useState(t.published?.question ?? t.messages[0]?.body.slice(0, 500) ?? '');
  const [answer, setAnswer] = useState(t.published?.answer ?? [...t.messages].reverse().find((m) => m.fromOffice)?.body ?? '');
  const m = useMutation({ mutationFn: () => api.put(`${base}/published`, { question: question.trim(), answer: answer.trim() }), onSuccess: () => { toast.success('Shared with everyone'); void qc.invalidateQueries({ queryKey: ['org', orgId, 'ask'] }); onClose(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Share this answer</DialogTitle><DialogDescription>Every student at your college will read exactly this{t.drive ? ', here and on the drive’s page' : ''}. Reword it so nothing points to {t.student.name}.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-4"><Field label="Question" htmlFor="sh-q" required><Input id="sh-q" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} /></Field><Field label="Answer" htmlFor="sh-a" required><Textarea id="sh-a" rows={5} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} /></Field></DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={question.trim().length < 10 || answer.trim().length < 2} loading={m.isPending} onClick={() => m.mutate()}>Share</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}
