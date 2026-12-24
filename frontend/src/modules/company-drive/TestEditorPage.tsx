/** Company side: write the online test for one round, send it for approval and read the results. */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import type { RecruiterDrive } from '@/types/placements';
import { flagSummary, photoSummary, type CompanyTest, type StoredQuestion, type TestQuestionType, type TestResult } from './testTypes';

interface Draft { type: TestQuestionType; prompt: string; options: { text: string; correct: boolean }[]; value: string; accepted: string; marks: number; negativeMarks: number }
const TYPE_LABEL: Record<TestQuestionType, string> = { MCQ_SINGLE: 'One correct option', MCQ_MULTI: 'Several correct options', NUMERIC: 'Number', SHORT_TEXT: 'Short text' };
const blank = (): Draft => ({ type: 'MCQ_SINGLE', prompt: '', options: [{ text: '', correct: true }, { text: '', correct: false }], value: '', accepted: '', marks: 1, negativeMarks: 0 });
const toDraft = (q: StoredQuestion): Draft => ({
  type: q.type, prompt: q.prompt, marks: q.marks, negativeMarks: q.negativeMarks,
  options: q.options.length ? q.options.map((o) => ({ text: o.text, correct: Boolean(q.answer.optionIds?.includes(o.id)) })) : blank().options,
  value: q.answer.value?.toString() ?? '', accepted: q.answer.accepted?.join('\n') ?? '',
});
/** datetime-local wants local time without a zone. */
const local = (iso: string | Date) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export function TestEditorPage() {
  const { rid = '', driveId = '', stageId = '' } = useParams();
  const qc = useQueryClient();
  const url = `/recruiter/${rid}/company-drive/drives/${driveId}/stages/${stageId}/test`;
  const key = ['recruiter', rid, 'company-drive', driveId, 'test', stageId];
  const drive = useQuery({ queryKey: ['recruiter', rid, 'drive', driveId, 'title'], queryFn: () => api.get<RecruiterDrive>(`/recruiter/${rid}/drives/${driveId}`, { pageSize: 1 }) });
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ test: CompanyTest | null; results: TestResult[] }>(url), retry: false, refetchOnWindowFocus: false });
  const [head, setHead] = useState(() => ({ title: '', instructions: '', level: 'BASIC' as 'BASIC' | 'STANDARD', durationMinutes: 30, opensAt: local(new Date()), closesAt: local(new Date(Date.now() + 86_400_000)) }));
  const [questions, setQuestions] = useState<Draft[]>([blank()]);
  const [dirty, setDirty] = useState(false);
  const t = q.data?.test;

  useEffect(() => {
    if (!t) return;
    setHead({ title: t.title, instructions: t.instructions ?? '', level: t.level, durationMinutes: t.durationMinutes, opensAt: local(t.opensAt), closesAt: local(t.closesAt) });
    setQuestions(t.questions.map(toDraft));
    setDirty(false);
  }, [t]);

  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const onError = (e: unknown) => toast.error(errorMessage(e));
  const save = useMutation({
    mutationFn: () => api.put(url, {
      ...head, instructions: head.instructions.trim() || null, opensAt: new Date(head.opensAt).toISOString(), closesAt: new Date(head.closesAt).toISOString(),
      questions: questions.map((x) => ({
        type: x.type, prompt: x.prompt, marks: x.marks, negativeMarks: x.negativeMarks,
        options: x.type.startsWith('MCQ') ? x.options.filter((o) => o.text.trim()) : [],
        value: x.type === 'NUMERIC' && x.value !== '' ? Number(x.value) : null,
        accepted: x.type === 'SHORT_TEXT' ? x.accepted.split('\n').map((s) => s.trim()).filter(Boolean) : [],
      })),
    }),
    onSuccess: () => { toast.success('Draft saved'); refresh(); },
    onError,
  });
  const submit = useMutation({ mutationFn: () => api.post(`${url}/submit`), onSuccess: () => { toast.success('Sent to the placement office for approval'); refresh(); }, onError });

  if (q.isLoading || drive.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const stage = drive.data?.stages.find((s) => s.id === stageId);
  const results = q.data.results;
  const locked = results.length > 0;
  const edit = (i: number, patch: Partial<Draft>) => { setDirty(true); setQuestions((qs) => qs.map((x, j) => (j === i ? { ...x, ...patch } : x))); };
  const setH = (patch: Partial<typeof head>) => { setDirty(true); setHead({ ...head, ...patch }); };

  return (
    <>
      <PageHeader
        eyebrow={<Link to={`/app/recruiter/${rid}/drives/${driveId}/shortlist`} className="hover:underline">{drive.data?.title ?? 'Shortlist'}</Link>}
        title={`Online test: ${stage?.name ?? 'round'}`}
        description="Your questions stay yours. The placement office approves the test before shared candidates can see it."
        actions={<>
          {t && <Badge tone={t.status === 'APPROVED' ? 'success' : t.status === 'SUBMITTED' ? 'warning' : 'neutral'}>{t.status === 'APPROVED' ? 'Approved' : t.status === 'SUBMITTED' ? 'Waiting for approval' : 'Draft'}</Badge>}
          {!locked && <Button variant="outline" loading={save.isPending} onClick={() => save.mutate()}>Save draft</Button>}
          {t?.status === 'DRAFT' && !locked && <Button disabled={dirty} loading={submit.isPending} onClick={() => submit.mutate()}>Send for approval</Button>}
        </>}
      />
      {t?.decisionNote && <div className="mb-5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">Sent back by the placement office: {t.decisionNote}</div>}
      {locked ? (
        <Card>
          <CardHeader><CardTitle>Results</CardTitle><CardDescription>Students have started, so the test can’t be changed. Flags are things the browser noticed; judge them yourself. Use “Shortlist” to record who goes forward.</CardDescription></CardHeader>
          <Table stack>
            <THead><TR><TH>Candidate</TH><TH>Status</TH><TH>Score</TH><TH>Flags</TH><TH>Photos</TH></TR></THead>
            <TBody>{results.map((r) => (
              <TR key={r.id}>
                <TD className="font-medium">{r.name}</TD>
                <TD>{r.status === 'IN_PROGRESS' ? 'In progress' : r.status === 'AUTO_SUBMITTED' ? 'Time ran out' : 'Submitted'}</TD>
                <TD className="tabular">{r.percent == null ? '—' : `${r.score}/${r.maxScore} (${r.percent}%)`}</TD>
                <TD className="text-xs">{flagSummary(r.flags)}</TD>
                <TD className="text-xs">{photoSummary(r.photos)}</TD>
              </TR>
            ))}</TBody>
          </Table>
          <CardContent className="pt-4"><Button asChild><Link to={`/app/recruiter/${rid}/drives/${driveId}/shortlist`}>Shortlist by score</Link></Button></CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Settings</CardTitle></CardHeader>
            <CardContent className="grid gap-4 pt-0 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Title" htmlFor="t-title"><Input id="t-title" value={head.title} onChange={(e) => setH({ title: e.target.value })} /></Field></div>
              <Field label="Opens" htmlFor="t-open"><Input id="t-open" type="datetime-local" value={head.opensAt} onChange={(e) => setH({ opensAt: e.target.value })} /></Field>
              <Field label="Closes" htmlFor="t-close"><Input id="t-close" type="datetime-local" value={head.closesAt} onChange={(e) => setH({ closesAt: e.target.value })} /></Field>
              <Field label="Minutes allowed" htmlFor="t-dur"><Input id="t-dur" type="number" min={5} max={240} value={head.durationMinutes} onChange={(e) => setH({ durationMinutes: Number(e.target.value) })} /></Field>
              <div className="sm:col-span-2">
                <Field label="Safeguards" htmlFor="t-level" hint={head.level === 'STANDARD' ? 'Needs a computer with a camera and Chrome or Edge. Only the placement office sees the photos.' : 'Leaving the page and copying are recorded.'}>
                  <Select id="t-level" value={head.level} onChange={(e) => setH({ level: e.target.value as 'BASIC' | 'STANDARD' })}>
                    <option value="BASIC">Basic</option>
                    <option value="STANDARD">Standard: camera and whole-screen photos, face check</option>
                  </Select>
                </Field>
              </div>
              <div className="sm:col-span-2"><Field label="Instructions" htmlFor="t-ins"><Textarea id="t-ins" rows={2} value={head.instructions} onChange={(e) => setH({ instructions: e.target.value })} /></Field></div>
            </CardContent>
          </Card>
          {questions.map((x, i) => (
            <Card key={i}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle>Question {i + 1}</CardTitle>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove question ${i + 1}`} disabled={questions.length === 1} onClick={() => { setDirty(true); setQuestions(questions.filter((_, j) => j !== i)); }}><LuTrash2 /></Button>
              </CardHeader>
              <CardContent className="space-y-3 pt-0">
                <div className="grid gap-3 sm:grid-cols-[1fr_100px_120px]">
                  <Select aria-label="Question type" value={x.type} onChange={(e) => edit(i, { type: e.target.value as TestQuestionType })}>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                  <Input aria-label="Marks" type="number" min={0.25} step={0.25} value={x.marks} onChange={(e) => edit(i, { marks: Number(e.target.value) })} />
                  <Input aria-label="Marks lost if wrong" title="Marks lost if wrong" type="number" min={0} step={0.25} value={x.negativeMarks} onChange={(e) => edit(i, { negativeMarks: Number(e.target.value) })} />
                </div>
                <Textarea aria-label={`Question ${i + 1} text`} rows={2} placeholder="Question" value={x.prompt} onChange={(e) => edit(i, { prompt: e.target.value })} />
                {x.type.startsWith('MCQ') && (
                  <div className="space-y-2">
                    {x.options.map((o, k) => (
                      <div key={k} className="flex items-center gap-2">
                        <Checkbox aria-label={`Option ${k + 1} is correct`} checked={o.correct} onCheckedChange={(c) => edit(i, { options: x.options.map((y, m) => (m === k ? { ...y, correct: c === true } : x.type === 'MCQ_SINGLE' && c === true ? { ...y, correct: false } : y)) })} />
                        <Input aria-label={`Option ${k + 1}`} placeholder={`Option ${k + 1}`} value={o.text} onChange={(e) => edit(i, { options: x.options.map((y, m) => (m === k ? { ...y, text: e.target.value } : y)) })} />
                      </div>
                    ))}
                    {x.options.length < 8 && <Button size="sm" variant="ghost" onClick={() => edit(i, { options: [...x.options, { text: '', correct: false }] })}><LuPlus /> Option</Button>}
                  </div>
                )}
                {x.type === 'NUMERIC' && <Input aria-label="Correct number" type="number" placeholder="Correct number" value={x.value} onChange={(e) => edit(i, { value: e.target.value })} />}
                {x.type === 'SHORT_TEXT' && <Textarea aria-label="Accepted answers" rows={2} placeholder="Accepted answers, one per line" value={x.accepted} onChange={(e) => edit(i, { accepted: e.target.value })} />}
              </CardContent>
            </Card>
          ))}
          <Button variant="outline" onClick={() => { setDirty(true); setQuestions([...questions, blank()]); }}><LuPlus /> Add question</Button>
        </div>
      )}
    </>
  );
}
