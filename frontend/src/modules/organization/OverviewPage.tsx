import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LuArrowRight, LuBuilding2, LuCalendarRange, LuGraduationCap, LuKeyRound, LuMail, LuUserCheck, LuUsers } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { humanize, timeAgo } from '@/lib/utils';

interface Overview {
  members: { staff: number; studentAlumni: number } | null;
  pendingVerifications: number | null;
  departments: number;
  batches: number;
  pendingInvitations: number | null;
  recentActivity: { id: string; action: string; createdAt: string; actor: { fullName: string } | null }[] | null;
}

export function OrgOverviewPage() {
  const { orgId, me, can, canAny, path } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'overview'], queryFn: () => api.get<Overview>(`/orgs/${orgId}/overview`) });
  const isStudent = me.userType === 'STUDENT_ALUMNI';

  return (
    <>
      <PageHeader
        eyebrow={isStudent ? 'Student workspace' : 'Organization workspace'}
        title={me.organization.name}
        description={[me.organization.city, me.organization.state].filter(Boolean).join(', ') || undefined}
      />
      {q.isLoading ? (
        <Card><TableSkeleton /></Card>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {q.data!.members && <StatCard label="Active staff" value={q.data!.members.staff} icon={<LuUsers />} to={path('/members?userType=ORGANIZATION_STAFF')} />}
            {q.data!.members && <StatCard label="Active students & alumni" value={q.data!.members.studentAlumni} icon={<LuGraduationCap />} to={path('/members?userType=STUDENT_ALUMNI')} />}
            {q.data!.pendingVerifications !== null && (
              <StatCard label="Awaiting verification" value={q.data!.pendingVerifications} icon={<LuUserCheck />} to={path('/members?status=PENDING_VERIFICATION')} hint={q.data!.pendingVerifications ? 'Review membership requests' : 'Queue is clear'} />
            )}
            <StatCard label="Departments · batches" value={`${q.data!.departments} · ${q.data!.batches}`} icon={<LuCalendarRange />} to={canAny('academics.read', 'academics.manage') ? path('/academics') : undefined} />
          </div>

          {can('academics.manage') && q.data!.departments === 0 && (
            <Card className="mt-6 border-dashed">
              <CardContent className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <LuBuilding2 className="size-8 text-primary" />
                <div className="flex-1">
                  <div className="font-semibold">Set up your academic structure</div>
                  <p className="text-sm text-muted-foreground">Departments and batches power scoped roles, membership verification and every later module.</p>
                </div>
                <Button asChild><Link to={path('/academics')}>Add departments <LuArrowRight /></Link></Button>
              </CardContent>
            </Card>
          )}

          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Your access</CardTitle>
                <CardDescription>Roles you hold in this organization. Permissions combine across roles.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {me.roles.length ? me.roles.map((r) => (
                    <span key={r} className="rounded-md border bg-muted/50 px-2 py-1 text-sm font-medium">{humanize(r)}</span>
                  )) : <span className="text-sm text-muted-foreground">No roles assigned yet.</span>}
                </div>
                <div className="text-sm text-muted-foreground">{Object.keys(me.permissions).length} effective permissions</div>
                <div className="flex flex-wrap gap-2">
                  {can('membership.invite') && <Button size="sm" variant="outline" asChild><Link to={path('/invitations')}><LuMail /> Invite people</Link></Button>}
                  {can('role.read') && <Button size="sm" variant="outline" asChild><Link to={path('/roles')}><LuKeyRound /> Roles & permissions</Link></Button>}
                </div>
                {isStudent && (
                  <p className="rounded-md bg-accent/50 p-3 text-sm text-accent-foreground">
                    Your profile, placement drives, preparation programmes and mock interviews will appear here as those modules are released for your institution.
                  </p>
                )}
              </CardContent>
            </Card>
            {q.data!.recentActivity && (
              <Card>
                <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
                {q.data!.recentActivity.length === 0 ? (
                  <EmptyState title="Nothing yet" description="Changes made in this workspace will show here." />
                ) : (
                  <ul className="divide-y">
                    {q.data!.recentActivity.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                        <span className="min-w-0 truncate"><span className="font-medium">{a.actor?.fullName ?? 'System'}</span> <span className="text-muted-foreground">· {humanize(a.action)}</span></span>
                        <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}
