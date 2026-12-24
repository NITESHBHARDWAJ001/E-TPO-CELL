/** The day of the drive: who has arrived, who is next, who is in which room. Works on a phone at the desk or a laptop at the door. */
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuPhone, LuUndo2, LuUsers } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form-controls';
import { Badge, Card } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import type { DriveDetail } from '@/types/placements';
import { RequirePerm } from '../organization/shared';

type State = 'NOT_ARRIVED' | 'WAITING' | 'CALLED' | 'IN_ROOM' | 'DONE' | 'LEFT';
interface Person { applicationId: string; fullName: string; studentId: string | null; department: string | null; phone: string | null; state: State; room: string | null; arrivedAt: string | null; calledAt: string | null; startedAt: string | null; doneAt: string | null; slot: { at: string; place: string | null } | null }
interface Board { drive: { id: string; title: string; status: string }; stage: { id: string; name: string; venue: string | null }; counts: Record<State, number>; averageMinutes: number | null; people: Person[]; at: string }

const GROUPS: { state: State; title: string; empty: string }[] = [
  { state: 'WAITING', title: 'Waiting', empty: 'Nobody is waiting.' },
  { state: 'CALLED', title: 'Called', empty: 'Nobody has been called.' },
  { state: 'IN_ROOM', title: 'Inside', empty: 'No interview is running.' },
  { state: 'NOT_ARRIVED', title: 'Not here yet', empty: 'Everyone has arrived.' },
  { state: 'DONE', title: 'Finished', empty: 'Nobody has finished yet.' },
  { state: 'LEFT', title: 'Left', empty: '' },
];
const clock = (v: string) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function DriveDayPage() {
  return <RequirePerm perm={['placement.interview.manage', 'placement.drive.manage']}><Day /></RequirePerm>;
}

function Day() {
  const { driveId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const drive = useQuery({ queryKey: ['org', orgId, 'drive', driveId], queryFn: () => api.get<DriveDetail>(`/orgs/${orgId}/drives/${driveId}`) });
  const stages = drive.data?.stages ?? [];
  const stageId = params.get('round') ?? stages.find((s) => !s.resultsPublishedAt)?.id ?? stages[0]?.id ?? '';
  const key = ['org', orgId, 'drive-day', driveId, stageId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Board>(`/orgs/${orgId}/drives/${driveId}/stages/${stageId}/day`), enabled: Boolean(stageId), refetchInterval: 10_000 });
  const [room, setRoom] = useState('');
  const [find, setFind] = useState('');
  const move = useMutation({
    mutationFn: (v: { applicationId: string; action: string }) => api.post(`/orgs/${orgId}/drives/${driveId}/stages/${stageId}/day`, { ...v, ...(['CALL', 'START'].includes(v.action) && room.trim() && { room: room.trim() }) }),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  if (drive.isLoading) return <Card><TableSkeleton rows={6} /></Card>;
  if (drive.error || !drive.data) return <Card><ErrorState error={drive.error} onRetry={drive.refetch} /></Card>;
  const running = ['PUBLISHED', 'CLOSED'].includes(drive.data.status);
  const people = (q.data?.people ?? []).filter((p) => !find || `${p.fullName} ${p.studentId ?? ''}`.toLowerCase().includes(find.toLowerCase()));
  const act = (p: Person, action: string, label: string, variant: 'default' | 'outline' | 'ghost' = 'outline') => <Button size="sm" variant={variant} disabled={move.isPending || !running} onClick={() => move.mutate({ applicationId: p.applicationId, action })}>{label}</Button>;
  return (
    <>
      <PageHeader eyebrow={<Link to={path(`/drives/${driveId}`)} className="hover:underline">{drive.data.title}</Link>} title="Drive day" description={`${drive.data.company.name}. Students who scan the attendance QR join the line by themselves. Calling someone sends them a notification.`} />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <Select className="h-10 w-full sm:w-64" aria-label="Round" value={stageId} onChange={(e) => setParams({ round: e.target.value }, { replace: true })}>{stages.map((s, i) => <option key={s.id} value={s.id}>Round {i + 1}: {s.name}</option>)}</Select>
        <Input className="h-10 w-full sm:w-56" aria-label="Room or desk" placeholder="Room to call them to" maxLength={60} value={room} onChange={(e) => setRoom(e.target.value)} />
        <SearchInput value={find} onChange={setFind} placeholder="Find by name or roll number" className="w-full sm:w-64" />
        {q.data?.averageMinutes != null && <span className="text-sm text-muted-foreground">About {q.data.averageMinutes} min each{q.data.counts.WAITING ? `, ${q.data.counts.WAITING} waiting` : ''}</span>}
      </Card>
      {!running && <p className="mb-4 rounded-lg border bg-muted/40 px-4 py-2 text-sm">This drive isn’t running, so the board is read-only.</p>}
      {q.isLoading ? <Card><TableSkeleton rows={6} /></Card> : q.error || !q.data ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data.people.length ? <Card><EmptyState icon={<LuUsers />} title="Nobody is at this round" description="Students appear here once they reach it." /></Card> : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
          {GROUPS.filter((g) => g.state !== 'LEFT' || q.data.counts.LEFT).map((g) => {
            const list = people.filter((p) => p.state === g.state);
            return (
              <Card key={g.state} className="flex max-h-[34rem] flex-col">
                <h2 className="flex items-center justify-between border-b px-4 py-3 text-sm font-semibold">{g.title}<span className="tabular text-muted-foreground">{q.data.counts[g.state]}</span></h2>
                {!list.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{find ? 'No match here.' : g.empty}</p> : (
                  <ul className="divide-y overflow-y-auto">
                    {list.map((p) => (
                      <li key={p.applicationId} className="px-4 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0"><div className="truncate text-sm font-medium">{p.fullName}</div><div className="text-xs text-muted-foreground">{[p.studentId, p.department, p.slot ? `slot ${clock(p.slot.at)}${p.slot.place ? `, ${p.slot.place}` : ''}` : p.arrivedAt && p.state === 'WAITING' ? `came ${clock(p.arrivedAt)}` : null].filter(Boolean).join(' · ')}</div></div>
                          {p.room && <Badge tone="primary">{p.room}</Badge>}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {p.state === 'NOT_ARRIVED' && <>{act(p, 'ARRIVE', 'Mark arrived')}{p.phone && <Button size="sm" variant="ghost" asChild><a href={`tel:${p.phone}`}><LuPhone /> Call phone</a></Button>}</>}
                          {p.state === 'WAITING' && <>{act(p, 'CALL', 'Call', 'default')}{act(p, 'START', 'Send in')}{act(p, 'LEFT', 'Left', 'ghost')}</>}
                          {p.state === 'CALLED' && <>{act(p, 'START', 'Gone in', 'default')}{act(p, 'CALL', 'Call again')}{act(p, 'LEFT', 'Left', 'ghost')}</>}
                          {p.state === 'IN_ROOM' && act(p, 'DONE', 'Finished', 'default')}
                          {['CALLED', 'IN_ROOM', 'DONE', 'LEFT'].includes(p.state) && <Button size="icon-sm" variant="ghost" aria-label={`Put ${p.fullName} back in the line`} title="Back to the line" disabled={move.isPending || !running} onClick={() => move.mutate({ applicationId: p.applicationId, action: 'BACK' })}><LuUndo2 /></Button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
