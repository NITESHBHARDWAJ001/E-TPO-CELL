/** Company side of the company drive add-on: the console and the per-drive updates card. */
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuBriefcase } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import type { DriveStatus } from '@/types/placements';
import { DriveStatusBadge } from '../placements/common';
import { UpdateComposer, UpdateList, type DriveUpdate, type UpdateInput } from './common';

interface Console {
  organization: { id: string; name: string };
  drives: {
    id: string; title: string; status: DriveStatus; driveDate: string | null; applicationDeadline: string | null;
    granted: boolean; candidates: number; selected: number; rejected: number; pendingUpdates: number;
    stages: { id: string; name: string; atStage: number; undecided: number; resultsPublishedAt: string | null }[];
  }[];
}
interface CompanyDrive { delegation: { allowDirectUpdates: boolean } | null; updates: DriveUpdate[]; stages: { id: string; name: string }[] }

/** Whether this college has the add-on on, used by the menu. */
export function useCompanyAddon(rid: string | undefined) {
  return useQuery({ queryKey: ['recruiter', rid, 'company-drive', 'status'], queryFn: () => api.get<{ enabled: boolean }>(`/recruiter/${rid}/company-drive/status`), enabled: Boolean(rid), retry: false });
}

export function CompanyConsolePage() {
  const { rid = '' } = useParams();
  const q = useQuery({ queryKey: ['recruiter', rid, 'company-drive', 'console'], queryFn: () => api.get<Console>(`/recruiter/${rid}/company-drive`), retry: false });
  if (q.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  const { drives, organization } = q.data;
  const sum = (f: (d: Console['drives'][number]) => number) => drives.reduce((n, d) => n + f(d), 0);
  return (
    <>
      <PageHeader eyebrow={`Recruiting at ${organization.name}`} title="Drive console" description="Where each drive stands, counting only the candidates the placement office has shared with you." actions={<Button variant="outline" asChild><Link to="/app/company-network">All colleges</Link></Button>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <StatCard label="Running drives" value={drives.filter((d) => ['PUBLISHED', 'CLOSED'].includes(d.status)).length} />
        <StatCard label="Shared candidates" value={sum((d) => d.candidates)} />
        <StatCard label="Selected" value={sum((d) => d.selected)} />
        <StatCard label="Waiting for approval" value={sum((d) => d.pendingUpdates)} hint="Your updates" />
      </div>
      {!drives.length ? <Card><EmptyState icon={<LuBriefcase />} title="No drives yet" description="Propose one from the dashboard and the placement office will review it." /></Card> : (
        <div className="space-y-4">
          {drives.map((d) => {
            const undecided = d.stages.reduce((n, s) => n + s.undecided, 0);
            return (
              <Card key={d.id}>
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                  <div>
                    <CardTitle className="flex flex-wrap items-center gap-2">{d.title} <DriveStatusBadge status={d.status} /> {d.granted && <Badge tone="teal">You can send updates</Badge>}</CardTitle>
                    <CardDescription>{d.candidates} shared · {d.selected} selected · {d.rejected} not selected{d.driveDate ? ` · drive on ${formatDate(d.driveDate)}` : ''}</CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {d.granted && ['PUBLISHED', 'CLOSED'].includes(d.status) && <Button size="sm" asChild><Link to={`/app/recruiter/${rid}/drives/${d.id}/shortlist`}>Shortlist</Link></Button>}
                    {d.granted && ['PUBLISHED', 'CLOSED'].includes(d.status) && <Button size="sm" variant="outline" asChild><Link to={`/app/recruiter/${rid}/drives/${d.id}/interviews`}>Interviews</Link></Button>}
                    {d.granted && ['PUBLISHED', 'CLOSED', 'COMPLETED'].includes(d.status) && <Button size="sm" variant="outline" asChild><Link to={`/app/recruiter/${rid}/drives/${d.id}/offers`}>Offers</Link></Button>}
                    {d.status !== 'CANCELLED' && <Button variant="outline" size="sm" asChild><Link to={`/app/recruiter/${rid}/drives/${d.id}`}>Open drive</Link></Button>}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <ol className="flex flex-wrap gap-2">
                    {d.stages.map((s, i) => (
                      <li key={s.id} className="min-w-36 flex-1 rounded-lg border px-3 py-2">
                        <div className="text-xs text-muted-foreground">Round {i + 1}{s.resultsPublishedAt ? ' · published' : ''}</div>
                        <div className="truncate text-sm font-medium">{s.name}</div>
                        <div className="text-xs">{s.atStage} here{s.undecided ? ` · ${s.undecided} to mark` : ''}</div>
                      </li>
                    ))}
                  </ol>
                  {undecided > 0 && ['PUBLISHED', 'CLOSED'].includes(d.status) && <p className="text-sm text-muted-foreground">Next: record outcomes for {undecided} candidate{undecided === 1 ? '' : 's'}.</p>}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

export function CompanyUpdatesCard({ rid, driveId, running }: { rid: string; driveId: string; running: boolean }) {
  const qc = useQueryClient();
  const addon = useCompanyAddon(rid);
  const key = ['recruiter', rid, 'company-drive', driveId];
  const base = `/recruiter/${rid}/company-drive/drives/${driveId}`;
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CompanyDrive>(base), enabled: Boolean(addon.data?.enabled), retry: false });
  const post = useMutation({
    mutationFn: (v: UpdateInput) => api.post<{ status: string }>(`${base}/updates`, v),
    onSuccess: (r) => { toast.success(r.status === 'PENDING' ? 'Sent to the placement office for approval' : 'Update sent'); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const withdraw = useMutation({ mutationFn: (id: string) => api.post(`${base}/updates/${id}/withdraw`), onSuccess: () => { toast.success('Update withdrawn'); qc.invalidateQueries({ queryKey: key }); }, onError: (e) => toast.error(errorMessage(e)) });
  const d = q.data;
  if (!d) return null;
  return (
    <Card className="mt-5">
      <CardHeader>{d.delegation && running && <Button size="sm" className="mb-2 self-start" asChild><Link to={`/app/recruiter/${rid}/drives/${driveId}/shortlist`}>Shortlist candidates</Link></Button>}{d.delegation && running && <Button size="sm" variant="outline" className="mb-2 self-start" asChild><Link to={`/app/recruiter/${rid}/drives/${driveId}/interviews`}>Interviews</Link></Button>}{d.delegation && <Button size="sm" variant="outline" className="mb-2 self-start" asChild><Link to={`/app/recruiter/${rid}/drives/${driveId}/offers`}>Offers</Link></Button>}<CardTitle>Updates to students</CardTitle><CardDescription>{d.delegation ? (d.delegation.allowDirectUpdates ? 'Your updates reach shared candidates immediately.' : 'The placement office approves each update before students see it.') : 'Ask the placement office to give your company access to send updates for this drive.'}</CardDescription></CardHeader>
      <CardContent className="grid gap-6 pt-0 lg:grid-cols-2">
        <UpdateList updates={d.updates} actions={(u) => u.status === 'PENDING' && u.authorKind === 'RECRUITER' && <Button size="sm" variant="outline" onClick={() => withdraw.mutate(u.id)}>Withdraw</Button>} />
        {d.delegation && running && <UpdateComposer stages={d.stages} busy={post.isPending} submitLabel={d.delegation.allowDirectUpdates ? 'Send to candidates' : 'Submit for approval'} hint="Reaches candidates shared with you who are still in the drive." onSubmit={(v, reset) => post.mutate(v, { onSuccess: reset })} />}
      </CardContent>
    </Card>
  );
}
