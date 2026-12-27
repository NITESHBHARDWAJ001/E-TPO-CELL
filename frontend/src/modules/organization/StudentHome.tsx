/** Home for students and alumni: what to do now, what is coming up, and drives to apply to. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LuChevronRight } from 'react-icons/lu';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime } from '@/lib/utils';
import type { ApplicationStatus } from '@/types/placements';
import { AppStatusBadge, formatCtc } from '../placements/common';

interface Row { kind: string; id: string; title: string; detail: string | null; at: string | null; link: string }
interface Home {
  todo: Row[]; todoCount: number; coming: (Row & { at: string })[];
  drives: { id: string; title: string; company: string; ctcMinLpa: number | null; ctcMaxLpa: number | null; stipendMonthly: number | null; deadline: string | null }[]; drivesCount: number;
  applications: { driveId: string; title: string; company: string; status: ApplicationStatus; stage: string | null }[]; applicationsCount: number;
  profile: { completeness: number; status: 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'CHANGES_REQUESTED' } | null;
  news: { id: string; title: string; createdAt: string }[];
}
const PROFILE = { DRAFT: 'Not submitted yet', SUBMITTED: 'Being checked by the college', VERIFIED: 'Verified', CHANGES_REQUESTED: 'Needs changes' } as const;

/** Whole calendar days from today, so 1 am tomorrow is "tomorrow" even at 11 pm. */
export function dayWord(at: string, now = new Date()) {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(now)) / 86_400_000);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return days === 0 ? `Today, ${time}` : days === 1 ? `Tomorrow, ${time}` : formatDateTime(at);
}

function Section({ title, more, children }: { title: string; more?: { to: string; label: string }; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3"><CardTitle>{title}</CardTitle>{more && <Link to={more.to} className="shrink-0 text-sm text-primary hover:underline">{more.label}</Link>}</CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  );
}

function Line({ to, title, detail, side }: { to: string; title: string; detail?: ReactNode; side?: ReactNode }) {
  return (
    <li><Link to={to} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/50">
      <div className="min-w-0 flex-1"><div className="text-sm font-medium">{title}</div>{detail && <div className="text-xs text-muted-foreground">{detail}</div>}</div>
      {side}<LuChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link></li>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

export function StudentHome() {
  const { orgId, me, can, path } = useOrg();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['org', orgId, 'my-home'], queryFn: () => api.get<Home>(`/orgs/${orgId}/my-home`), staleTime: 0 });
  const h = q.data;
  const applies = can('placement.application.apply');
  const now = Date.now();
  return (
    <>
      <PageHeader title={`Hello, ${user?.fullName.split(' ')[0] ?? ''}`} description={me.organization.name} />
      {q.isLoading ? <Card><TableSkeleton rows={6} /></Card> : q.error || !h ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-5">
            <Section title="To do">
              {!h.todo.length ? <Empty>Nothing is waiting for you.</Empty> : (
                <ul className="divide-y">{h.todo.map((t) => {
                  const late = t.at && new Date(t.at).getTime() < now;
                  return <Line key={`${t.kind}-${t.id}`} to={path(t.link)} title={t.title} detail={[t.detail, t.at && `${late ? 'was due' : 'by'} ${dayWord(t.at).replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase())}`].filter(Boolean).join(' · ')} side={t.at && (late ? <Badge tone="danger">Late</Badge> : new Date(t.at).getTime() - now < 86_400_000 ? <Badge tone="warning">Soon</Badge> : null)} />;
                })}</ul>
              )}
              {h.todoCount > h.todo.length && <p className="mt-2 text-xs text-muted-foreground">And {h.todoCount - h.todo.length} more after these.</p>}
            </Section>
            {(applies || h.coming.length > 0) && <Section title="Coming up">
              {!h.coming.length ? <Empty>No interviews, rounds or events with a date yet.</Empty> : <ul className="divide-y">{h.coming.map((c) => <Line key={`${c.kind}-${c.id}`} to={path(c.link)} title={c.title} detail={[dayWord(c.at), c.detail].filter(Boolean).join(' · ')} />)}</ul>}
            </Section>}
            {applies && <Section title="Drives you can apply to" more={{ to: path('/opportunities'), label: h.drivesCount > h.drives.length ? `See all ${h.drivesCount}` : 'All drives' }}>
              {!h.drives.length ? <Empty>None right now. You’ll be told when one opens. <Link to={path('/plan')} className="text-primary hover:underline">See what would open more drives</Link></Empty> : (
                <ul className="divide-y">{h.drives.map((d) => <Line key={d.id} to={path(`/opportunities/${d.id}`)} title={`${d.company}: ${d.title}`} detail={[formatCtc(d.ctcMinLpa, d.ctcMaxLpa, d.stipendMonthly), d.deadline ? `apply by ${formatDateTime(d.deadline)}` : 'no closing date'].join(' · ')} />)}</ul>
              )}
            </Section>}
          </div>
          <div className="space-y-5">
            {applies && <Section title="Your applications">
              {!h.applications.length ? <Empty>No applications in progress.</Empty> : <ul className="divide-y">{h.applications.map((a) => <Line key={a.driveId} to={path(`/opportunities/${a.driveId}`)} title={a.company} detail={[a.title, a.stage].filter(Boolean).join(' · ')} side={<AppStatusBadge status={a.status} />} />)}</ul>}
              {h.applicationsCount > h.applications.length && <p className="mt-2 text-xs text-muted-foreground">And {h.applicationsCount - h.applications.length} more under Drives, My applications.</p>}
            </Section>}
            {h.profile && <Section title="Your profile" more={{ to: path('/profile'), label: 'Open' }}>
              <div className="flex justify-between text-sm"><span>{h.profile.completeness}% complete</span><span className={cn(h.profile.status === 'VERIFIED' ? 'text-success' : 'text-muted-foreground')}>{PROFILE[h.profile.status]}</span></div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${h.profile.completeness}%` }} /></div>
            </Section>}
            <Section title="Announcements" more={{ to: path('/announcements'), label: 'All' }}>
              {!h.news.length ? <Empty>None yet.</Empty> : <ul className="divide-y">{h.news.map((n) => <Line key={n.id} to={path('/announcements')} title={n.title} detail={formatDate(n.createdAt)} />)}</ul>}
            </Section>
          </div>
        </div>
      )}
    </>
  );
}
