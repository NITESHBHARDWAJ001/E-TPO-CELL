import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuMegaphone, LuSend } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { cn, formatDateTime } from '@/lib/utils';
import { useBatches, useDepartments } from '../organization/shared';

interface Item { id: string; title: string; body: string; audience: string; recipients: number; createdAt: string; author: string | null }

export function AnnouncementsPage() {
  const { orgId, can } = useOrg();
  const [params] = useSearchParams();
  const open = params.get('open');
  const [composing, setComposing] = useState(false);
  const [tab, setTab] = useState<'received' | 'sent'>('received');
  const staff = can('announcement.create');
  const received = useQuery({ queryKey: ['org', orgId, 'announcements', 'received'], queryFn: () => api.get<{ items: Item[] }>(`/orgs/${orgId}/announcements`) });
  const sent = useQuery({ queryKey: ['org', orgId, 'announcements', 'sent'], queryFn: () => api.get<{ items: Item[]; dailyLimit: number }>(`/orgs/${orgId}/announcements/sent`), enabled: staff });
  const q = tab === 'sent' ? sent : received;

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Messages from your institution's placement and training team."
        actions={<Can perm="announcement.create"><Button onClick={() => setComposing(true)}><LuSend /> New announcement</Button></Can>}
      />
      {staff && (
        <div className="mb-3 flex gap-2">
          <Button size="sm" variant={tab === 'received' ? 'default' : 'outline'} onClick={() => setTab('received')}>Received</Button>
          <Button size="sm" variant={tab === 'sent' ? 'default' : 'outline'} onClick={() => setTab('sent')}>Sent by me</Button>
        </div>
      )}
      <Card>
        {q.isLoading ? <TableSkeleton rows={4} cols={1} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? (
          <EmptyState icon={<LuMegaphone />} title={tab === 'sent' ? 'You have not sent any announcements' : 'No announcements yet'} description={tab === 'sent' ? undefined : 'Announcements from your institution will show up here.'} />
        ) : (
          <CardContent className="divide-y p-0">
            {q.data.items.map((a) => (
              <article key={a.id} className={cn('space-y-1 p-4', a.id === open && 'bg-primary/5')}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-medium">{a.title}</h3>
                  {tab === 'sent' ? <Badge tone="neutral">{a.recipients} students</Badge> : null}
                </div>
                <p className="whitespace-pre-wrap text-sm">{a.body}</p>
                <p className="text-xs text-muted-foreground">{a.author ? `${a.author} · ` : ''}{a.audience} · {formatDateTime(a.createdAt)}</p>
              </article>
            ))}
          </CardContent>
        )}
      </Card>
      {composing && <Compose onClose={() => setComposing(false)} />}
    </>
  );
}

function Compose({ onClose }: { onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const departments = useDepartments();
  const batches = useBatches();
  const [targetType, setTargetType] = useState<'ALL' | 'DEPARTMENT' | 'BATCH'>('ALL');
  const [refId, setRefId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const refIds = targetType === 'ALL' || !refId ? [] : [refId];
  const ready = title.trim().length >= 3 && body.trim().length >= 3 && (targetType === 'ALL' || refId);

  const preview = useQuery({
    queryKey: ['org', orgId, 'announcements', 'preview', targetType, refId],
    queryFn: () => api.post<{ count: number; label: string }>(`/orgs/${orgId}/announcements/preview`, { targetType, refIds }),
    enabled: targetType === 'ALL' || Boolean(refId),
    retry: false,
  });
  const send = useMutation({
    mutationFn: () => api.post<{ recipients: number }>(`/orgs/${orgId}/announcements`, { targetType, refIds, title, body, expectedCount: preview.data!.count }),
    onSuccess: (r) => { toast.success(`Sent to ${r.recipients} student${r.recipients === 1 ? "" : "s"}`); void qc.invalidateQueries({ queryKey: ['org', orgId, 'announcements'] }); onClose(); },
    onError: (e) => { toast.error(errorMessage(e)); void preview.refetch(); },
  });
  const count = preview.data?.count ?? 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>New announcement</DialogTitle><DialogDescription>Students get it in their notifications, and as a browser alert if they turned that on. You can only reach students inside your own scope.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <Field label="Send to">
              <Select value={targetType} onChange={(e) => { setTargetType(e.target.value as typeof targetType); setRefId(''); }}>
                <option value="ALL">All students in my scope</option><option value="DEPARTMENT">A department</option><option value="BATCH">A batch</option>
              </Select>
            </Field>
            {targetType !== 'ALL' && (
              <Field label={targetType === 'DEPARTMENT' ? 'Department' : 'Batch'}>
                <Select value={refId} onChange={(e) => setRefId(e.target.value)}>
                  <option value="">Choose…</option>
                  {(targetType === 'DEPARTMENT' ? departments.data : batches.data)?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </Field>
            )}
          </div>
          <Field label="Title"><Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Message"><Textarea rows={6} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <p className={cn('text-sm', !preview.isLoading && count === 0 ? 'text-destructive' : 'text-muted-foreground')}>
            {preview.isLoading ? 'Counting recipients…' : preview.error ? errorMessage(preview.error) : count ? `This will reach ${count} student${count === 1 ? '' : 's'}.` : 'No students match this audience.'}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || !count} loading={send.isPending} onClick={() => send.mutate()}><LuSend /> Send to {count || '…'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
