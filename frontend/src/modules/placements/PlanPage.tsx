/** What would open more drives for this student, counted from the college's own drives. */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuArrowRight, LuCalendarPlus, LuMapPinned } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { RequirePerm } from '../organization/shared';

interface DriveRef { id: string; title: string; company: string; ctcLpa: number | null; open: boolean }
interface Plan { blocker: string | null; drives: number; forMe: number; eligible: number; applyNow: DriveRef[]; applyNowCount: number; steps: { kind: string; title: string; detail: string; opens: number; drives: DriveRef[]; link: 'profile' | 'learning' | null }[]; skills: { name: string; drives: number; programmes: { id: string; title: string }[] }[]; note: string }

export async function downloadCalendar(orgId: string) {
  try {
    const r = await api.get<{ count: number; ics: string }>(`/orgs/${orgId}/my-calendar`);
    if (!r.count) return void toast.info('You have no dates coming up yet');
    const url = URL.createObjectURL(new Blob([r.ics], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'placement-dates.ics'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast.success(`${r.count} date${r.count === 1 ? '' : 's'} saved. Open the file to add them to your calendar.`);
  } catch (e) { toast.error(errorMessage(e)); }
}

export function PlanPage() {
  return <RequirePerm perm="placement.application.apply"><PlanInner /></RequirePerm>;
}

function DriveLinks({ list }: { list: DriveRef[] }) {
  const { path } = useOrg();
  return <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">{list.map((d) => <li key={d.id}><Link to={path(`/opportunities/${d.id}`)} className="inline-block rounded-full border px-2.5 py-1 hover:border-primary hover:text-primary">{d.company}: {d.title}{d.ctcLpa != null ? `, ${d.ctcLpa} LPA` : ''}{d.open ? '' : ' (past)'}</Link></li>)}</ul>;
}

function PlanInner() {
  const { orgId, path } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'my-plan'], queryFn: () => api.get<Plan>(`/orgs/${orgId}/my-plan`) });
  const p = q.data;
  return (
    <>
      <PageHeader title="My placement plan" description="Which changes would let you apply to more of the companies that come here." actions={<Button variant="outline" onClick={() => downloadCalendar(orgId)}><LuCalendarPlus /> Save my dates</Button>} />
      {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : q.error || !p ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !p.drives ? <Card><EmptyState icon={<LuMapPinned />} title="No drives to learn from yet" description="Once your college has run a few drives, this page shows what they asked for and how you compare." /></Card> : (
        <>
          {p.blocker && <p role="status" className="mb-5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm">{p.blocker}</p>}
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <StatCard label="Drives for your branch and year" value={p.forMe} hint={`of ${p.drives} in the last 12 months`} />
            <StatCard label="You qualify for" value={p.eligible} hint={p.forMe ? `${Math.round((p.eligible / p.forMe) * 100)}% of those` : undefined} />
            <StatCard label="Open to apply now" value={p.applyNowCount} to={path('/opportunities')} />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="space-y-5">
              {p.applyNow.length > 0 && <Card><CardHeader><CardTitle>Apply to these first</CardTitle><CardDescription>You qualify and haven’t applied.</CardDescription></CardHeader><CardContent className="pt-0"><DriveLinks list={p.applyNow} /></CardContent></Card>}
              <Card>
                <CardHeader><CardTitle>What would open more drives</CardTitle><CardDescription>Each one counts drives you miss for that reason alone.</CardDescription></CardHeader>
                <CardContent className="pt-0">
                  {!p.steps.length ? <p className="text-sm text-muted-foreground">{p.forMe && p.eligible === p.forMe ? 'You qualify for every drive held for your branch and year.' : 'No single change stands out. Open a drive to see everything it asks for.'}</p> : (
                    <ol className="divide-y">
                      {p.steps.map((s) => (
                        <li key={s.title} className="flex gap-4 py-4 first:pt-0 last:pb-0">
                          <div className="w-14 shrink-0 text-center"><div className="font-display text-2xl font-bold tabular text-primary">+{s.opens}</div><div className="text-xs text-muted-foreground">drive{s.opens === 1 ? '' : 's'}</div></div>
                          <div className="min-w-0">
                            <div className="font-medium">{s.title}</div><p className="text-sm text-muted-foreground">{s.detail}</p>
                            <DriveLinks list={s.drives} />
                            {s.link && <Link to={path(`/${s.link}`)} className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline">{s.link === 'profile' ? 'Open my profile' : 'Find a programme'} <LuArrowRight className="size-3.5" /></Link>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </CardContent>
              </Card>
            </div>
            <Card className="self-start">
              <CardHeader><CardTitle>Skills companies asked for</CardTitle><CardDescription>Ones that aren’t on your profile yet.</CardDescription></CardHeader>
              <CardContent className="pt-0">
                {!p.skills.length ? <p className="text-sm text-muted-foreground">Your profile covers every skill these drives listed.</p> : <ul className="space-y-3">{p.skills.map((s) => <li key={s.name} className="text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{s.name}</span><Badge>{s.drives} drive{s.drives === 1 ? '' : 's'}</Badge></div>{s.programmes.map((g) => <Link key={g.id} to={path(`/learning/${g.id}`)} className="block text-xs text-primary hover:underline">{g.title}</Link>)}</li>)}</ul>}
                <p className="mt-4 text-xs text-muted-foreground">Have a skill already? <Link to={path('/profile')} className="text-primary hover:underline">Add it to your profile</Link>.</p>
              </CardContent>
            </Card>
          </div>
          <p className="mt-5 text-xs text-muted-foreground">{p.note}</p>
        </>
      )}
    </>
  );
}
