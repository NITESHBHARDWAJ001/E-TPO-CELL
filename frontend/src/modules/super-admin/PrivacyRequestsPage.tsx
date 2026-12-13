import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form-controls';
import { Badge, Card } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDate, humanize } from '@/lib/utils';
import type { PrivacyRequest } from '../account/PrivacyCard';

type Row = PrivacyRequest & { user: { fullName: string; email: string } };

export function PrivacyRequestsPage() {
  const q = useQuery({ queryKey: ['platform', 'privacy-requests'], queryFn: () => api.get<{ items: Row[] }>('/platform/privacy-requests') });
  return (
    <>
      <PageHeader title="Privacy requests" description="Data rights requests and grievances. Respond before the due date." />
      {q.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.error ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data?.items.length ? <Card><EmptyState title="No requests" /></Card> : (
        <div className="space-y-3">{q.data.items.map((r) => <Item key={r.id} r={r} />)}</div>
      )}
    </>
  );
}

function Item({ r }: { r: Row }) {
  const qc = useQueryClient();
  const [response, setResponse] = useState('');
  const [erasing, setErasing] = useState(false);
  const open = r.status === 'OPEN' || r.status === 'IN_PROGRESS';
  const done = () => { void qc.invalidateQueries({ queryKey: ['platform', 'privacy-requests'] }); };
  const update = useMutation({ mutationFn: (status: string) => api.patch(`/platform/privacy-requests/${r.id}`, { status, response }), onSuccess: () => { toast.success('Updated'); setResponse(''); done(); }, onError: (e) => toast.error(errorMessage(e)) });
  const erase = useMutation({ mutationFn: () => api.post(`/platform/privacy-requests/${r.id}/erase`, { confirm: 'ERASE' }), onSuccess: () => { toast.success('Account erased'); setErasing(false); done(); }, onError: (e) => toast.error(errorMessage(e)) });
  const overdue = open && new Date(r.dueAt) < new Date();

  return (
    <Card className="space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{humanize(r.type)}</span>
        <Badge tone={overdue ? 'danger' : open ? 'warning' : 'neutral'}>{overdue ? 'Overdue' : humanize(r.status)}</Badge>
        <span className="text-xs text-muted-foreground">{r.user.fullName} · {r.user.email} · due {formatDate(r.dueAt)}</span>
      </div>
      <p className="whitespace-pre-wrap text-sm">{r.details}</p>
      {r.response && <p className="text-sm text-muted-foreground">Response: {r.response}</p>}
      {open && (
        <>
          <Textarea aria-label="Response" rows={2} placeholder="Your response to the person" value={response} onChange={(e) => setResponse(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {(['IN_PROGRESS', 'RESOLVED', 'REJECTED'] as const).map((s) => <Button key={s} size="sm" variant="outline" disabled={response.trim().length < 5 || update.isPending} onClick={() => update.mutate(s)}>Mark {humanize(s).toLowerCase()}</Button>)}
            {r.type === 'ERASURE' && <Button size="sm" variant="destructive" onClick={() => setErasing(true)}>Erase account…</Button>}
          </div>
        </>
      )}
      <ConfirmDialog open={erasing} onOpenChange={setErasing} title="Erase this account?" description={`This permanently removes ${r.user.fullName}’s profile, résumés and personal details and disables the account. It cannot be undone.`} confirmLabel="Erase permanently" destructive loading={erase.isPending} onConfirm={() => erase.mutate()} />
    </Card>
  );
}
