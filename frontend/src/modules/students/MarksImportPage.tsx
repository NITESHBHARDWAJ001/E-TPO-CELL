/** Marks from the exam office's sheet: preview every change first, then save and lock. */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuUpload } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { PageHeader } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { RequirePerm } from '../organization/shared';
import { readSheet } from './sheet';

interface Result { dryRun: boolean; totalRows: number; errors: number; changed: number; unchanged: number; rows: { row: number; fullName: string | null; studentId: string | null; changes: { field: string; from: number | null; to: number }[]; messages: string[]; status: 'ERROR' | 'CHANGE' | 'SAME' }[] }
const SHOW = 300;

export function MarksImportPage() {
  return <RequirePerm perm="student.update"><MarksImport /></RequirePerm>;
}

function MarksImport() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [csv, setCsv] = useState('');
  const [r, setR] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const run = async (text: string, dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<Result>(`/orgs/${orgId}/students/marks-import`, { csv: text, dryRun });
      setR(res);
      if (!dryRun) { toast.success(`Marks saved for ${res.changed + res.unchanged} students`); qc.invalidateQueries({ queryKey: ['org', orgId] }); }
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); setAsking(false); }
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setR(null); setCsv(''); setBusy(true);
    try { const text = await readSheet(orgId, f); setName(f.name); setCsv(text); await run(text, true); } catch (e) { toast.error(errorMessage(e)); setBusy(false); }
  };
  const good = r ? r.changed + r.unchanged : 0;
  const rows = r ? [...r.rows].sort((a, b) => ['ERROR', 'CHANGE', 'SAME'].indexOf(a.status) - ['ERROR', 'CHANGE', 'SAME'].indexOf(b.status)) : [];
  return (
    <>
      <PageHeader title="Load marks" eyebrow={<Link to={path('/students')} className="hover:underline">Students</Link>} description="Use the exam office’s sheet, so eligibility runs on real marks instead of what students typed." />
      <Card>
        <CardHeader><CardTitle>Choose the sheet</CardTitle><CardDescription>Excel (.xlsx) or CSV, first sheet, headings in the first row. It needs a Roll number or Email column, and any of: CGPA (out of 10), 10th, 12th, Diploma, Active backlogs, Total backlogs, Gap years. Blank cells keep what is there.</CardDescription></CardHeader>
        <CardContent className="space-y-4 pt-0">
          <input ref={input} type="file" accept=".xlsx,.csv,text/csv" className="hidden" aria-label="Choose marks sheet" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }} />
          <div className="flex flex-wrap items-center gap-3"><Button variant="outline" loading={busy && !asking} onClick={() => input.current?.click()}><LuUpload /> Choose file</Button>{name && <span className="text-sm text-muted-foreground">{name}</span>}</div>
          {r && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-sm">
              <span><b className="tabular">{r.changed}</b> will change</span><span><b className="tabular">{r.unchanged}</b> already match</span><span className={r.errors ? 'text-destructive' : ''}><b className="tabular">{r.errors}</b> with problems</span>
              {r.dryRun ? <Button className="sm:ml-auto" disabled={!good || busy} onClick={() => setAsking(true)}>Save marks for {good} students</Button> : <Badge tone="success" className="sm:ml-auto">Saved</Badge>}
            </div>
          )}
        </CardContent>
        {r && (
          <>
            <Table stack>
              <THead><TR><TH>Row</TH><TH>Student</TH><TH>What changes</TH></TR></THead>
              <TBody>{rows.slice(0, SHOW).map((x) => <TR key={x.row}><TD className="tabular">{x.row}</TD><TD className="font-medium">{x.fullName ?? 'Not found'}<div className="text-xs font-normal text-muted-foreground">{x.studentId}</div></TD><TD className="text-sm">{x.status === 'ERROR' ? <span className="text-destructive">{x.messages.join('. ')}</span> : x.status === 'SAME' ? <span className="text-muted-foreground">Already matches</span> : x.changes.map((c) => <div key={c.field}>{c.field}: <span className="text-muted-foreground">{c.from ?? 'blank'}</span> → <b>{c.to}</b></div>)}</TD></TR>)}</TBody>
            </Table>
            {rows.length > SHOW && <p className="border-t px-4 py-3 text-sm text-muted-foreground">Showing the first {SHOW} rows, problems first.</p>}
          </>
        )}
      </Card>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title={`Save marks for ${good} students?`} description={`They replace what students entered, and students can’t edit them afterwards. Those whose marks change are told.${r?.errors ? ` The ${r.errors} rows with problems are skipped.` : ''}`} confirmLabel="Save marks" loading={busy} onConfirm={() => run(csv, false)} />
    </>
  );
}
