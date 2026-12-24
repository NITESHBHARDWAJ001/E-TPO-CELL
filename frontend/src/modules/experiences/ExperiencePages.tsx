/** Interview experiences written by students and graduates, checked by staff, next to the college's own record of each company. */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuBookOpen, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type { EmploymentType } from '@/types/placements';
import { RequirePerm } from '../organization/shared';
import { EMPLOYMENT_LABEL, formatCtc } from '../placements/common';

interface Round { name: string; questions: string[]; notes?: string | null }
interface Experience { id: string; companyId: string; company: { id: string; name: string }; role: string; year: number; rounds: Round[]; outcome: 'SELECTED' | 'NOT_SELECTED' | 'WAITING'; difficulty: number; advice: string | null; anonymous: boolean; status: 'PENDING' | 'PUBLISHED' | 'REJECTED'; reviewNote: string | null; mine: boolean; author: { name: string; department: string | null; graduationYear: number | null } | null; createdAt: string }
type List = Paged<Experience> & { canReview: boolean; canWrite: boolean; waiting: number };
interface CompanyRow { id: string; name: string; industry: string | null; drives: number; experiences: number }
interface Brief { company: { id: string; name: string; industry: string | null; description: string | null }; drives: { id: string; title: string; publishedAt: string | null; employmentType: EmploymentType; ctcMinLpa: number | null; ctcMaxLpa: number | null; stages: { name: string }[] }[]; experiences: number; averageDifficulty: number | null; skills: { name: string; drives: number }[]; questions: { question: string; round: string; year: number }[] }

const OUTCOME = { SELECTED: ['Selected', 'success'], NOT_SELECTED: ['Not selected', 'neutral'], WAITING: ['Waiting for result', 'warning'] } as const;
const STATUS = { PENDING: ['Being checked', 'warning'], PUBLISHED: ['Published', 'success'], REJECTED: ['Needs changes', 'danger'] } as const;
const READ = ['placement.drive.read', 'alumni.read'];

export function ExperiencesPage() {
  return <RequirePerm perm={READ}><Experiences /></RequirePerm>;
}
export function CompanyBriefPage() {
  return <RequirePerm perm={READ}><Company /></RequirePerm>;
}

function Experiences() {
  const { orgId, path, me } = useOrg();
  const [params, setParams] = useSearchParams();
  const view = (['mine', 'waiting'].includes(params.get('view') ?? '') ? params.get('view') : 'companies') as 'companies' | 'mine' | 'waiting';
  const [find, setFind] = useState('');
  const student = me.userType === 'STUDENT_ALUMNI';
  const [writing, setWriting] = useState(false);
  const head = useQuery({ queryKey: ['org', orgId, 'experiences', 'head'], queryFn: () => api.get<List>(`/orgs/${orgId}/experiences`, { pageSize: 1 }) });
  const companies = useQuery({ queryKey: ['org', orgId, 'experience-companies', find], queryFn: () => api.get<{ items: CompanyRow[] }>(`/orgs/${orgId}/experiences/companies`, { q: find }).then((r) => r.items), enabled: view === 'companies' });
  return (
    <>
      <PageHeader title="Interview experiences" description="What companies asked here, from people who sat in the room. Staff read each one before it is published." actions={student && <Button onClick={() => setWriting(true)}><LuPlus /> Share yours</Button>} />
      <Tabs value={view} onValueChange={(v) => setParams(v === 'companies' ? {} : { view: v }, { replace: true })}>
        <TabsList><TabsTrigger value="companies">Companies</TabsTrigger>{student && <TabsTrigger value="mine">Mine</TabsTrigger>}{head.data?.canReview && <TabsTrigger value="waiting">To check{head.data.waiting > 0 && <Badge tone="warning">{head.data.waiting}</Badge>}</TabsTrigger>}</TabsList>
      </Tabs>
      <div className="mt-4">
        {view !== 'companies' ? <ExperienceList view={view} /> : (
          <Card>
            <div className="border-b p-3"><SearchInput value={find} onChange={setFind} placeholder="Find a company" className="w-full sm:w-72" /></div>
            {companies.isLoading ? <TableSkeleton rows={5} /> : companies.error ? <ErrorState error={companies.error} onRetry={companies.refetch} /> : !companies.data?.length ? <EmptyState icon={<LuBookOpen />} title={find ? 'No company by that name' : 'No companies yet'} description="Companies appear once your college has held a drive with them or someone has written about them." /> : (
              <ul className="divide-y">{companies.data.map((c) => <li key={c.id}><Link to={path(`/experiences/${c.id}`)} className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40"><span><span className="font-medium">{c.name}</span>{c.industry && <span className="block text-xs text-muted-foreground">{c.industry}</span>}</span><span className="shrink-0 text-right text-sm text-muted-foreground">{c.experiences} experience{c.experiences === 1 ? '' : 's'}<span className="block text-xs">{c.drives} drive{c.drives === 1 ? '' : 's'} here</span></span></Link></li>)}</ul>
            )}
          </Card>
        )}
      </div>
      {writing && <WriteDialog onClose={() => setWriting(false)} />}
    </>
  );
}

function Company() {
  const { orgId, path, me } = useOrg();
  const { companyId = '' } = useParams();
  const [writing, setWriting] = useState(false);
  const q = useQuery({ queryKey: ['org', orgId, 'experience-company', companyId], queryFn: () => api.get<Brief>(`/orgs/${orgId}/experiences/companies/${companyId}`) });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const b = q.data;
  return (
    <>
      <PageHeader eyebrow={<Link to={path('/experiences')} className="hover:underline">Interview experiences</Link>} title={b.company.name} description={b.company.industry ?? undefined} actions={me.userType === 'STUDENT_ALUMNI' && <Button onClick={() => setWriting(true)}><LuPlus /> Share yours</Button>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Experiences" value={b.experiences} />
        <StatCard label="How hard" value={b.averageDifficulty != null ? `${b.averageDifficulty} / 5` : '—'} hint="Average of what people said" />
        <StatCard label="Drives here" value={b.drives.length} hint={b.drives[0]?.publishedAt ? `Last one ${formatDate(b.drives[0].publishedAt)}` : undefined} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          {b.questions.length > 0 && <Card><CardHeader><CardTitle>Questions people were asked</CardTitle></CardHeader><CardContent className="pt-0"><ul className="max-h-96 divide-y overflow-y-auto">{b.questions.map((x, i) => <li key={i} className="py-2.5 text-sm">{x.question}<span className="block text-xs text-muted-foreground">{x.round}, {x.year}</span></li>)}</ul></CardContent></Card>}
          <ExperienceList view="published" companyId={companyId} />
        </div>
        <div className="space-y-5">
          <Card><CardHeader><CardTitle>From the college’s records</CardTitle><CardDescription>Past drives by this company.</CardDescription></CardHeader><CardContent className="pt-0">{!b.drives.length ? <p className="text-sm text-muted-foreground">No drives here yet.</p> : <ul className="space-y-4">{b.drives.map((d) => <li key={d.id} className="text-sm"><div className="font-medium">{d.title}</div><div className="text-muted-foreground">{EMPLOYMENT_LABEL[d.employmentType]} · {formatCtc(d.ctcMinLpa, d.ctcMaxLpa)}{d.publishedAt ? ` · ${formatDate(d.publishedAt, { month: 'short', year: 'numeric' })}` : ''}</div><div className="mt-1 text-xs">{d.stages.map((s) => s.name).join(' → ')}</div></li>)}</ul>}</CardContent></Card>
          {b.skills.length > 0 && <Card><CardHeader><CardTitle>Skills it asked for</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-1.5 pt-0">{b.skills.map((s) => <Badge key={s.name}>{s.name}{s.drives > 1 ? ` ×${s.drives}` : ''}</Badge>)}</CardContent></Card>}
        </div>
      </div>
      {writing && <WriteDialog companyId={companyId} onClose={() => setWriting(false)} />}
    </>
  );
}

function ExperienceList({ view, companyId }: { view: 'published' | 'mine' | 'waiting'; companyId?: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Experience | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [sendBack, setSendBack] = useState<Experience | null>(null);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['org', orgId, 'experiences', view, companyId ?? '', page], queryFn: () => api.get<List>(`/orgs/${orgId}/experiences`, { view, companyId, page }) });
  const refresh = () => ['experiences', 'experience-company', 'experience-companies'].forEach((k) => qc.invalidateQueries({ queryKey: ['org', orgId, k] }));
  const onError = (e: unknown) => { toast.error(errorMessage(e)); refresh(); };
  const review = useMutation({ mutationFn: (v: { id: string; decision: string; note?: string }) => api.post(`/orgs/${orgId}/experiences/${v.id}/review`, { decision: v.decision, note: v.note ?? null }), onSuccess: (_r, v) => { toast.success(v.decision === 'PUBLISH' ? 'Published' : 'Sent back to the writer'); setSendBack(null); setNote(''); refresh(); }, onError });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/experiences/${id}`), onSuccess: () => { toast.success('Deleted'); setRemoving(null); refresh(); }, onError });
  if (q.isLoading) return <Card><TableSkeleton rows={4} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  if (!q.data.items.length) return <Card><EmptyState icon={<LuBookOpen />} title={view === 'waiting' ? 'Nothing to check' : view === 'mine' ? 'You haven’t written one yet' : 'Nobody has written about this company yet'} description={view === 'waiting' ? undefined : 'Ten minutes of writing saves your juniors weeks of guessing.'} /></Card>;
  return (
    <div className="space-y-4">
      {q.data.items.map((e) => (
        <Card key={e.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">{view !== 'published' && `${e.company.name}: `}{e.role}, {e.year}<Badge tone={OUTCOME[e.outcome][1]}>{OUTCOME[e.outcome][0]}</Badge>{view === 'mine' && <Badge tone={STATUS[e.status][1]}>{STATUS[e.status][0]}</Badge>}</CardTitle>
            <CardDescription>{e.author ? [e.author.name, e.author.department, e.author.graduationYear && `class of ${e.author.graduationYear}`].filter(Boolean).join(', ') : 'Name withheld'}{e.anonymous && e.author ? ' (published without a name)' : ''} · difficulty {e.difficulty} of 5</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-0 text-sm">
            {view === 'mine' && e.status === 'REJECTED' && e.reviewNote && <p className="rounded-md border border-warning/35 bg-warning/10 px-3 py-2">The office asked for a change: {e.reviewNote}</p>}
            {e.rounds.map((r, i) => <div key={i}><div className="font-medium">{r.name}</div>{r.notes && <p className="whitespace-pre-line text-muted-foreground">{r.notes}</p>}{r.questions.length > 0 && <ul className="mt-1 list-inside list-disc">{r.questions.map((x, j) => <li key={j}>{x}</li>)}</ul>}</div>)}
            {e.advice && <div><div className="font-medium">Advice</div><p className="whitespace-pre-line">{e.advice}</p></div>}
            <div className="flex flex-wrap gap-2">
              {view === 'waiting' && <><Button size="sm" loading={review.isPending} onClick={() => review.mutate({ id: e.id, decision: 'PUBLISH' })}>Publish</Button><Button size="sm" variant="outline" onClick={() => setSendBack(e)}>Ask for changes</Button></>}
              {e.mine && <Button size="sm" variant="outline" onClick={() => setEditing(e)}><LuPencil /> Edit</Button>}
              {(e.mine || q.data!.canReview) && <Button size="sm" variant="ghost" onClick={() => setRemoving(e.id)}><LuTrash2 /> Delete</Button>}
            </div>
          </CardContent>
        </Card>
      ))}
      {q.data.totalPages > 1 && <Card><Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} /></Card>}
      {editing && <WriteDialog initial={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Delete this experience?" description="It can’t be brought back." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} />
      <Dialog open={!!sendBack} onOpenChange={(o) => !o && setSendBack(null)}>
        <DialogContent><DialogHeader><DialogTitle>Ask for changes</DialogTitle><DialogDescription>The writer reads this and can send it again.</DialogDescription></DialogHeader><DialogBody><Field label="What should they change?" htmlFor="sb-note" required><Textarea id="sb-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field></DialogBody><DialogFooter><Button variant="outline" onClick={() => setSendBack(null)}>Cancel</Button><Button loading={review.isPending} disabled={note.trim().length < 5} onClick={() => review.mutate({ id: sendBack!.id, decision: 'REJECT', note: note.trim() })}>Send back</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}

function WriteDialog({ initial, companyId, onClose }: { initial?: Experience; companyId?: string; onClose: () => void }) {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const companies = useQuery({ queryKey: ['org', orgId, 'experience-companies', ''], queryFn: () => api.get<{ items: CompanyRow[] }>(`/orgs/${orgId}/experiences/companies`).then((r) => r.items) });
  const [f, setF] = useState({ companyId: initial?.companyId ?? companyId ?? '', role: initial?.role ?? '', year: String(initial?.year ?? new Date().getFullYear()), outcome: initial?.outcome ?? 'SELECTED', difficulty: String(initial?.difficulty ?? 3), advice: initial?.advice ?? '', anonymous: initial?.anonymous ?? false });
  const [rounds, setRounds] = useState(initial?.rounds.map((r) => ({ name: r.name, questions: r.questions.join('\n'), notes: r.notes ?? '' })) ?? [{ name: '', questions: '', notes: '' }]);
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const setRound = (i: number, k: string, v: string) => setRounds((x) => x.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = useMutation({
    mutationFn: () => {
      const body = { companyId: f.companyId, role: f.role.trim(), year: Number(f.year), outcome: f.outcome, difficulty: Number(f.difficulty), advice: f.advice.trim() || null, anonymous: f.anonymous, rounds: rounds.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), questions: r.questions.split('\n').map((q) => q.trim()).filter((q) => q.length >= 3), notes: r.notes.trim() || null })) };
      return initial ? api.put(`/orgs/${orgId}/experiences/${initial.id}`, body) : api.post(`/orgs/${orgId}/experiences`, body);
    },
    onSuccess: () => { toast.success('Sent. It will be published once the placement office has read it.'); ['experiences', 'experience-company'].forEach((k) => qc.invalidateQueries({ queryKey: ['org', orgId, k] })); onClose(); if (!initial) navigate(path('/experiences?view=mine')); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ready = f.companyId && f.role.trim().length >= 2 && rounds.some((r) => r.name.trim().length >= 2);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{initial ? 'Edit your experience' : 'Share an interview experience'}</DialogTitle><DialogDescription>Write what you remember. Leave out interviewers’ names and anything the company asked you to keep private.</DialogDescription></DialogHeader>
        <DialogBody className="max-h-[65vh] space-y-4 overflow-y-auto">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company" htmlFor="we-c" required><Select id="we-c" value={f.companyId} onChange={(e) => set('companyId', e.target.value)}><option value="">Choose…</option>{initial && !companies.data?.some((c) => c.id === initial.companyId) && <option value={initial.companyId}>{initial.company.name}</option>}{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label="Role" htmlFor="we-r" required><Input id="we-r" maxLength={120} value={f.role} onChange={(e) => set('role', e.target.value)} /></Field>
            <Field label="Year" htmlFor="we-y" required><Input id="we-y" type="number" min={2000} max={new Date().getFullYear() + 1} value={f.year} onChange={(e) => set('year', e.target.value)} /></Field>
            <Field label="How it ended" htmlFor="we-o"><Select id="we-o" value={f.outcome} onChange={(e) => set('outcome', e.target.value)}>{Object.entries(OUTCOME).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <Field label="How hard was it?" htmlFor="we-d"><Select id="we-d" value={f.difficulty} onChange={(e) => set('difficulty', e.target.value)}>{['Very easy', 'Easy', 'Medium', 'Hard', 'Very hard'].map((l, i) => <option key={l} value={i + 1}>{l}</option>)}</Select></Field>
          </div>
          {rounds.map((r, i) => (
            <fieldset key={i} className="space-y-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">Round {i + 1}</legend>
              <div className="flex gap-2"><Input aria-label={`Round ${i + 1} name`} placeholder="e.g. Technical interview" maxLength={80} value={r.name} onChange={(e) => setRound(i, 'name', e.target.value)} /><Button size="icon" variant="ghost" aria-label={`Remove round ${i + 1}`} disabled={rounds.length === 1} onClick={() => setRounds((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button></div>
              <Field label="Questions, one per line" htmlFor={`we-q${i}`}><Textarea id={`we-q${i}`} rows={3} value={r.questions} onChange={(e) => setRound(i, 'questions', e.target.value)} /></Field>
              <Field label="What was it like?" htmlFor={`we-n${i}`}><Textarea id={`we-n${i}`} rows={2} maxLength={1500} value={r.notes} onChange={(e) => setRound(i, 'notes', e.target.value)} /></Field>
            </fieldset>
          ))}
          <Button size="sm" variant="outline" disabled={rounds.length >= 8} onClick={() => setRounds((x) => [...x, { name: '', questions: '', notes: '' }])}><LuPlus /> Add a round</Button>
          <Field label="Advice for juniors" htmlFor="we-a"><Textarea id="we-a" rows={3} maxLength={2000} value={f.advice} onChange={(e) => set('advice', e.target.value)} /></Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={f.anonymous} onChange={(e) => set('anonymous', e.target.checked)} /><span>Hide my name from other students<span className="block text-xs text-muted-foreground">Placement staff can still see who wrote it.</span></span></label>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!ready} onClick={() => save.mutate()}>Send for checking</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
