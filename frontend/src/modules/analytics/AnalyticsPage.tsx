import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LuDownload, LuFileText } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form-controls';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { humanize } from '@/lib/utils';
import { RequirePerm, useBatches, useDepartments } from '../organization/shared';
import { useSeasons } from '../placements/SeasonsPage';

interface Row { name: string; students: number; placed: number; offers: number; rate: number | null }
interface Report {
  level: 'ORGANIZATION' | 'DEPARTMENT';
  placement: { students: number; uniquePlaced: number; totalOffers: number; placementRate: number | null; multipleOfferStudents: number; offCampusOffers: number; highestCtcLpa: number | null; averageCtcLpa: number | null; medianCtcLpa: number | null; byDepartment: Row[]; byBatch: Row[]; topRecruiters: { name: string; offers: number; students: number }[]; ctcBands: { label: string; offers: number }[] };
  funnel: { applications: number; studentsApplied: number; byStatus: { status: string; count: number }[] };
  readiness: { profiles: number; averageCompleteness: number | null; completeness: { label: string; students: number }[]; verification: { status: string; count: number }[]; topSkills: { name: string; students: number }[] };
  engagement: { tasks: { assigned: number; completed: number; completionRate: number | null }; assessments: { attempts: number; studentsAttempted: number; averagePercent: number | null; passRate: number | null }; programmes: { enrolments: number; studentsEnrolled: number }; mockInterviews: { completed: number; averageScore: number | null } };
  employers?: { companiesByStage: { stage: string; companies: number }[]; totalCompanies: number; drivesByStatus: { status: string; drives: number }[]; outreachSentLast30Days: number };
}

// Categorical slots 1 and 2 from the validated reference palette (fixed order). Axis and grid use theme tokens.
const BLUE = 'var(--viz-1, #257de0)';
const ORANGE = 'var(--viz-2, #f47230)';
const nz = (v: number | null | undefined, suffix = '') => (v == null ? '—' : `${v}${suffix}`);

const TABLES = [['summary', 'Summary'], ['departments', 'By department'], ['batches', 'By batch'], ['recruiters', 'Top recruiters'], ['ctc-bands', 'CTC bands'], ['funnel', 'Application funnel'], ['readiness', 'Readiness'], ['skills', 'Top skills'], ['engagement', 'Engagement']] as const;

export function AnalyticsPage() {
  return <RequirePerm perm={['analytics.view.organization', 'analytics.view.department']}><Inner /></RequirePerm>;
}

function Inner() {
  const { orgId } = useOrg();
  const seasons = useSeasons();
  const [seasonId, setSeasonId] = useState('');
  const departments = useDepartments();
  const batches = useBatches();
  const [departmentId, setDepartmentId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [table, setTable] = useState('summary');
  const [busy, setBusy] = useState(false);
  const query = { ...(departmentId && { departmentId }), ...(batchId && { batchId }), ...(seasonId && { seasonId }) };
  const q = useQuery({ queryKey: ['org', orgId, 'analytics', departmentId, batchId, seasonId], queryFn: () => api.get<Report>(`/orgs/${orgId}/analytics`, query) });

  const download = async (format: 'csv' | 'pdf') => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ format, ...(format === 'csv' && { table }), ...query }).toString();
      await files.download(`/orgs/${orgId}/analytics/export?${qs}`, format === 'pdf' ? 'report.pdf' : `${table}.csv`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  const r = q.data;
  return (
    <div className="viz-root">
      <style>{`.viz-root{--viz-1:#257de0;--viz-2:#f47230}.dark .viz-root{--viz-1:#338ced;--viz-2:#e76624}`}</style>
      <PageHeader
        title="Analytics"
        description={r?.level === 'DEPARTMENT' ? 'Placement, readiness and engagement for the departments you oversee. Aggregates only.' : 'Placement, readiness and engagement across your organisation. Aggregates only.'}
        actions={
          <Can perm="report.export">
            <Select className="h-9 w-40" aria-label="CSV table" value={table} onChange={(e) => setTable(e.target.value)}>{TABLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{r?.employers && <><option value="employers">Employer pipeline</option><option value="drives">Drives</option></>}</Select>
            <Button variant="outline" loading={busy} onClick={() => download('csv')}><LuDownload /> CSV</Button>
            <Button variant="outline" loading={busy} onClick={() => download('pdf')}><LuFileText /> PDF report</Button>
          </Can>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select className="h-9 w-48" aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">All departments</option>{departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
        <Select className="h-9 w-48" aria-label="Batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}><option value="">All batches</option>{batches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
        {Boolean(seasons.data?.items.length) && <Select className="h-9 w-48" aria-label="Season" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}><option value="">All seasons</option>{seasons.data!.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
      </div>
      {q.isLoading ? <Card><TableSkeleton rows={6} /></Card> : q.error || !r ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Students" value={r.placement.students} />
            <StatCard label="Placed (unique students)" value={r.placement.uniquePlaced} hint={`${nz(r.placement.placementRate, '%')} placement rate`} />
            <StatCard label="Total offers" value={r.placement.totalOffers} hint={r.placement.multipleOfferStudents === 1 ? '1 student holds more than one' : `${r.placement.multipleOfferStudents} students hold more than one`} />
            <StatCard label="Median CTC" value={nz(r.placement.medianCtcLpa, ' LPA')} hint={`Highest ${nz(r.placement.highestCtcLpa, ' LPA')} · average ${nz(r.placement.averageCtcLpa, ' LPA')}`} />
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
            <Panel title="Placement by department" description="Students and distinct students placed.">
              <TwoBars data={r.placement.byDepartment} />
            </Panel>
            <Panel title="Placement by batch" description="Students and distinct students placed.">
              <TwoBars data={r.placement.byBatch} />
            </Panel>
            <Panel title="Offers by CTC band" description="Live offers only (extended, accepted, joined).">
              <OneBar data={r.placement.ctcBands.map((b) => ({ name: b.label, value: b.offers }))} label="Offers" />
            </Panel>
            <Panel title="Top recruiters" description="By number of live offers.">
              {r.placement.topRecruiters.length ? <OneBar data={r.placement.topRecruiters.map((b) => ({ name: b.name, value: b.offers }))} label="Offers" horizontal /> : <EmptyState title="No offers yet" />}
            </Panel>
            <Panel title="Application funnel" description={`${r.funnel.applications} applications from ${r.funnel.studentsApplied} students.`}>
              <OneBar data={r.funnel.byStatus.map((b) => ({ name: humanize(b.status), value: b.count }))} label="Applications" />
            </Panel>
            <Panel title="Profile completeness" description={`Average ${nz(r.readiness.averageCompleteness, '%')} across ${r.readiness.profiles} profiles.`}>
              <OneBar data={r.readiness.completeness.map((b) => ({ name: b.label, value: b.students }))} label="Students" />
            </Panel>
            <Panel title="Top skills on profiles" description="Students listing each skill.">
              {r.readiness.topSkills.length ? <OneBar data={r.readiness.topSkills.map((b) => ({ name: b.name, value: b.students }))} label="Students" horizontal /> : <EmptyState title="No skills listed yet" />}
            </Panel>
            <Panel title="Profile verification" description="Where student profiles are in the verification workflow.">
              <OneBar data={r.readiness.verification.map((b) => ({ name: humanize(b.status), value: b.count }))} label="Profiles" />
            </Panel>
          </div>

          <Card>
            <CardHeader><CardTitle>Preparation engagement</CardTitle><CardDescription>How students are using tasks, assessments, programmes and mock interviews.</CardDescription></CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 pt-0 lg:grid-cols-4">
              <Metric label="Task completion" value={nz(r.engagement.tasks.completionRate, '%')} hint={`${r.engagement.tasks.completed} of ${r.engagement.tasks.assigned} assignments`} />
              <Metric label="Assessment average" value={nz(r.engagement.assessments.averagePercent, '%')} hint={`${r.engagement.assessments.attempts} attempts · ${r.engagement.assessments.studentsAttempted} students · pass rate ${nz(r.engagement.assessments.passRate, '%')}`} />
              <Metric label="Programme enrolments" value={r.engagement.programmes.enrolments} hint={`${r.engagement.programmes.studentsEnrolled} students`} />
              <Metric label="Mock interviews" value={r.engagement.mockInterviews.completed} hint={`Average score ${nz(r.engagement.mockInterviews.averageScore)}`} />
            </CardContent>
          </Card>

          {r.employers && (
            <Card>
              <CardHeader><CardTitle>Employer pipeline</CardTitle><CardDescription>{r.employers.totalCompanies} companies · {r.employers.outreachSentLast30Days} outreach emails sent in the last 30 days.</CardDescription></CardHeader>
              <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-5 pt-0 lg:grid-cols-2">
                <OneBar data={r.employers.companiesByStage.map((b) => ({ name: b.stage, value: b.companies }))} label="Companies" horizontal />
                <OneBar data={r.employers.drivesByStatus.map((b) => ({ name: humanize(b.status), value: b.drives }))} label="Drives" />
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: ReactNode; hint: string }) {
  return <div className="rounded-lg border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="text-2xl font-semibold tabular-nums">{value}</div><div className="text-xs text-muted-foreground">{hint}</div></div>;
}

function Panel({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{description}</CardDescription></CardHeader><CardContent className="pt-0">{children}</CardContent></Card>;
}

const axis = { fontSize: 11, fill: 'var(--muted-foreground)' } as const;
const tip = { contentStyle: { background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--popover-foreground)' }, cursor: { fill: 'var(--muted)', opacity: 0.5 } } as const;

function TwoBars({ data }: { data: Row[] }) {
  if (!data.length || data.every((d) => !d.students && !d.offers)) return <EmptyState title="No data for this selection" />;
  return (
    <div role="img" aria-label="Bar chart of students and placed students" className="h-64">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6} />
          <XAxis dataKey="name" tick={axis} tickLine={false} axisLine={false} interval={0} />
          <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...tip} />
          <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="students" name="Students" fill={BLUE} radius={[4, 4, 0, 0]} maxBarSize={28} stroke="var(--card)" strokeWidth={2} />
          <Bar dataKey="placed" name="Placed" fill={ORANGE} radius={[4, 4, 0, 0]} maxBarSize={28} stroke="var(--card)" strokeWidth={2} />
        </BarChart>
      </ResponsiveContainer>
      <DataTable rows={data.map((d) => [d.name, d.students, d.placed, d.rate == null ? '—' : `${d.rate}%`])} head={['Name', 'Students', 'Placed', 'Rate']} />
    </div>
  );
}

function OneBar({ data, label, horizontal = false }: { data: { name: string; value: number }[]; label: string; horizontal?: boolean }) {
  if (!data.length || data.every((d) => !d.value)) return <EmptyState title="No data for this selection" />;
  const h = horizontal ? Math.max(180, data.length * 30 + 20) : 240;
  return (
    <div role="img" aria-label={`Bar chart of ${label.toLowerCase()}`} style={{ height: h }}>
      <ResponsiveContainer>
        <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: 8, right: 16, left: horizontal ? 8 : -16, bottom: 0 }}>
          <CartesianGrid horizontal={!horizontal} vertical={horizontal} stroke="var(--border)" strokeOpacity={0.6} />
          {horizontal ? <><XAxis type="number" tick={axis} tickLine={false} axisLine={false} allowDecimals={false} /><YAxis type="category" dataKey="name" tick={axis} tickLine={false} axisLine={false} width={110} /></> : <><XAxis dataKey="name" tick={axis} tickLine={false} axisLine={false} interval={0} /><YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} /></>}
          <Tooltip {...tip} />
          <Bar dataKey="value" name={label} fill={BLUE} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Screen-reader table view of the same numbers. */
function DataTable({ rows, head }: { rows: (string | number)[][]; head: string[] }) {
  return <table className="sr-only"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>;
}
