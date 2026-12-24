/**
 * Company shortlisting. Filters run on what the company already receives for released candidates;
 * nothing is recorded until the preview is confirmed, and students see nothing until the office publishes.
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload, LuUpload, LuUsers, LuX } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/form-controls';
import { Card, CardContent, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import type { RecruiterCandidate, RecruiterDrive } from '@/types/placements';
import { listCsv, referencesFromCsv } from './csv';
import { flagSummary, type TestResult } from './testTypes';

interface Filters {
  search?: string; minCgpa?: number | null; minTenth?: number | null; minTwelfth?: number | null; maxActiveBacklogs?: number | null;
  departments?: string[]; graduationYears?: number[]; skills?: string[]; skillMatch?: 'ALL' | 'ANY';
}
interface Preview { shortlisted: number; others: number; unknown: number; overwritten: number; names: string[] }
type Others = 'LEAVE' | 'FAILED' | 'ON_HOLD';
const OTHERS_LABEL: Record<Others, string> = { LEAVE: 'Leave undecided', FAILED: 'Mark not selected', ON_HOLD: 'Put on hold' };

/** A missing value never passes a filter on it. CGPA is compared on a 10-point scale. */
function matches(c: RecruiterCandidate, f: Filters) {
  const a = c.academics;
  const atLeast = (value: number | null | undefined, min: number | null | undefined) => min == null || (value != null && value >= min);
  if (f.search && !c.fullName.toLowerCase().includes(f.search.toLowerCase())) return false;
  if (!atLeast(a?.cgpa != null ? (a.cgpa / a.cgpaScale) * 10 : null, f.minCgpa) || !atLeast(a?.tenthPercent, f.minTenth) || !atLeast(a?.twelfthPercent, f.minTwelfth)) return false;
  if (f.maxActiveBacklogs != null && !(a && a.activeBacklogs <= f.maxActiveBacklogs)) return false;
  if (f.departments?.length && !f.departments.includes(c.department ?? '')) return false;
  if (f.graduationYears?.length && !f.graduationYears.includes(c.graduationYear ?? 0)) return false;
  if (f.skills?.length) {
    const have = new Set((c.skills ?? []).map((s) => s.name.toLowerCase()));
    const hit = (s: string) => have.has(s.toLowerCase());
    if (!(f.skillMatch === 'ANY' ? f.skills.some(hit) : f.skills.every(hit))) return false;
  }
  return true;
}

export function ShortlistPage() {
  const { rid = '', driveId = '' } = useParams();
  const qc = useQueryClient();
  const base = `/recruiter/${rid}/company-drive/drives/${driveId}`;
  const driveKey = ['recruiter', rid, 'drive', driveId, 'all'];
  const criteriaKey = ['recruiter', rid, 'company-drive', driveId, 'criteria'];
  const drive = useQuery({ queryKey: driveKey, queryFn: () => api.get<RecruiterDrive>(`/recruiter/${rid}/drives/${driveId}`, { pageSize: 5000 }) });
  const saved = useQuery({ queryKey: criteriaKey, queryFn: () => api.get<{ items: { id: string; name: string; filters: Filters }[] }>(`${base}/criteria`), retry: false });
  const [chosenStage, setStage] = useState('');
  const [f, setF] = useState<Filters>({});
  const [skillText, setSkillText] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [others, setOthers] = useState<Others>('LEAVE');
  const [name, setName] = useState('');
  const [pending, setPending] = useState<Preview | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [minScore, setMinScore] = useState('');
  const d = drive.data;
  const at = (stageId: string) => (d?.candidates ?? []).filter((c) => c.currentStageId === stageId && ['APPLIED', 'IN_PROCESS'].includes(c.status));
  const stageId = chosenStage || d?.stages.find((s) => at(s.id).length)?.id || d?.stages[0]?.id || '';
  const here = at(stageId);
  const test = useQuery({ queryKey: ['recruiter', rid, 'company-drive', driveId, 'test', stageId], queryFn: () => api.get<{ test: { id: string } | null; results: TestResult[] }>(`${base}/stages/${stageId}/test`), enabled: Boolean(stageId), retry: false });
  const scores = useMemo(() => new Map((test.data?.results ?? []).map((r) => [r.applicationId, r])), [test.data]);
  const [rows, setRows] = useState(200);
  const shown = useMemo(() => here.filter((c) => matches(c, f) && (minScore === '' || (scores.get(c.id)?.percent ?? -1) >= Number(minScore))), [here, f, minScore, scores]);
  useEffect(() => setRows(200), [f, minScore, stageId]);
  const uniq = <T,>(xs: (T | null | undefined)[]) => [...new Set(xs.filter((x): x is T => x != null))].sort();
  const departments = uniq(here.map((c) => c.department));
  const years = uniq(here.map((c) => c.graduationYear));
  const hasAcademics = here.some((c) => c.academics);
  const hasSkills = here.some((c) => c.skills);

  const num = (key: 'minCgpa' | 'minTenth' | 'minTwelfth' | 'maxActiveBacklogs', label: string, max: number) => (
    <Field label={label} htmlFor={key}>
      <Input id={key} type="number" min={0} max={max} step={key === 'maxActiveBacklogs' ? 1 : 0.1} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value === '' ? null : Number(e.target.value) })} />
    </Field>
  );
  const setSkills = (text: string) => {
    setSkillText(text);
    setF({ ...f, skills: text.split(',').map((s) => s.trim()).filter(Boolean) });
  };
  const toggle = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const ids = here.filter((c) => picked.has(c.id)).map((c) => c.id);

  const onError = (e: unknown) => toast.error(errorMessage(e));
  const preview = useMutation({ mutationFn: () => api.post<Preview>(`${base}/shortlist/preview`, { stageId, applicationIds: ids, others }), onSuccess: setPending, onError });
  const apply = useMutation({
    mutationFn: () => api.post(`${base}/shortlist`, { stageId, applicationIds: ids, others, expected: { shortlisted: pending!.shortlisted, others: pending!.others } }),
    onSuccess: () => { toast.success('Shortlist sent to the placement office to publish'); setPending(null); setPicked(new Set()); qc.invalidateQueries({ queryKey: driveKey }); },
    onError: (e) => { setPending(null); onError(e); qc.invalidateQueries({ queryKey: driveKey }); },
  });
  const save = useMutation({
    mutationFn: () => api.put(`${base}/criteria`, { name: name.trim(), filters: f }),
    onSuccess: () => { toast.success('Filter saved'); setName(''); qc.invalidateQueries({ queryKey: criteriaKey }); },
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`${base}/criteria/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: criteriaKey }), onError });

  const download = () => {
    const url = URL.createObjectURL(new Blob(['﻿' + listCsv(shown, picked)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'candidates.csv' });
    a.click();
    URL.revokeObjectURL(url);
  };
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1_000_000) return void toast.error('That file is too large');
    const refs = referencesFromCsv(await file.text());
    if (!refs) return void toast.error('The file needs the “reference” and “shortlist” columns from the downloaded list');
    const found = here.filter((c) => refs.includes(c.id)).map((c) => c.id);
    setPicked(new Set(found));
    const missing = refs.length - found.length;
    toast.success(`${found.length} ticked from the file${missing ? `, ${missing} not at this round` : ''}. Check, then preview.`);
  };

  if (drive.isLoading || saved.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (drive.error || !d) return <Card><ErrorState error={drive.error} onRetry={drive.refetch} /></Card>;
  if (saved.error) return <Card><ErrorState error={saved.error} onRetry={saved.refetch} /></Card>;
  const stage = d.stages.find((s) => s.id === stageId);

  return (
    <>
      <PageHeader eyebrow={<Link to={`/app/recruiter/${rid}/drives/${driveId}`} className="hover:underline">{d.title}</Link>} title="Shortlist candidates" description="Filter, tick and preview. The placement office publishes the result to students."
        actions={stageId && <Button variant="outline" asChild><Link to={`/app/recruiter/${rid}/drives/${driveId}/rounds/${stageId}/test`}>{test.data?.test ? 'Online test for this round' : 'Create an online test'}</Link></Button>} />
      {d.totalShared > d.candidates.length && <div className="mb-5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">Showing the first {d.candidates.length} of {d.totalShared} shared candidates. Shortlisting handles up to 5,000 at a time, so ask the placement office to release candidates in batches.</div>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader><CardTitle>Filters</CardTitle></CardHeader>
          <CardContent className="space-y-3 pt-0">
            <Field label="Name" htmlFor="search"><Input id="search" value={f.search ?? ''} onChange={(e) => setF({ ...f, search: e.target.value })} /></Field>
            {hasAcademics ? (
              <>
                {num('minCgpa', 'Minimum CGPA (out of 10)', 10)}
                <div className="grid grid-cols-2 gap-2">{num('minTenth', 'Min 10th %', 100)}{num('minTwelfth', 'Min 12th %', 100)}</div>
                {num('maxActiveBacklogs', 'Most active backlogs', 100)}
              </>
            ) : <p className="text-xs text-muted-foreground">Marks are not shared with you for this drive.</p>}
            {hasSkills && (
              <>
                <Field label="Skills" htmlFor="skills" hint="Separate with commas"><Input id="skills" value={skillText} onChange={(e) => setSkills(e.target.value)} /></Field>
                <Select aria-label="Skill match" value={f.skillMatch ?? 'ALL'} onChange={(e) => setF({ ...f, skillMatch: e.target.value as 'ALL' | 'ANY' })}>
                  <option value="ALL">Has all of these</option><option value="ANY">Has any of these</option>
                </Select>
              </>
            )}
            {departments.length > 1 && (
              <Field label="Department" htmlFor="dept">
                <Select id="dept" value={f.departments?.[0] ?? ''} onChange={(e) => setF({ ...f, departments: e.target.value ? [e.target.value] : [] })}>
                  <option value="">All</option>{departments.map((x) => <option key={x} value={x}>{x}</option>)}
                </Select>
              </Field>
            )}
            {years.length > 1 && (
              <Field label="Graduation year" htmlFor="year">
                <Select id="year" value={f.graduationYears?.[0] ?? ''} onChange={(e) => setF({ ...f, graduationYears: e.target.value ? [Number(e.target.value)] : [] })}>
                  <option value="">All</option>{years.map((x) => <option key={x} value={x}>{x}</option>)}
                </Select>
              </Field>
            )}
            {scores.size > 0 && <Field label="Minimum test score %" htmlFor="minScore" hint="Not saved with filters"><Input id="minScore" type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(e.target.value)} /></Field>}
            <Button size="sm" variant="ghost" onClick={() => { setF({}); setSkillText(''); setMinScore(''); }}>Clear filters</Button>
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">Saved filters</p>
              {!saved.data?.items.length && <p className="text-xs text-muted-foreground">None yet.</p>}
              {saved.data?.items.map((s) => (
                <div key={s.id} className="flex items-center gap-1">
                  <Button size="sm" variant="outline" className="min-w-0 flex-1 justify-start truncate" onClick={() => { setF(s.filters); setSkillText(s.filters.skills?.join(', ') ?? ''); }}>{s.name}</Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${s.name}`} onClick={() => remove.mutate(s.id)}><LuX /></Button>
                </div>
              ))}
              <div className="flex gap-2">
                <Input aria-label="Name for these filters" placeholder="Name these filters" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
                <Button size="sm" variant="outline" disabled={name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <Select className="h-9 w-60" aria-label="Round" value={stageId} onChange={(e) => { setStage(e.target.value); setPicked(new Set()); }}>
              {d.stages.map((s, i) => <option key={s.id} value={s.id}>Round {i + 1}: {s.name} ({at(s.id).length})</option>)}
            </Select>
            <span className="text-sm text-muted-foreground">{shown.length} of {here.length} match · {ids.length} ticked</span>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" disabled={!shown.length} onClick={download}><LuDownload /> Download CSV</Button>
              <Button size="sm" variant="outline" disabled={!here.length} onClick={() => fileRef.current?.click()}><LuUpload /> Upload CSV</Button>
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" aria-label="Shortlist file" onChange={upload} />
            </div>
          </div>
          {!here.length ? <EmptyState icon={<LuUsers />} title="No candidates at this round" description="Candidates appear once the placement office releases them and earlier results are published." /> : !shown.length ? <EmptyState icon={<LuUsers />} title="No one matches these filters" /> : (
            <Table stack>
              <THead><TR>
                <TH><Checkbox aria-label="Tick everyone shown" checked={shown.every((c) => picked.has(c.id))} onCheckedChange={(on) => setPicked((p) => { const n = new Set(p); shown.forEach((c) => (on === true ? n.add(c.id) : n.delete(c.id))); return n; })} /></TH>
                <TH>Candidate</TH><TH>Academics</TH><TH>Skills</TH>{scores.size > 0 && <TH>Test</TH>}<TH>This round</TH>
              </TR></THead>
              <TBody>
                {shown.slice(0, rows).map((c) => (
                  <TR key={c.id}>
                    <TD><Checkbox aria-label={`Shortlist ${c.fullName}`} checked={picked.has(c.id)} onCheckedChange={(on) => toggle(c.id, on === true)} /></TD>
                    <TD className="font-medium">{c.fullName}<div className="text-xs font-normal text-muted-foreground">{[c.department, c.graduationYear].filter(Boolean).join(' · ')}</div></TD>
                    <TD className="text-sm">{c.academics ? <>CGPA {c.academics.cgpa ?? '—'}/{c.academics.cgpaScale}<div className="text-xs text-muted-foreground">{c.academics.activeBacklogs} backlog{c.academics.activeBacklogs === 1 ? '' : 's'}</div></> : '—'}</TD>
                    <TD className="max-w-60 text-xs">{c.skills?.map((s) => s.name).join(', ') || '—'}</TD>
                    {scores.size > 0 && <TD className="text-xs">{(() => { const r = scores.get(c.id); return !r ? 'Not taken' : r.percent == null ? 'In progress' : <><span className="text-sm">{r.percent}%</span><div className="text-muted-foreground">Flags: {flagSummary(r.flags)}</div></>; })()}</TD>}
                    <TD className="text-xs">{({ PASSED: 'Shortlisted', FAILED: 'Not selected', ABSENT: 'Absent', ON_HOLD: 'On hold', PENDING: 'Undecided' } as const)[c.results.find((r) => r.stageId === stageId)?.outcome ?? 'PENDING']}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
          {shown.length > rows && <div className="flex items-center justify-between border-t p-3 text-sm"><span>Showing {rows} of {shown.length}. Ticking everyone ticks all {shown.length}, not only these.</span><Button size="sm" variant="outline" onClick={() => setRows(rows + 200)}>Show 200 more</Button></div>}
          <div className="flex flex-wrap items-center gap-2 border-t p-3">
            <span className="text-sm">Everyone else at this round:</span>
            <Select className="h-9 w-48" aria-label="Everyone else" value={others} onChange={(e) => setOthers(e.target.value as Others)}>
              {(Object.keys(OTHERS_LABEL) as Others[]).map((o) => <option key={o} value={o}>{OTHERS_LABEL[o]}</option>)}
            </Select>
            <Button className="ml-auto" disabled={!ids.length} loading={preview.isPending} onClick={() => preview.mutate()}>Preview shortlist</Button>
          </div>
        </Card>
      </div>
      <ConfirmDialog
        open={Boolean(pending)}
        onOpenChange={(o) => !o && setPending(null)}
        title={`Shortlist ${pending?.shortlisted ?? 0} for ${stage?.name ?? 'this round'}?`}
        description="This records the outcomes. Students see nothing until the placement office publishes the round."
        confirmLabel="Send shortlist"
        loading={apply.isPending}
        onConfirm={() => apply.mutate()}
      >
        {pending && (
          <div className="space-y-2 text-sm">
            <p>{pending.names.join(', ')}{pending.shortlisted > pending.names.length ? ` and ${pending.shortlisted - pending.names.length} more` : ''}</p>
            <p>{others === 'LEAVE' ? 'Everyone else stays undecided.' : `${pending.others} other${pending.others === 1 ? '' : 's'}: ${OTHERS_LABEL[others].toLowerCase()}.`}</p>
            {pending.overwritten > 0 && <p className="text-destructive">{pending.overwritten} earlier outcome{pending.overwritten === 1 ? '' : 's'} will be replaced.</p>}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
