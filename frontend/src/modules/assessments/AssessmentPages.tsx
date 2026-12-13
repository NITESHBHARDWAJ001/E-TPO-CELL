import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuSparkles, LuArrowDown, LuArrowUp, LuCircleCheck, LuCircleX, LuClock, LuListChecks, LuPlus, LuTrash2, LuTriangleAlert } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, KeyValue, PageHeader, Pagination, SearchInput, StatCard, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDateTime, humanize } from '@/lib/utils';
import type { Paged } from '@/types/api';
import type {
  AssessmentAnalytics, AssessmentKind, AssessmentListItem, AssessmentStaffDetail, AssessmentStudentDetail, AttemptQuestion, AttemptView, Difficulty, MyAttemptRow,
  QuestionDetail, QuestionListItem, QuestionMeta, QuestionType, RandomRule, ResultRow, StaffAttemptView,
} from '@/types/learning';
import { RequirePerm } from '../organization/shared';
import { FormFields, toFormValues, toPayload, type FieldDef } from '../students/form';
import { AudiencePicker, ProgressBar } from '../learning/common';
import { GenerateQuestionsDialog, useAiStatus } from '../ai/AiDrafts';

const TYPE_LABEL: Record<QuestionType, string> = { MCQ_SINGLE: 'Multiple choice (one answer)', MCQ_MULTI: 'Multiple choice (several answers)', NUMERIC: 'Numeric', SHORT_TEXT: 'Short text', CODING: 'Coding' };
const KIND_LABEL: Record<AssessmentKind, string> = { PRACTICE: 'Practice', QUIZ: 'Topic quiz', TIMED_TEST: 'Timed test', MOCK_EXAM: 'Mock exam', COMPANY: 'Company-specific' };
const DIFF_TONE = { EASY: 'success', MEDIUM: 'warning', HARD: 'danger' } as const;
const STATUS_TONE = { DRAFT: 'neutral', PUBLISHED: 'success', CLOSED: 'warning' } as const;

// ───────────────────────── Question bank ─────────────────────────

export function QuestionBankPage() {
  return <RequirePerm perm="assessment.manage"><BankInner /></RequirePerm>;
}

function BankInner() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [f, setF] = useState({ q: '', type: '', category: '', difficulty: '', archived: 'false' });
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<null | 'new' | string>(null);
  const [generating, setGenerating] = useState(false);
  const aiStatus = useAiStatus();
  const [deleting, setDeleting] = useState<QuestionListItem | null>(null);
  useEffect(() => setPage(1), [f]);
  const meta = useQuery({ queryKey: ['org', orgId, 'question-meta'], queryFn: () => api.get<QuestionMeta>(`/orgs/${orgId}/questions/meta`) });
  const query = { q: f.q || undefined, type: f.type || undefined, category: f.category || undefined, difficulty: f.difficulty || undefined, archived: f.archived, page };
  const list = useQuery({ queryKey: ['org', orgId, 'questions', query], queryFn: () => api.get<Paged<QuestionListItem>>(`/orgs/${orgId}/questions`, query) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'questions'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'question-meta'] }); };
  const archive = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => api.post(`/orgs/${orgId}/questions/${id}/archive`, { archived }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const markReviewed = useMutation({
    mutationFn: (id: string) => api.post(`/orgs/${orgId}/questions/${id}/review`),
    onSuccess: () => { refresh(); toast.success('Marked as reviewed'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/questions/${id}`),
    onSuccess: () => { setDeleting(null); refresh(); toast.success('Question deleted'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Question bank" description="Reusable questions for assessments: aptitude, logical, verbal, technical, programming and company-specific." actions={<div className="flex gap-2">{aiStatus.data?.configured && <Button variant="outline" onClick={() => setGenerating(true)}><LuSparkles /> Generate with AI</Button>}<Button onClick={() => setDialog('new')}><LuPlus /> New question</Button></div>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={f.q} onChange={(q) => setF((s) => ({ ...s, q }))} placeholder="Search questions" className="w-full sm:w-64" />
        <Select value={f.type} onChange={(e) => setF((s) => ({ ...s, type: e.target.value }))} className="w-44" aria-label="Type"><option value="">All types</option>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select value={f.category} onChange={(e) => setF((s) => ({ ...s, category: e.target.value }))} className="w-40" aria-label="Category"><option value="">All categories</option>{(meta.data?.categories ?? []).map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
        <Select value={f.difficulty} onChange={(e) => setF((s) => ({ ...s, difficulty: e.target.value }))} className="w-36" aria-label="Difficulty"><option value="">Any difficulty</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></Select>
        <Select value={f.archived} onChange={(e) => setF((s) => ({ ...s, archived: e.target.value }))} className="w-32" aria-label="Archived"><option value="false">Active</option><option value="true">Archived</option></Select>
      </div>
      <Card>
        {list.isLoading ? <TableSkeleton rows={6} cols={5} /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : !list.data!.items.length ? <EmptyState icon={<LuListChecks />} title="No questions" description="Add questions here, then pick them when building an assessment." /> : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Question</TH><TH>Type</TH><TH>Category</TH><TH>Difficulty</TH><TH>Marks</TH><TH>Used</TH><TH className="w-40" /></TR></THead>
                <TBody>
                  {list.data!.items.map((x) => (
                    <TR key={x.id}>
                      <TD className="max-w-md"><button type="button" className="text-left text-sm font-medium hover:underline" onClick={() => setDialog(x.id)}>{x.prompt}</button>{x.aiGenerated && <div className="mt-1">{x.reviewedAt ? <Badge tone="success">AI draft · reviewed</Badge> : <Badge tone="warning">AI draft · needs review</Badge>}</div>}</TD>
                      <TD className="text-xs">{TYPE_LABEL[x.type]}</TD>
                      <TD className="text-sm">{humanize(x.category)}{x.topic && <div className="text-xs text-muted-foreground">{x.topic}</div>}</TD>
                      <TD><Badge tone={DIFF_TONE[x.difficulty]}>{humanize(x.difficulty)}</Badge></TD>
                      <TD className="tabular text-sm">{x.marks}{x.negativeMarks ? ` (−${x.negativeMarks})` : ''}</TD>
                      <TD className="tabular text-sm">{x.usedIn}</TD>
                      <TD>
                        <div className="flex justify-end gap-1">
                          {x.aiGenerated && !x.reviewedAt && <Button size="sm" variant="outline" loading={markReviewed.isPending && markReviewed.variables === x.id} onClick={() => markReviewed.mutate(x.id)}>Mark reviewed</Button>}
                          <Button size="sm" variant="ghost" onClick={() => archive.mutate({ id: x.id, archived: !x.archivedAt })}>{x.archivedAt ? 'Restore' : 'Archive'}</Button>
                          {!x.usedIn && !x.answered && <Button size="icon-sm" variant="ghost" aria-label="Delete question" onClick={() => setDeleting(x)}><LuTrash2 /></Button>}
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            <Pagination page={list.data!.page} totalPages={list.data!.totalPages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <GenerateQuestionsDialog open={generating} onOpenChange={setGenerating} onSaved={refresh} />
      <QuestionDialog target={dialog} meta={meta.data} onClose={() => setDialog(null)} onSaved={refresh} />
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this question?" description="Only unused questions can be deleted; used ones are archived instead." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </>
  );
}

interface QForm {
  type: QuestionType;
  prompt: string;
  category: string;
  topic: string;
  difficulty: Difficulty;
  marks: string;
  negativeMarks: string;
  explanation: string;
  options: { text: string; correct: boolean }[];
  numValue: string;
  numTol: string;
  accepted: string;
  caseSensitive: boolean;
  languages: string[];
  starter: Record<string, string>;
  tests: { input: string; expectedOutput: string; hidden: boolean }[];
}
const blankQ = (): QForm => ({ type: 'MCQ_SINGLE', prompt: '', category: '', topic: '', difficulty: 'MEDIUM', marks: '1', negativeMarks: '0', explanation: '', options: [{ text: '', correct: true }, { text: '', correct: false }], numValue: '', numTol: '0', accepted: '', caseSensitive: false, languages: ['python'], starter: {}, tests: [{ input: '', expectedOutput: '', hidden: false }] });

function toQForm(d: QuestionDetail): QForm {
  const base = { ...blankQ(), type: d.type, prompt: d.prompt, category: d.category, topic: d.topic ?? '', difficulty: d.difficulty, marks: String(d.marks), negativeMarks: String(d.negativeMarks), explanation: d.explanation ?? '' };
  if (d.type === 'MCQ_SINGLE' || d.type === 'MCQ_MULTI') base.options = d.options.map((o) => ({ text: o.text, correct: Boolean(d.answer.optionIds?.includes(o.id)) }));
  if (d.type === 'NUMERIC') { base.numValue = String(d.answer.value ?? ''); base.numTol = String(d.answer.tolerance ?? 0); }
  if (d.type === 'SHORT_TEXT') { base.accepted = (d.answer.accepted ?? []).join('\n'); base.caseSensitive = Boolean(d.answer.caseSensitive); }
  if (d.type === 'CODING') { base.languages = d.answer.languages ?? ['python']; base.starter = d.answer.starterCode ?? {}; base.tests = d.answer.testCases ?? base.tests; }
  return base;
}

function QuestionDialog({ target, meta, onClose, onSaved }: { target: null | 'new' | string; meta?: QuestionMeta; onClose: () => void; onSaved: () => void }) {
  const { orgId } = useOrg();
  const editId = target && target !== 'new' ? target : null;
  const detail = useQuery({ queryKey: ['org', orgId, 'question', editId], queryFn: () => api.get<QuestionDetail>(`/orgs/${orgId}/questions/${editId}`), enabled: Boolean(editId) });
  const [f, setF] = useState<QForm>(blankQ());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (target === 'new') { setF(blankQ()); setErrors({}); } }, [target]);
  useEffect(() => { if (detail.data) { setF(toQForm(detail.data)); setErrors({}); } }, [detail.data]);
  const locked = Boolean(detail.data?.answered);
  const set = <K extends keyof QForm>(k: K, v: QForm[K]) => setF((s) => ({ ...s, [k]: v }));
  const langs = meta?.languages ?? [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!f.prompt.trim()) errs.prompt = 'Required';
    if (!f.category.trim()) errs.category = 'Required';
    if (Object.keys(errs).length) return setErrors(errs);
    const body: Record<string, unknown> = {
      prompt: f.prompt.trim(), category: f.category.trim(), topic: f.topic.trim() || null, difficulty: f.difficulty, explanation: f.explanation.trim() || null,
    };
    if (!locked) {
      Object.assign(body, { type: f.type, marks: Number(f.marks), negativeMarks: Number(f.negativeMarks || 0) });
      if (f.type === 'MCQ_SINGLE' || f.type === 'MCQ_MULTI') body.options = f.options.map((o) => ({ text: o.text.trim(), correct: o.correct }));
      if (f.type === 'NUMERIC') body.numeric = { value: Number(f.numValue), tolerance: Number(f.numTol || 0) };
      if (f.type === 'SHORT_TEXT') body.shortText = { accepted: f.accepted.split('\n').map((s) => s.trim()).filter(Boolean), caseSensitive: f.caseSensitive };
      if (f.type === 'CODING') body.coding = { languages: f.languages, starterCode: Object.fromEntries(f.languages.filter((l) => f.starter[l]?.trim()).map((l) => [l, f.starter[l]])), testCases: f.tests };
      if ((f.type === 'MCQ_SINGLE' || f.type === 'MCQ_MULTI') && f.options.some((o) => !o.text.trim())) return setErrors({ options: 'Every option needs text' });
      if (f.type === 'NUMERIC' && f.numValue === '') return setErrors({ numeric: 'Enter the correct value' });
    }
    setBusy(true);
    try {
      if (editId) await api.patch(`/orgs/${orgId}/questions/${editId}`, body);
      else await api.post(`/orgs/${orgId}/questions`, body);
      toast.success('Question saved');
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const mcq = f.type === 'MCQ_SINGLE' || f.type === 'MCQ_MULTI';
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <form onSubmit={save} noValidate>
          <DialogHeader><DialogTitle>{editId ? 'Edit question' : 'New question'}</DialogTitle></DialogHeader>
          <DialogBody className="max-h-[70vh] space-y-4 overflow-y-auto">
            {editId && detail.isLoading ? <TableSkeleton rows={4} cols={2} /> : (
              <>
                {locked && <div className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-[13px]">Students have answered this question, so its type, options, answer and marks are locked. You can still fix wording, category and the explanation, or archive it and create a new version.</div>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Type" htmlFor="q-type"><Select id="q-type" value={f.type} disabled={locked || Boolean(editId)} onChange={(e) => set('type', e.target.value as QuestionType)}>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                  <Field label="Difficulty" htmlFor="q-diff"><Select id="q-diff" value={f.difficulty} onChange={(e) => set('difficulty', e.target.value as Difficulty)}><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></Select></Field>
                  <Field label="Category" htmlFor="q-cat" required error={errors.category} hint="e.g. Aptitude, Logical, Verbal, Technical, Programming"><Input id="q-cat" list="q-cats" value={f.category} onChange={(e) => set('category', e.target.value)} /><datalist id="q-cats">{(meta?.categories ?? []).map((c) => <option key={c} value={humanize(c)} />)}</datalist></Field>
                  <Field label="Topic" htmlFor="q-topic"><Input id="q-topic" list="q-topics" value={f.topic} onChange={(e) => set('topic', e.target.value)} /><datalist id="q-topics">{(meta?.topics ?? []).map((c) => <option key={c} value={c} />)}</datalist></Field>
                  <Field label="Marks" htmlFor="q-marks" error={errors.marks}><Input id="q-marks" type="number" step="0.25" min={0.25} value={f.marks} disabled={locked} onChange={(e) => set('marks', e.target.value)} /></Field>
                  <Field label="Negative marks" htmlFor="q-neg" hint="Deducted for a wrong objective answer. Blank answers are never penalised."><Input id="q-neg" type="number" step="0.25" min={0} value={f.negativeMarks} disabled={locked} onChange={(e) => set('negativeMarks', e.target.value)} /></Field>
                </div>
                <Field label="Question" htmlFor="q-prompt" required error={errors.prompt}><Textarea id="q-prompt" rows={4} value={f.prompt} onChange={(e) => set('prompt', e.target.value)} /></Field>
                {mcq && (
                  <div className="space-y-2">
                    <div className="text-sm font-medium">Options <span className="font-normal text-muted-foreground">— tick the correct {f.type === 'MCQ_SINGLE' ? 'one' : 'ones'}</span></div>
                    {f.options.map((o, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input type={f.type === 'MCQ_SINGLE' ? 'radio' : 'checkbox'} name="correct" className="size-4" aria-label={`Option ${i + 1} is correct`} disabled={locked} checked={o.correct} onChange={() => set('options', f.options.map((x, j) => (f.type === 'MCQ_SINGLE' ? { ...x, correct: i === j } : j === i ? { ...x, correct: !x.correct } : x)))} />
                        <Input aria-label={`Option ${i + 1}`} value={o.text} disabled={locked} onChange={(e) => set('options', f.options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                        {!locked && f.options.length > 2 && <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove option" onClick={() => set('options', f.options.filter((_, j) => j !== i))}><LuTrash2 /></Button>}
                      </div>
                    ))}
                    {errors.options && <p className="text-xs text-destructive">{errors.options}</p>}
                    {!locked && f.options.length < 10 && <Button type="button" size="sm" variant="outline" onClick={() => set('options', [...f.options, { text: '', correct: false }])}><LuPlus /> Add option</Button>}
                  </div>
                )}
                {f.type === 'NUMERIC' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Correct value" htmlFor="q-num" required error={errors.numeric}><Input id="q-num" type="number" step="any" value={f.numValue} disabled={locked} onChange={(e) => set('numValue', e.target.value)} /></Field>
                    <Field label="Tolerance (±)" htmlFor="q-tol"><Input id="q-tol" type="number" step="any" min={0} value={f.numTol} disabled={locked} onChange={(e) => set('numTol', e.target.value)} /></Field>
                  </div>
                )}
                {f.type === 'SHORT_TEXT' && (
                  <div className="space-y-2">
                    <Field label="Accepted answers (one per line)" htmlFor="q-acc" hint="Leave empty to grade this question manually."><Textarea id="q-acc" rows={3} value={f.accepted} disabled={locked} onChange={(e) => set('accepted', e.target.value)} /></Field>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.caseSensitive} disabled={locked} onChange={(e) => set('caseSensitive', e.target.checked)} /> Case sensitive</label>
                  </div>
                )}
                {f.type === 'CODING' && (
                  <div className="space-y-3">
                    {meta && !meta.sandbox.enabled && <div className="flex gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-[13px]"><LuTriangleAlert className="mt-0.5 size-4 shrink-0" />No code sandbox is configured on this server, so coding answers are stored and graded manually by staff. Test cases are kept for when a sandbox is connected.</div>}
                    <div>
                      <div className="mb-1.5 text-sm font-medium">Allowed languages</div>
                      <div className="flex flex-wrap gap-3">{langs.map((l) => <label key={l.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4" disabled={locked} checked={f.languages.includes(l.id)} onChange={() => set('languages', f.languages.includes(l.id) ? f.languages.filter((x) => x !== l.id) : [...f.languages, l.id])} />{l.label}</label>)}</div>
                      {errors.coding && <p className="text-xs text-destructive">{errors.coding}</p>}
                    </div>
                    {f.languages.map((l) => <Field key={l} label={`Starter code — ${langs.find((x) => x.id === l)?.label ?? l}`} htmlFor={`q-st-${l}`}><Textarea id={`q-st-${l}`} rows={3} className="font-mono text-xs" value={f.starter[l] ?? ''} disabled={locked} onChange={(e) => set('starter', { ...f.starter, [l]: e.target.value })} /></Field>)}
                    <div>
                      <div className="mb-1.5 text-sm font-medium">Test cases</div>
                      {f.tests.map((t, i) => (
                        <div key={i} className="mb-2 grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_1fr_auto]">
                          <Textarea aria-label={`Test ${i + 1} input`} placeholder="Input (stdin)" rows={2} className="font-mono text-xs" value={t.input} disabled={locked} onChange={(e) => set('tests', f.tests.map((x, j) => (j === i ? { ...x, input: e.target.value } : x)))} />
                          <Textarea aria-label={`Test ${i + 1} expected output`} placeholder="Expected output" rows={2} className="font-mono text-xs" value={t.expectedOutput} disabled={locked} onChange={(e) => set('tests', f.tests.map((x, j) => (j === i ? { ...x, expectedOutput: e.target.value } : x)))} />
                          <div className="flex items-center gap-2 sm:flex-col sm:items-start">
                            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4" checked={t.hidden} disabled={locked} onChange={(e) => set('tests', f.tests.map((x, j) => (j === i ? { ...x, hidden: e.target.checked } : x)))} />Hidden</label>
                            {!locked && f.tests.length > 1 && <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove test case" onClick={() => set('tests', f.tests.filter((_, j) => j !== i))}><LuTrash2 /></Button>}
                          </div>
                        </div>
                      ))}
                      {!locked && f.tests.length < 30 && <Button type="button" size="sm" variant="outline" onClick={() => set('tests', [...f.tests, { input: '', expectedOutput: '', hidden: false }])}><LuPlus /> Add test case</Button>}
                      <p className="mt-1 text-xs text-muted-foreground">Hidden cases are never shown to students, before or after the attempt.</p>
                    </div>
                  </div>
                )}
                <Field label="Explanation" htmlFor="q-exp" hint="Shown with the correct answer after the attempt, when answers are released."><Textarea id="q-exp" rows={3} value={f.explanation} onChange={(e) => set('explanation', e.target.value)} /></Field>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={Boolean(editId) && detail.isLoading}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Assessment list ─────────────────────────

export function AssessmentsPage() {
  return <RequirePerm perm={['assessment.manage', 'assessment.results.read', 'assessment.attempt']}><AssessmentsInner /></RequirePerm>;
}

function AssessmentsInner() {
  const { orgId, path, can, me } = useOrg();
  const navigate = useNavigate();
  const staff = me.userType === 'ORGANIZATION_STAFF';
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  useEffect(() => setPage(1), [status, q]);
  const query = { status: status || undefined, q: q || undefined, page };
  const list = useQuery({ queryKey: ['org', orgId, 'assessments', query], queryFn: () => api.get<Paged<AssessmentListItem>>(`/orgs/${orgId}/assessments`, query) });
  const mine = useQuery({ queryKey: ['org', orgId, 'my-attempts'], queryFn: () => api.get<MyAttemptRow[]>(`/orgs/${orgId}/assessments/attempts/mine`), enabled: !staff && can('assessment.attempt') });
  return (
    <>
      <PageHeader
        title="Assessments"
        description={staff ? 'Aptitude, technical, programming and company-specific tests, practice sets and mock exams.' : 'Practice sets, quizzes and tests assigned to you or open to your batch.'}
        actions={staff && can('assessment.manage') && <><Button variant="outline" asChild><Link to={path('/questions')}>Question bank</Link></Button><Button onClick={() => setCreating(true)}><LuPlus /> New assessment</Button></>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {staff && <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Status"><option value="">Any status</option><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="CLOSED">Closed</option></Select>}
        <SearchInput value={q} onChange={setQ} placeholder="Search assessments" className="w-full sm:w-64" />
      </div>
      {list.isLoading ? <Card><TableSkeleton rows={5} /></Card> : list.error ? <Card><ErrorState error={list.error} onRetry={list.refetch} /></Card> : !list.data!.items.length ? (
        <Card><EmptyState icon={<LuListChecks />} title="No assessments" description={staff ? 'Build questions in the bank, then create an assessment from them.' : 'Nothing has been published for you yet.'} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.data!.items.map((a) => (
            <Link key={a.id} to={path(`/assessments/${a.id}`)}>
              <Card className="flex h-full flex-col p-4 transition-colors hover:border-primary/30">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="text-xs text-muted-foreground">{KIND_LABEL[a.kind]}</div><div className="font-semibold">{a.title}</div></div>
                  {staff ? <Badge tone={STATUS_TONE[a.status]}>{humanize(a.status)}</Badge> : a.inProgressAttemptId ? <Badge tone="warning">In progress</Badge> : a.status === 'CLOSED' || a.open === false ? <Badge tone="neutral">{a.status === 'CLOSED' ? 'Closed' : 'Not open'}</Badge> : <Badge tone="success">Open</Badge>}
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{a.questionCount} question{a.questionCount === 1 ? '' : 's'}</span>
                  {a.durationMinutes && <span className="inline-flex items-center gap-1"><LuClock className="size-3" />{a.durationMinutes} min</span>}
                  {a.maxAttempts && <span>{staff ? `${a.maxAttempts} attempt${a.maxAttempts === 1 ? '' : 's'} max` : `${a.attemptsUsed ?? 0}/${a.maxAttempts} attempts`}</span>}
                  {staff && <span>{a.attemptCount} attempt{a.attemptCount === 1 ? '' : 's'} taken</span>}
                </div>
                {a.availableUntil && <div className="mt-1 text-xs text-muted-foreground">Closes {formatDateTime(a.availableUntil)}</div>}
                {!staff && a.bestPercent != null && <div className="mt-2 text-sm">Best score: <span className="font-semibold">{Math.round(a.bestPercent)}%</span></div>}
              </Card>
            </Link>
          ))}
        </div>
      )}
      {list.data && <Card className="mt-3"><Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} /></Card>}
      {!staff && mine.data && mine.data.length > 0 && (
        <Card className="mt-6">
          <CardHeader><CardTitle>My attempts</CardTitle><CardDescription>Your assessment history. Scores appear when they’re released.</CardDescription></CardHeader>
          <CardContent className="pt-0">
            <ul className="divide-y">
              {mine.data.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0"><Link to={path(`/assessments/${t.assessment.id}/attempts/${t.id}`)} className="truncate font-medium hover:underline">{t.assessment.title}</Link><div className="text-xs text-muted-foreground">Attempt {t.attemptNumber} · {formatDateTime(t.startedAt)}</div></div>
                  {t.status === 'IN_PROGRESS' ? <Badge tone="warning">In progress</Badge> : t.pendingReview ? <Badge tone="warning">Being graded</Badge> : t.percent != null ? <Badge tone={t.passed === false ? 'danger' : t.passed ? 'success' : 'neutral'}>{Math.round(t.percent)}%</Badge> : <Badge tone="neutral">Submitted</Badge>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <AssessmentSettingsDialog open={creating} onOpenChange={setCreating} onSaved={(a) => navigate(path(`/assessments/${a.id}`))} />
    </>
  );
}

const SETTINGS_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title', type: 'text', required: true, full: true },
  { name: 'description', label: 'Description / instructions', type: 'textarea' },
  { name: 'kind', label: 'Type', type: 'select', required: true, options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) },
  { name: 'durationMinutes', label: 'Time limit (minutes)', type: 'number', min: 1, hint: 'Blank = untimed. The server enforces the limit.' },
  { name: 'availableFrom', label: 'Opens', type: 'datetime' },
  { name: 'availableUntil', label: 'Closes', type: 'datetime' },
  { name: 'maxAttempts', label: 'Attempts allowed', type: 'number', min: 1, hint: 'Blank = unlimited.' },
  { name: 'passPercent', label: 'Pass mark (%)', type: 'number', min: 1, max: 100 },
  { name: 'resultVisibility', label: 'Results are shown', type: 'select', required: true, options: [{ value: 'IMMEDIATE', label: 'Immediately after submitting' }, { value: 'AFTER_CLOSE', label: 'After the assessment closes' }, { value: 'HIDDEN', label: 'Never (staff only)' }] },
  { name: 'selection', label: 'Questions', type: 'select', required: true, options: [{ value: 'FIXED', label: 'Fixed list' }, { value: 'RANDOM', label: 'Randomly drawn per attempt' }] },
  { name: 'showAnswers', label: 'Show correct answers and explanations once results are released', type: 'checkbox' },
  { name: 'shuffleQuestions', label: 'Shuffle question order', type: 'checkbox' },
  { name: 'shuffleOptions', label: 'Shuffle answer options', type: 'checkbox' },
];

function AssessmentSettingsDialog({ open, onOpenChange, initial, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: AssessmentStaffDetail; onSaved: (a: { id: string }) => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [aud, setAud] = useState({ departmentIds: [] as string[], batchIds: [] as string[] });
  const [rules, setRules] = useState<RandomRule[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const meta = useQuery({ queryKey: ['org', orgId, 'question-meta'], queryFn: () => api.get<QuestionMeta>(`/orgs/${orgId}/questions/meta`), enabled: open });
  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(SETTINGS_FIELDS, initial ? { ...initial } : { kind: 'PRACTICE', resultVisibility: 'IMMEDIATE', selection: 'FIXED', showAnswers: true }));
    setAud({ departmentIds: initial?.departmentIds ?? [], batchIds: initial?.batchIds ?? [] });
    setRules(initial?.randomRules ?? []);
    setErrors({});
  }, [open, initial]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!String(values.title ?? '').trim()) return setErrors({ title: 'Required' });
    setBusy(true);
    try {
      const body = { ...toPayload(SETTINGS_FIELDS, values), ...aud, randomRules: values.selection === 'RANDOM' ? rules : [] };
      const a = initial ? await api.patch<{ id: string }>(`/orgs/${orgId}/assessments/${initial.id}`, body) : await api.post<{ id: string }>(`/orgs/${orgId}/assessments`, body);
      qc.invalidateQueries({ queryKey: ['org', orgId, 'assessments'] });
      qc.invalidateQueries({ queryKey: ['org', orgId, 'assessment', a.id] });
      toast.success('Assessment saved');
      onOpenChange(false);
      onSaved(a);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <form onSubmit={save} noValidate>
          <DialogHeader><DialogTitle>{initial ? 'Assessment settings' : 'New assessment'}</DialogTitle></DialogHeader>
          <DialogBody className="max-h-[70vh] space-y-5 overflow-y-auto">
            <FormFields fields={SETTINGS_FIELDS} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} idPrefix="as" />
            {values.selection === 'RANDOM' && (
              <div className="space-y-2">
                <div className="text-sm font-semibold">Random selection rules</div>
                <p className="text-xs text-muted-foreground">Each attempt draws this many questions per rule from the bank, without repeats.</p>
                {rules.map((r, i) => (
                  <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1.2fr_1fr_1fr_80px_auto]">
                    <Input aria-label="Category" list="rule-cats" placeholder="Category" value={r.category} onChange={(e) => setRules((x) => x.map((y, j) => (j === i ? { ...y, category: e.target.value } : y)))} />
                    <Input aria-label="Topic" placeholder="Topic (optional)" value={r.topic ?? ''} onChange={(e) => setRules((x) => x.map((y, j) => (j === i ? { ...y, topic: e.target.value || null } : y)))} />
                    <Select aria-label="Difficulty" value={r.difficulty ?? ''} onChange={(e) => setRules((x) => x.map((y, j) => (j === i ? { ...y, difficulty: (e.target.value || null) as Difficulty | null } : y)))}><option value="">Any difficulty</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></Select>
                    <Input aria-label="Count" type="number" min={1} value={r.count} onChange={(e) => setRules((x) => x.map((y, j) => (j === i ? { ...y, count: Number(e.target.value) } : y)))} />
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove rule" onClick={() => setRules((x) => x.filter((_, j) => j !== i))}><LuTrash2 /></Button>
                  </div>
                ))}
                <datalist id="rule-cats">{(meta.data?.categories ?? []).map((c) => <option key={c} value={humanize(c)} />)}</datalist>
                {errors.randomRules && <p className="text-xs text-destructive">{errors.randomRules}</p>}
                <Button type="button" size="sm" variant="outline" onClick={() => setRules((x) => [...x, { category: '', count: 5 }])}><LuPlus /> Add rule</Button>
              </div>
            )}
            <div>
              <div className="mb-2 text-sm font-semibold">Audience</div>
              <AudiencePicker departmentIds={aud.departmentIds} batchIds={aud.batchIds} onChange={setAud} />
              <p className="mt-1 text-xs text-muted-foreground">Students assigned the assessment through a task or programme can take it even outside this audience.</p>
            </div>
          </DialogBody>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Assessment detail ─────────────────────────

export function AssessmentDetailPage() {
  return <RequirePerm perm={['assessment.manage', 'assessment.results.read', 'assessment.attempt']}><DetailInner /></RequirePerm>;
}

function DetailInner() {
  const { assessmentId = '' } = useParams();
  const { orgId, me } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'assessment', assessmentId], queryFn: () => api.get<AssessmentStaffDetail | AssessmentStudentDetail>(`/orgs/${orgId}/assessments/${assessmentId}`) });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  return me.userType === 'ORGANIZATION_STAFF' ? <StaffDetail a={q.data as AssessmentStaffDetail} /> : <StudentDetail a={q.data as AssessmentStudentDetail} />;
}

function StudentDetail({ a }: { a: AssessmentStudentDetail }) {
  const { orgId, path } = useOrg();
  const navigate = useNavigate();
  const start = useMutation({
    mutationFn: () => api.post<{ id: string }>(`/orgs/${orgId}/assessments/${a.id}/attempts`),
    onSuccess: (r) => navigate(path(`/assessments/${a.id}/attempts/${r.id}`)),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const inProgress = a.attempts.find((t) => t.status === 'IN_PROGRESS');
  return (
    <>
      <PageHeader eyebrow={<Link to={path('/assessments')} className="hover:underline">Assessments</Link>} title={a.title} description={KIND_LABEL[a.kind]} actions={a.canStart && <Button onClick={() => start.mutate()} loading={start.isPending}>{inProgress ? 'Resume attempt' : 'Start'}</Button>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <Card>
            <CardContent className="space-y-3 pt-5">
              {a.description && <p className="whitespace-pre-wrap text-sm">{a.description}</p>}
              <KeyValue items={[
                { label: 'Questions', value: a.questionCount },
                { label: 'Time limit', value: a.durationMinutes ? `${a.durationMinutes} minutes (enforced by the server)` : 'Untimed' },
                { label: 'Attempts', value: a.maxAttempts ? `${a.attemptsUsed} of ${a.maxAttempts} used` : `${a.attemptsUsed} so far (unlimited)` },
                { label: 'Pass mark', value: a.passPercent ? `${a.passPercent}%` : 'None' },
                { label: 'Opens', value: a.availableFrom ? formatDateTime(a.availableFrom) : 'Already open' },
                { label: 'Closes', value: a.availableUntil ? formatDateTime(a.availableUntil) : 'No deadline' },
              ]} />
              {!a.canStart && <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">{!a.open ? (a.status === 'CLOSED' ? 'This assessment is closed.' : 'This assessment is not open right now.') : 'You have used all your attempts.'}</p>}
              <p className="text-xs text-muted-foreground">Answers save as you go. When the timer ends your attempt is submitted automatically. {a.resultVisibility === 'HIDDEN' ? 'Results for this assessment are shared by your placement office.' : a.resultVisibility === 'AFTER_CLOSE' ? 'Results are released after the assessment closes.' : ''}</p>
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader><CardTitle>Your attempts</CardTitle></CardHeader>
          <CardContent className="pt-0">
            {!a.attempts.length ? <p className="text-sm text-muted-foreground">No attempts yet.</p> : (
              <ul className="divide-y">
                {a.attempts.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <div><Link to={path(`/assessments/${a.id}/attempts/${t.id}`)} className="font-medium hover:underline">Attempt {t.attemptNumber}</Link><div className="text-xs text-muted-foreground">{formatDateTime(t.startedAt)}</div></div>
                    {t.status === 'IN_PROGRESS' ? <Badge tone="warning">In progress</Badge> : t.pendingReview ? <Badge tone="warning">Being graded</Badge> : t.percent != null ? <Badge tone={t.passed === false ? 'danger' : t.passed ? 'success' : 'neutral'}>{Math.round(t.percent)}%</Badge> : <Badge tone="neutral">Submitted</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function StaffDetail({ a }: { a: AssessmentStaffDetail }) {
  const { orgId, path, can } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const key = ['org', orgId, 'assessment', a.id];
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'assessments'] }); };
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<null | 'DRAFT' | 'CLOSED' | 'DELETE'>(null);
  const act = useMutation({
    mutationFn: (s: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'DELETE') => (s === 'DELETE' ? api.delete(`/orgs/${orgId}/assessments/${a.id}`) : api.post(`/orgs/${orgId}/assessments/${a.id}/status`, { status: s })),
    onSuccess: (_d, s) => { setConfirm(null); if (s === 'DELETE') { refresh(); navigate(path('/assessments')); } else { refresh(); toast.success('Updated'); } },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canResults = can('assessment.results.read') || can('assessment.manage');
  return (
    <>
      <PageHeader
        eyebrow={<Link to={path('/assessments')} className="hover:underline">Assessments</Link>}
        title={a.title}
        description={<span className="inline-flex flex-wrap items-center gap-2">{KIND_LABEL[a.kind]} <Badge tone={STATUS_TONE[a.status]}>{humanize(a.status)}</Badge>{a.company && <Badge tone="teal">{a.company.name}</Badge>}</span>}
        actions={a.canEdit && (
          <>
            <Button variant="outline" onClick={() => setEditing(true)}>Settings</Button>
            {a.status !== 'PUBLISHED' && <Button onClick={() => act.mutate('PUBLISHED')} loading={act.isPending}>{a.status === 'CLOSED' ? 'Reopen' : 'Publish'}</Button>}
            {a.status === 'PUBLISHED' && <Button variant="outline" onClick={() => setConfirm('CLOSED')}>Close</Button>}
            {a.status === 'PUBLISHED' && a.attemptCount === 0 && <Button variant="ghost" onClick={() => setConfirm('DRAFT')}>Unpublish</Button>}
            {a.attemptCount === 0 && <Button variant="ghost" aria-label="Delete assessment" onClick={() => setConfirm('DELETE')}><LuTrash2 /></Button>}
          </>
        )}
      />
      <Tabs defaultValue="questions">
        <TabsList className="mb-4"><TabsTrigger value="questions">Questions</TabsTrigger><TabsTrigger value="settings">Settings</TabsTrigger>{canResults && <TabsTrigger value="results">Results ({a.attemptCount})</TabsTrigger>}{canResults && <TabsTrigger value="analytics">Analytics</TabsTrigger>}</TabsList>
        <TabsContent value="questions"><QuestionsTab a={a} onChanged={refresh} /></TabsContent>
        <TabsContent value="settings">
          <Card><CardContent className="pt-5"><KeyValue items={[
            { label: 'Time limit', value: a.durationMinutes ? `${a.durationMinutes} min` : 'Untimed' },
            { label: 'Opens', value: a.availableFrom ? formatDateTime(a.availableFrom) : 'Immediately' },
            { label: 'Closes', value: a.availableUntil ? formatDateTime(a.availableUntil) : 'No deadline' },
            { label: 'Attempts allowed', value: a.maxAttempts ?? 'Unlimited' },
            { label: 'Pass mark', value: a.passPercent ? `${a.passPercent}%` : 'None' },
            { label: 'Results', value: { IMMEDIATE: 'Immediately', AFTER_CLOSE: 'After closing', HIDDEN: 'Staff only' }[a.resultVisibility] },
            { label: 'Correct answers shown', value: a.showAnswers ? 'Yes, once results are released' : 'No' },
            { label: 'Shuffle', value: [a.shuffleQuestions && 'questions', a.shuffleOptions && 'options'].filter(Boolean).join(' and ') || 'No' },
            { label: 'Question selection', value: a.selection === 'RANDOM' ? 'Random per attempt' : 'Fixed list' },
            { label: 'Audience', value: a.departmentIds.length || a.batchIds.length ? `${a.departmentIds.length} department(s), ${a.batchIds.length} batch(es)` : 'All students' },
          ]} /></CardContent></Card>
        </TabsContent>
        {canResults && <TabsContent value="results"><ResultsTab a={a} /></TabsContent>}
        {canResults && <TabsContent value="analytics"><AnalyticsTab id={a.id} /></TabsContent>}
      </Tabs>
      <AssessmentSettingsDialog open={editing} onOpenChange={setEditing} initial={a} onSaved={refresh} />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'DELETE' ? 'Delete this assessment?' : confirm === 'CLOSED' ? 'Close this assessment?' : 'Unpublish this assessment?'}
        description={confirm === 'CLOSED' ? 'Students can no longer start attempts. Attempts in progress are submitted and graded.' : confirm === 'DELETE' ? 'It is removed. Assessments with attempts or links can’t be deleted.' : 'It goes back to draft and is hidden from students.'}
        destructive={confirm === 'DELETE'}
        confirmLabel={confirm === 'DELETE' ? 'Delete' : confirm === 'CLOSED' ? 'Close' : 'Unpublish'}
        loading={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </>
  );
}

function QuestionsTab({ a, onChanged }: { a: AssessmentStaffDetail; onChanged: () => void }) {
  const { orgId, path } = useOrg();
  const [picking, setPicking] = useState(false);
  const save = useMutation({
    mutationFn: (ids: string[]) => api.put(`/orgs/${orgId}/assessments/${a.id}/questions`, { questions: ids.map((questionId) => ({ questionId })) }),
    onSuccess: () => { onChanged(); setPicking(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (a.selection === 'RANDOM') {
    return (
      <Card>
        <CardHeader><CardTitle>Random selection</CardTitle><CardDescription>Every attempt draws a fresh set of {a.questionCount} questions from the bank.</CardDescription></CardHeader>
        <CardContent className="pt-0">
          {!a.randomRules.length ? <p className="text-sm text-muted-foreground">No rules yet. Add them under Settings.</p> : (
            <ul className="space-y-1.5 text-sm">{a.randomRules.map((r, i) => <li key={i}>{r.count} × {humanize(r.category)}{r.topic ? ` · ${r.topic}` : ''}{r.difficulty ? ` · ${humanize(r.difficulty)}` : ''}</li>)}</ul>
          )}
        </CardContent>
      </Card>
    );
  }
  const ids = a.questions.map((q) => q.id);
  const move = (i: number, j: number) => { const n = [...ids]; [n[i], n[j]] = [n[j]!, n[i]!]; save.mutate(n); };
  const total = a.questions.reduce((s, q) => s + q.marks, 0);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <div><CardTitle>{a.questions.length} question{a.questions.length === 1 ? '' : 's'}</CardTitle><CardDescription>{total} marks in total</CardDescription></div>
        {a.canEdit && <Button onClick={() => setPicking(true)}><LuPlus /> Choose from bank</Button>}
      </CardHeader>
      <CardContent className="pt-0">
        {!a.questions.length ? <EmptyState icon={<LuListChecks />} title="No questions yet" description="Choose questions from the bank. Create them first under Question bank." action={<Button variant="outline" asChild><Link to={path('/questions')}>Open question bank</Link></Button>} /> : (
          <ol className="divide-y rounded-lg border">
            {a.questions.map((q, i) => (
              <li key={q.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="tabular w-6 text-sm text-muted-foreground">{i + 1}.</span>
                <div className="min-w-0 flex-1"><div className="truncate text-sm">{q.prompt}</div><div className="text-xs text-muted-foreground">{TYPE_LABEL[q.type]} · {humanize(q.category)} · {humanize(q.difficulty)} · {q.marks} mark{q.marks === 1 ? '' : 's'}{q.archivedAt ? ' · archived' : ''}</div></div>
                {a.canEdit && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0 || save.isPending} onClick={() => move(i, i - 1)}><LuArrowUp /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === ids.length - 1 || save.isPending} onClick={() => move(i, i + 1)}><LuArrowDown /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Remove question" disabled={save.isPending} onClick={() => save.mutate(ids.filter((x) => x !== q.id))}><LuTrash2 /></Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
      {picking && <QuestionPicker selected={ids} saving={save.isPending} onClose={() => setPicking(false)} onSave={(n) => save.mutate(n)} />}
    </Card>
  );
}

function QuestionPicker({ selected, saving, onClose, onSave }: { selected: string[]; saving: boolean; onClose: () => void; onSave: (ids: string[]) => void }) {
  const { orgId } = useOrg();
  const [picked, setPicked] = useState<string[]>(selected);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [q, category]);
  const meta = useQuery({ queryKey: ['org', orgId, 'question-meta'], queryFn: () => api.get<QuestionMeta>(`/orgs/${orgId}/questions/meta`) });
  const list = useQuery({ queryKey: ['org', orgId, 'questions', 'picker', q, category, page], queryFn: () => api.get<Paged<QuestionListItem>>(`/orgs/${orgId}/questions`, { q: q || undefined, category: category || undefined, page, pageSize: 10 }) });
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>Choose questions</DialogTitle><DialogDescription>{picked.length} selected. Selected questions keep their order; new ones are added at the end.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <SearchInput value={q} onChange={setQ} placeholder="Search questions" className="w-full sm:w-64" />
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-44" aria-label="Category"><option value="">All categories</option>{(meta.data?.categories ?? []).map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
          </div>
          <div className="max-h-[48vh] overflow-y-auto rounded-lg border">
            {list.isLoading ? <TableSkeleton rows={5} cols={2} /> : !list.data?.items.length ? <p className="p-4 text-sm text-muted-foreground">No questions match.</p> : (
              <ul className="divide-y">
                {list.data.items.map((x) => (
                  <li key={x.id}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/50">
                      <input type="checkbox" className="mt-1 size-4" checked={picked.includes(x.id)} onChange={() => toggle(x.id)} />
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm">{x.prompt}</span><span className="text-xs text-muted-foreground">{TYPE_LABEL[x.type]} · {humanize(x.category)} · {humanize(x.difficulty)} · {x.marks} mark{x.marks === 1 ? '' : 's'}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {list.data && <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} onPage={setPage} />}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={() => onSave([...selected.filter((i) => picked.includes(i)), ...picked.filter((i) => !selected.includes(i))])}>Save selection</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultsTab({ a }: { a: AssessmentStaffDetail }) {
  const { orgId, path } = useOrg();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status, q]);
  const r = useQuery({ queryKey: ['org', orgId, 'assessment-results', a.id, status, q, page], queryFn: () => api.get<Paged<ResultRow>>(`/orgs/${orgId}/assessments/${a.id}/results`, { status: status || undefined, q: q || undefined, page }) });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search students" className="w-full sm:w-64" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44" aria-label="Status"><option value="">All attempts</option><option value="SUBMITTED">Graded</option><option value="PENDING">Needs grading</option><option value="IN_PROGRESS">In progress</option></Select>
        <span className="text-xs text-muted-foreground">Only students in your scope are listed.</span>
      </div>
      {r.isLoading ? <TableSkeleton rows={5} cols={5} /> : r.error ? <ErrorState error={r.error} onRetry={r.refetch} /> : !r.data!.items.length ? <EmptyState icon={<LuListChecks />} title="No attempts yet" /> : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <THead><TR><TH>Student</TH><TH>Attempt</TH><TH>Submitted</TH><TH>Score</TH><TH>Outcome</TH><TH className="w-20" /></TR></THead>
              <TBody>
                {r.data!.items.map((t) => (
                  <TR key={t.id}>
                    <TD><div className="font-medium">{t.student.fullName}</div><div className="text-xs text-muted-foreground">{[t.student.department, t.student.batch].filter(Boolean).join(' · ')}</div></TD>
                    <TD className="tabular">{t.attemptNumber}</TD>
                    <TD className="text-sm">{t.submittedAt ? formatDateTime(t.submittedAt) : <Badge tone="warning">In progress</Badge>}{t.status === 'AUTO_SUBMITTED' && <div className="text-xs text-muted-foreground">auto-submitted</div>}</TD>
                    <TD className="tabular text-sm">{t.score != null ? `${t.score} / ${t.maxScore}` : '—'}{t.percent != null && <span className="text-muted-foreground"> ({Math.round(t.percent)}%)</span>}</TD>
                    <TD>{t.status === 'IN_PROGRESS' ? '—' : (t.pendingReview ?? 0) > 0 ? <Badge tone="warning">{t.pendingReview} to grade</Badge> : t.passed === true ? <Badge tone="success">Passed</Badge> : t.passed === false ? <Badge tone="danger">Failed</Badge> : <Badge tone="neutral">Graded</Badge>}</TD>
                    <TD>{t.status !== 'IN_PROGRESS' && <Button size="sm" variant="outline" asChild><Link to={path(`/assessments/${a.id}/results/${t.id}`)}>{(t.pendingReview ?? 0) > 0 && a.canGrade ? 'Grade' : 'View'}</Link></Button>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <Pagination page={r.data!.page} totalPages={r.data!.totalPages} total={r.data!.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function AnalyticsTab({ id }: { id: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'assessment-analytics', id], queryFn: () => api.get<AssessmentAnalytics>(`/orgs/${orgId}/assessments/${id}/analytics`) });
  if (q.isLoading) return <Card><TableSkeleton rows={5} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const d = q.data;
  if (!d.attempts) return <Card><EmptyState icon={<LuListChecks />} title="No submitted attempts yet" description="Analytics cover students in your scope." /></Card>;
  const max = Math.max(1, ...d.distribution.map((b) => b.count));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Attempts" value={d.attempts} hint={`${d.students} student${d.students === 1 ? '' : 's'}`} />
        <StatCard label="Average" value={d.averagePercent != null ? `${d.averagePercent}%` : '—'} />
        <StatCard label="Highest" value={d.highestPercent != null ? `${d.highestPercent}%` : '—'} />
        <StatCard label="Pass rate" value={d.passRate != null ? `${d.passRate}%` : '—'} hint={d.assessment.passPercent ? `Pass mark ${d.assessment.passPercent}%` : 'No pass mark set'} />
        <StatCard label="Avg. time" value={d.averageMinutes != null ? `${d.averageMinutes} min` : '—'} hint={d.pendingReview ? `${d.pendingReview} awaiting grading` : undefined} />
      </div>
      <Card>
        <CardHeader><CardTitle>Score distribution</CardTitle></CardHeader>
        <CardContent className="pt-0">
          <div className="flex h-40 items-end gap-1.5" role="img" aria-label="Histogram of graded scores in 10% bands">
            {d.distribution.map((b) => (
              <div key={b.from} className="flex flex-1 flex-col items-center gap-1">
                <span className="tabular text-xs text-muted-foreground">{b.count || ''}</span>
                <div className="w-full rounded-t bg-primary/80" style={{ height: `${(b.count / max) * 100}%`, minHeight: b.count ? 4 : 0 }} />
                <span className="text-[11px] text-muted-foreground">{b.from}</span>
              </div>
            ))}
          </div>
          <p className="mt-1 text-center text-xs text-muted-foreground">Score band (% — lower bound)</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Question performance</CardTitle><CardDescription>Hardest questions first.</CardDescription></CardHeader>
        <div className="overflow-x-auto">
          <Table>
            <THead><TR><TH>Question</TH><TH>Difficulty</TH><TH>Seen</TH><TH>Answered</TH><TH>Correct</TH><TH>Avg. marks</TH></TR></THead>
            <TBody>
              {d.questions.map((x) => (
                <TR key={x.id}>
                  <TD className="max-w-md truncate text-sm">{x.prompt}</TD>
                  <TD><Badge tone={DIFF_TONE[x.difficulty]}>{humanize(x.difficulty)}</Badge></TD>
                  <TD className="tabular">{x.seen}</TD>
                  <TD className="tabular">{x.answered}</TD>
                  <TD className="w-40"><div className="flex items-center gap-2"><ProgressBar value={x.correctRate ?? 0} /><span className="tabular text-xs">{x.correctRate ?? 0}%</span></div></TD>
                  <TD className="tabular text-sm">{x.averageMarks ?? '—'}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}

// ───────────────────────── Taking / reviewing an attempt ─────────────────────────

export function AttemptPage() {
  return <RequirePerm perm="assessment.attempt"><AttemptInner /></RequirePerm>;
}

function fmtClock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function AttemptInner() {
  const { assessmentId = '', attemptId = '' } = useParams();
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'attempt', attemptId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<AttemptView>(`/orgs/${orgId}/assessments/${assessmentId}/attempts/${attemptId}`), refetchOnWindowFocus: false, staleTime: Infinity });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const done = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'assessment', assessmentId] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'assessments'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'my-attempts'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'learning-dashboard'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'my-tasks'] }); };
  return q.data.status === 'IN_PROGRESS'
    ? <TakeAttempt data={q.data} assessmentId={assessmentId} onSubmitted={(v) => { qc.setQueryData(key, v); done(); }} />
    : <AttemptResult data={q.data} />;
}

function TakeAttempt({ data, assessmentId, onSubmitted }: { data: AttemptView; assessmentId: string; onSubmitted: (v: AttemptView) => void }) {
  const { orgId } = useOrg();
  const base = `/orgs/${orgId}/assessments/${assessmentId}/attempts/${data.id}`;
  const [responses, setResponses] = useState<Record<string, Record<string, unknown> | null>>(() => Object.fromEntries(data.questions.map((x) => [x.id, x.response])));
  const latest = useRef(responses);
  latest.current = responses;
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const inflight = useRef<Promise<unknown>[]>([]);
  const [index, setIndex] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const offset = useMemo(() => new Date(data.serverNow).getTime() - Date.now(), [data.serverNow]);
  const deadline = data.deadlineAt ? new Date(data.deadlineAt).getTime() : null;
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() + offset), 1000); return () => clearInterval(t); }, [offset]);
  const remaining = deadline ? deadline - now : null;

  const persist = (qid: string) => {
    setSaveState('saving');
    const p = api.put(`${base}/answers/${qid}`, { response: latest.current[qid] ?? null }).then(() => setSaveState('saved')).catch((e) => { setSaveState('error'); if (e instanceof ApiError && e.status === 409) toast.error(e.message); else toast.error(`Couldn’t save your answer: ${errorMessage(e)}`); });
    inflight.current.push(p);
    return p;
  };
  const change = (qid: string, value: Record<string, unknown> | null, immediate: boolean) => {
    setResponses((r) => ({ ...r, [qid]: value }));
    latest.current = { ...latest.current, [qid]: value };
    clearTimeout(timers.current[qid]);
    if (immediate) void persist(qid);
    else timers.current[qid] = setTimeout(() => { delete timers.current[qid]; void persist(qid); }, 700);
  };
  const submit = async () => {
    setSubmitting(true);
    for (const qid of Object.keys(timers.current)) { clearTimeout(timers.current[qid]); delete timers.current[qid]; await persist(qid); }
    await Promise.all(inflight.current);
    try {
      const v = await api.post<AttemptView>(`${base}/submit`);
      onSubmitted(v);
    } catch (e) {
      toast.error(errorMessage(e));
      setSubmitting(false);
      setConfirming(false);
    }
  };
  // Auto-submit when the timer runs out; the server also enforces this independently.
  const auto = useRef(false);
  useEffect(() => {
    if (remaining !== null && remaining <= 0 && !auto.current) { auto.current = true; toast.info('Time is up — submitting your attempt.'); void submit(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining]);

  const qs = data.questions;
  const cur = qs[index]!;
  const answered = (id: string) => { const r = responses[id]; return Boolean(r && Object.values(r).some((v) => (Array.isArray(v) ? v.length : v !== '' && v != null))); };
  const unanswered = qs.filter((x) => !answered(x.id)).length;
  return (
    <>
      <PageHeader title={data.assessment.title} description={`Attempt ${data.attemptNumber} · ${qs.length} question${qs.length === 1 ? '' : 's'}`} actions={
        <>
          <span className="text-xs text-muted-foreground" aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'All answers saved'}</span>
          {remaining !== null && <Badge tone={remaining < 60_000 ? 'danger' : remaining < 300_000 ? 'warning' : 'neutral'} className="tabular gap-1 px-2 py-1 text-sm" role="timer"><LuClock className="size-3.5" />{fmtClock(remaining)}</Badge>}
          <Button onClick={() => setConfirming(true)}>Submit</Button>
        </>
      } />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_220px]">
        <Card>
          <CardHeader><CardTitle className="text-base">Question {index + 1} of {qs.length}</CardTitle><CardDescription>{cur.marks} mark{cur.marks === 1 ? '' : 's'}{cur.negativeMarks ? ` · −${cur.negativeMarks} for a wrong answer` : ''}</CardDescription></CardHeader>
          <CardContent className="space-y-4 pt-0">
            <p className="whitespace-pre-wrap text-[15px]">{cur.prompt}</p>
            <QuestionInput q={cur} value={responses[cur.id] ?? null} onChange={(v, immediate) => change(cur.id, v, immediate)} />
            <div className="flex justify-between border-t pt-4">
              <Button variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</Button>
              {index < qs.length - 1 ? <Button onClick={() => setIndex(index + 1)}>Next</Button> : <Button onClick={() => setConfirming(true)}>Review & submit</Button>}
            </div>
          </CardContent>
        </Card>
        <Card className="h-fit p-3">
          <div className="mb-2 text-xs font-medium text-muted-foreground">Questions</div>
          <div className="grid grid-cols-5 gap-1.5">
            {qs.map((x, i) => <button key={x.id} type="button" onClick={() => setIndex(i)} aria-label={`Question ${i + 1}${answered(x.id) ? ', answered' : ''}`} className={cn('h-8 rounded-md border text-xs tabular cursor-pointer', i === index && 'ring-2 ring-primary', answered(x.id) ? 'bg-primary/10 border-primary/30 font-medium' : 'bg-card')}>{i + 1}</button>)}
          </div>
        </Card>
      </div>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Submit your attempt?" description={unanswered ? `${unanswered} question${unanswered === 1 ? ' is' : 's are'} unanswered. You can’t change answers after submitting.` : 'You can’t change answers after submitting.'} confirmLabel="Submit" loading={submitting} onConfirm={() => void submit()} />
    </>
  );
}

function QuestionInput({ q, value, onChange }: { q: AttemptQuestion; value: Record<string, unknown> | null; onChange: (v: Record<string, unknown> | null, immediate: boolean) => void }) {
  if (q.type === 'MCQ_SINGLE' || q.type === 'MCQ_MULTI') {
    const sel = (value?.optionIds as string[] | undefined) ?? [];
    const multi = q.type === 'MCQ_MULTI';
    return (
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs text-muted-foreground">{multi ? 'Select all that apply' : 'Select one'}</legend>
        {q.options!.map((o) => {
          const on = sel.includes(o.id);
          return (
            <label key={o.id} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm hover:bg-muted/50', on && 'border-primary/50 bg-primary/5')}>
              <input type={multi ? 'checkbox' : 'radio'} name={q.id} className="mt-0.5 size-4" checked={on} onChange={() => { const next = multi ? (on ? sel.filter((x) => x !== o.id) : [...sel, o.id]) : [o.id]; onChange(next.length ? { optionIds: next } : null, true); }} />
              <span className="whitespace-pre-wrap">{o.text}</span>
            </label>
          );
        })}
        {sel.length > 0 && <Button size="sm" variant="ghost" onClick={() => onChange(null, true)}>Clear answer</Button>}
      </fieldset>
    );
  }
  if (q.type === 'NUMERIC') return <Field label="Your answer" htmlFor={`n-${q.id}`}><Input id={`n-${q.id}`} type="number" step="any" className="max-w-xs" value={typeof value?.value === 'number' ? String(value.value) : ''} onChange={(e) => onChange(e.target.value === '' ? null : { value: Number(e.target.value) }, false)} /></Field>;
  if (q.type === 'SHORT_TEXT') return <Field label="Your answer" htmlFor={`s-${q.id}`}><Textarea id={`s-${q.id}`} rows={4} maxLength={2000} value={(value?.text as string) ?? ''} onChange={(e) => onChange(e.target.value ? { text: e.target.value } : null, false)} /></Field>;
  const c = q.coding!;
  const lang = (value?.language as string) ?? c.languages[0] ?? '';
  const code = (value?.code as string) ?? '';
  return (
    <div className="space-y-3">
      {c.examples.length > 0 && (
        <div className="space-y-2">
          <div className="text-sm font-medium">Examples</div>
          {c.examples.map((e, i) => <div key={i} className="grid gap-2 rounded-lg border p-2 text-xs sm:grid-cols-2"><div><div className="mb-0.5 text-muted-foreground">Input</div><pre className="whitespace-pre-wrap font-mono">{e.input}</pre></div><div><div className="mb-0.5 text-muted-foreground">Expected output</div><pre className="whitespace-pre-wrap font-mono">{e.expectedOutput}</pre></div></div>)}
          {c.hiddenCases > 0 && <p className="text-xs text-muted-foreground">Your code is also checked against {c.hiddenCases} hidden test case{c.hiddenCases === 1 ? '' : 's'}.</p>}
        </div>
      )}
      <Field label="Language" htmlFor={`l-${q.id}`}><Select id={`l-${q.id}`} className="max-w-xs" value={lang} onChange={(e) => onChange({ language: e.target.value, code: code || c.starterCode[e.target.value] || '' }, true)}>{c.languages.map((l) => <option key={l} value={l}>{l}</option>)}</Select></Field>
      <Field label="Your code" htmlFor={`c-${q.id}`}><Textarea id={`c-${q.id}`} rows={14} spellCheck={false} className="font-mono text-xs" value={code || (value ? '' : c.starterCode[lang] ?? '')} onChange={(e) => onChange({ language: lang, code: e.target.value }, false)} /></Field>
      <p className="text-xs text-muted-foreground">Your code is run in an isolated external sandbox, never on this server.</p>
    </div>
  );
}

function AttemptResult({ data }: { data: AttemptView }) {
  const { path } = useOrg();
  const graded = data.resultsVisible;
  return (
    <>
      <PageHeader eyebrow={<Link to={path(`/assessments/${data.assessment.id}`)} className="hover:underline">{data.assessment.title}</Link>} title={`Attempt ${data.attemptNumber}`} description={`Submitted ${data.submittedAt ? formatDateTime(data.submittedAt) : ''}${data.status === 'AUTO_SUBMITTED' ? ' (time ran out)' : ''}`} />
      <Card className="mb-5 p-5">
        {!graded ? (
          <div className="text-sm">Your attempt was submitted. Results for this assessment haven’t been released yet — your placement office will share them.</div>
        ) : (
          <div className="flex flex-wrap items-center gap-6">
            <div><div className="text-xs text-muted-foreground">Score</div><div className="font-display text-3xl font-bold tabular">{data.score} <span className="text-lg font-normal text-muted-foreground">/ {data.maxScore}</span></div></div>
            <div><div className="text-xs text-muted-foreground">Percentage</div><div className="font-display text-3xl font-bold tabular">{Math.round(data.percent ?? 0)}%</div></div>
            <div>{(data.pendingReview ?? 0) > 0 ? <Badge tone="warning">{data.pendingReview} answer{data.pendingReview === 1 ? '' : 's'} still being graded</Badge> : data.passed === true ? <Badge tone="success">Passed</Badge> : data.passed === false ? <Badge tone="danger">Not passed{data.assessment.passPercent ? ` (pass mark ${data.assessment.passPercent}%)` : ''}</Badge> : <Badge tone="neutral">Graded</Badge>}</div>
          </div>
        )}
        {graded && (data.pendingReview ?? 0) > 0 && <p className="mt-3 text-xs text-muted-foreground">Your score will update when grading finishes.</p>}
      </Card>
      <div className="space-y-3">
        {data.questions.map((x, i) => <ReviewQuestion key={x.id} n={i + 1} q={x} graded={Boolean(graded)} answers={Boolean(data.answersVisible)} />)}
      </div>
    </>
  );
}

function ReviewQuestion({ n, q, graded, answers }: { n: number; q: AttemptQuestion; graded: boolean; answers: boolean }) {
  const chosen = (q.response?.optionIds as string[] | undefined) ?? [];
  const correct = q.correctAnswer?.optionIds ?? [];
  return (
    <Card>
      <CardContent className="space-y-3 pt-5">
        <div className="flex items-start justify-between gap-3">
          <p className="whitespace-pre-wrap text-sm font-medium">{n}. {q.prompt}</p>
          {graded && (
            <div className="flex shrink-0 items-center gap-2">
              {q.gradingState === 'PENDING_MANUAL' || q.gradingState === 'PENDING_SANDBOX' ? <Badge tone="warning">Being graded</Badge> : q.isCorrect ? <LuCircleCheck className="size-5 text-success" aria-label="Correct" /> : <LuCircleX className="size-5 text-destructive" aria-label="Not fully correct" />}
              <span className="tabular text-sm">{q.marksAwarded ?? '—'} / {q.marks}</span>
            </div>
          )}
        </div>
        {q.options ? (
          <ul className="space-y-1.5">
            {q.options.map((o) => {
              const on = chosen.includes(o.id);
              const right = answers && correct.includes(o.id);
              return <li key={o.id} className={cn('flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm', right && 'border-success/50 bg-success/10', on && !right && answers && 'border-destructive/40 bg-destructive/5')}>{on ? '●' : '○'} {o.text}{right && <span className="ml-auto text-xs text-success">Correct</span>}{on && <span className="text-xs text-muted-foreground">{right ? '' : ' (your answer)'}</span>}</li>;
            })}
          </ul>
        ) : q.type === 'CODING' ? (
          <div className="space-y-2">
            {q.response ? <pre className="max-h-72 overflow-auto rounded-md bg-muted/60 p-3 font-mono text-xs">{String(q.response.code)}</pre> : <p className="text-sm text-muted-foreground">No answer</p>}
            {graded && q.tests && <ul className="space-y-1 text-xs">{q.tests.map((t, i) => <li key={i} className="flex items-center gap-2">{t.passed ? <LuCircleCheck className="size-3.5 text-success" /> : <LuCircleX className="size-3.5 text-destructive" />}{t.hidden ? 'Hidden test' : `Test ${i + 1}`}: {humanize(t.status)}{t.timeMs != null ? ` · ${t.timeMs} ms` : ''}{t.message && <span className="text-muted-foreground"> — {t.message}</span>}</li>)}</ul>}
          </div>
        ) : (
          <div className="text-sm"><span className="text-muted-foreground">Your answer: </span>{q.response ? String(q.type === 'NUMERIC' ? q.response.value : q.response.text) : <span className="text-muted-foreground">No answer</span>}{answers && q.correctAnswer && (q.type === 'NUMERIC' ? <div className="text-success">Correct answer: {q.correctAnswer.value}{q.correctAnswer.tolerance ? ` (±${q.correctAnswer.tolerance})` : ''}</div> : q.correctAnswer.accepted?.length ? <div className="text-success">Accepted: {q.correctAnswer.accepted.join(' / ')}</div> : null)}</div>
        )}
        {graded && q.feedback && <div className="rounded-md bg-muted/60 px-3 py-2 text-[13px]"><span className="font-medium">Feedback: </span>{q.feedback}</div>}
        {answers && q.explanation && <div className="rounded-md border px-3 py-2 text-[13px]"><span className="font-medium">Explanation: </span>{q.explanation}</div>}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── Staff: review & grade an attempt ─────────────────────────

export function StaffAttemptPage() {
  return <RequirePerm perm={['assessment.results.read', 'assessment.manage']}><StaffAttemptInner /></RequirePerm>;
}

function StaffAttemptInner() {
  const { assessmentId = '', attemptId = '' } = useParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'staff-attempt', attemptId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<StaffAttemptView>(`/orgs/${orgId}/assessments/${assessmentId}/results/${attemptId}`) });
  const [grading, setGrading] = useState<null | { answerId: string; max: number; min: number; marks: string; feedback: string; title: string }>(null);
  const grade = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/assessments/${assessmentId}/results/${attemptId}/answers/${grading!.answerId}/grade`, { marksAwarded: Number(grading!.marks), feedback: grading!.feedback.trim() || null }),
    onSuccess: () => { toast.success('Grade saved'); setGrading(null); qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['org', orgId, 'assessment-results', assessmentId] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'assessment-analytics', assessmentId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const t = q.data;
  return (
    <>
      <PageHeader eyebrow={<Link to={path(`/assessments/${assessmentId}`)} className="hover:underline">Assessment results</Link>} title={t.student.fullName} description={`${t.student.email} · attempt ${t.attemptNumber} · submitted ${t.submittedAt ? formatDateTime(t.submittedAt) : '—'}`} />
      <Card className="mb-5 p-5">
        <div className="flex flex-wrap items-center gap-6">
          <div><div className="text-xs text-muted-foreground">Score</div><div className="font-display text-3xl font-bold tabular">{t.score ?? 0} <span className="text-lg font-normal text-muted-foreground">/ {t.maxScore}</span></div></div>
          <div><div className="text-xs text-muted-foreground">Percentage</div><div className="font-display text-3xl font-bold tabular">{Math.round(t.percent ?? 0)}%</div></div>
          <div>{t.pendingReview > 0 ? <Badge tone="warning">{t.pendingReview} to grade</Badge> : t.passed === true ? <Badge tone="success">Passed</Badge> : t.passed === false ? <Badge tone="danger">Failed</Badge> : <Badge tone="neutral">Graded</Badge>}</div>
        </div>
      </Card>
      <div className="space-y-3">
        {t.questions.map((x, i) => {
          const a = x.answer;
          const pending = a?.gradingState === 'PENDING_MANUAL' || a?.gradingState === 'PENDING_SANDBOX';
          const chosen = (a?.response?.optionIds as string[] | undefined) ?? [];
          return (
            <Card key={x.id}>
              <CardContent className="space-y-3 pt-5">
                <div className="flex items-start justify-between gap-3">
                  <p className="whitespace-pre-wrap text-sm font-medium">{i + 1}. {x.prompt}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    {pending && <Badge tone="warning">{a!.gradingState === 'PENDING_SANDBOX' ? 'Sandbox running' : 'Needs grading'}</Badge>}
                    {a && !pending && a.gradingState !== 'AUTO' && <Badge tone="neutral">{humanize(a.gradingState)}</Badge>}
                    <span className="tabular text-sm">{a?.marksAwarded ?? (a ? '—' : 0)} / {x.marks}</span>
                  </div>
                </div>
                {x.options ? (
                  <ul className="space-y-1">{x.options.map((o) => <li key={o.id} className={cn('rounded-md border px-3 py-1.5 text-sm', x.correctAnswer?.optionIds?.includes(o.id) && 'border-success/50 bg-success/10')}>{chosen.includes(o.id) ? '● ' : '○ '}{o.text}</li>)}</ul>
                ) : !a ? <p className="text-sm text-muted-foreground">No answer</p> : x.type === 'CODING' ? (
                  <div className="space-y-2">
                    <div className="text-xs text-muted-foreground">Language: {String(a.response.language)}</div>
                    <pre className="max-h-72 overflow-auto rounded-md bg-muted/60 p-3 font-mono text-xs">{String(a.response.code)}</pre>
                    {a.details?.error && <p className="text-xs text-warning-foreground">{a.details.error}</p>}
                    {a.details?.results && <ul className="space-y-0.5 text-xs">{a.details.results.map((r, j) => <li key={j}>{r.passed ? '✓' : '✗'} Test {j + 1}{r.hidden ? ' (hidden)' : ''}: {humanize(r.status)}{r.message ? ` — ${r.message}` : ''}</li>)}</ul>}
                    {x.testCases && <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Test cases</summary><ul className="mt-1 space-y-1">{x.testCases.map((c, j) => <li key={j} className="font-mono">{c.hidden ? '[hidden] ' : ''}in: {c.input.replace(/\n/g, '⏎')} → out: {c.expectedOutput.replace(/\n/g, '⏎')}</li>)}</ul></details>}
                  </div>
                ) : <div className="text-sm"><span className="text-muted-foreground">Answer: </span><span className="whitespace-pre-wrap">{String(x.type === 'NUMERIC' ? a.response.value : a.response.text)}</span>{x.correctAnswer && <div className="text-xs text-success">{x.type === 'NUMERIC' ? `Correct: ${x.correctAnswer.value} (±${x.correctAnswer.tolerance ?? 0})` : x.correctAnswer.accepted?.length ? `Accepted: ${x.correctAnswer.accepted.join(' / ')}` : 'No accepted answers set — manual grading'}</div>}</div>}
                {a?.feedback && <div className="rounded-md bg-muted/60 px-3 py-2 text-[13px]"><span className="font-medium">Feedback: </span>{a.feedback}</div>}
                {a && t.canGrade && (x.type === 'CODING' || x.type === 'SHORT_TEXT' || pending || a.gradingState === 'MANUAL') && (
                  <Button size="sm" variant={pending ? 'default' : 'outline'} onClick={() => setGrading({ answerId: a.id, max: x.marks, min: -x.negativeMarks, marks: a.marksAwarded != null ? String(a.marksAwarded) : '', feedback: a.feedback ?? '', title: `Question ${i + 1}` })}>{pending ? 'Grade' : 'Change grade'}</Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {grading && (
        <Dialog open onOpenChange={(o) => !o && setGrading(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Grade {grading.title}</DialogTitle><DialogDescription>Marks from {grading.min} to {grading.max}. The student is notified when their last pending answer is graded.</DialogDescription></DialogHeader>
            <DialogBody className="space-y-3">
              <Field label="Marks" htmlFor="g-marks" required><Input id="g-marks" type="number" step="0.25" min={grading.min} max={grading.max} value={grading.marks} onChange={(e) => setGrading({ ...grading, marks: e.target.value })} className="w-32" /></Field>
              <Field label="Feedback (optional)" htmlFor="g-fb"><Textarea id="g-fb" rows={3} value={grading.feedback} onChange={(e) => setGrading({ ...grading, feedback: e.target.value })} /></Field>
            </DialogBody>
            <DialogFooter><Button variant="outline" onClick={() => setGrading(null)}>Cancel</Button><Button disabled={grading.marks === ''} loading={grade.isPending} onClick={() => grade.mutate()}>Save grade</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
