/** Placement office: approve the company's interview slots and see who holds interviewer links. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDateTime } from '@/lib/utils';
import { PlanSlots } from './PlanSlots';
import { PLAN_STATUS, type InterviewPlan, type Interviewer } from './interviewTypes';

export function OfficeInterviews({ driveId, canManage }: { driveId: string; canManage: boolean }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const base = `/orgs/${orgId}/company-drive/drives/${driveId}`;
  const key = ['org', orgId, 'company-drive', driveId, 'interview-plans'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ plans: InterviewPlan[]; interviewers: Interviewer[] }>(`${base}/interview-plans`), retry: false });
  const [note, setNote] = useState('');
  const opts = (message: string) => ({ onSuccess: () => { toast.success(message); setNote(''); qc.invalidateQueries({ queryKey: key }); }, onError: (e: unknown) => toast.error(errorMessage(e)) });
  const decide = useMutation({ mutationFn: (v: { id: string; approve: boolean }) => api.post(`${base}/interview-plans/${v.id}/decision`, { approve: v.approve, note: note.trim() || undefined }), ...opts('Saved') });
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`${base}/interviewers/${id}`), ...opts('Link switched off') });
  if (!q.data || (!q.data.plans.length && !q.data.interviewers.length)) return null;
  return (
    <Card className="mt-5">
      <CardHeader><CardTitle>Company interviews</CardTitle><CardDescription>Approved slots appear under the Interviews tab and on each student’s drive page.</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0">
        {q.data.plans.map((p) => (
          <div key={p.id} className="border-b pb-3 last:border-0">
            <div className="mb-1 text-sm">{p.stageName} · {p.slots.length} slot{p.slots.length === 1 ? '' : 's'} <Badge tone={p.status === 'APPROVED' ? 'success' : p.status === 'PENDING' ? 'warning' : 'neutral'}>{p.status === 'PENDING' ? 'Needs your approval' : PLAN_STATUS[p.status]}</Badge></div>
            <PlanSlots plan={p} />
            {p.status === 'PENDING' && canManage && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" loading={decide.isPending && decide.variables?.id === p.id && decide.variables.approve} onClick={() => decide.mutate({ id: p.id, approve: true })}>Approve slots</Button>
                <Input aria-label="Reason for not approving" className="max-w-xs" placeholder="Reason for not approving" value={note} onChange={(e) => setNote(e.target.value)} />
                <Button size="sm" variant="outline" disabled={!note.trim()} onClick={() => decide.mutate({ id: p.id, approve: false })}>Reject</Button>
              </div>
            )}
          </div>
        ))}
        {q.data.interviewers.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-medium">Interviewer links</h3>
            <p className="mb-2 text-xs text-muted-foreground">Each shows that person only their own candidates, without contact details.</p>
            {q.data.interviewers.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm">
                <span>{i.name}{i.email && <span className="text-muted-foreground"> · {i.email}</span>} <span className="text-xs text-muted-foreground">{i.active ? `until ${formatDateTime(i.expiresAt)}` : 'switched off'}</span></span>
                {i.active && canManage && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>Switch off</Button>}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
