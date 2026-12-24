/** Crashes from the server, the background worker and people's browsers, grouped so one bug is one row. */
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCircleCheck } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form-controls';
import { Badge, Card } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, Pagination, SearchInput, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime, timeAgo } from '@/lib/utils';
import type { Paged } from '@/types/api';

interface Row { id: string; source: 'API' | 'WEB' | 'WORKER'; message: string; stack: string | null; route: string | null; count: number; firstAt: string; lastAt: string; resolvedAt: string | null }
const SOURCE = { API: 'Server', WEB: 'Browser', WORKER: 'Background worker' };

export function ErrorsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('open');
  const [find, setFind] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'errors', status, find, page], queryFn: () => api.get<Paged<Row>>('/platform/errors', { status, q: find, page }), placeholderData: keepPreviousData });
  const resolve = useMutation({ mutationFn: (id: string) => api.post(`/platform/errors/${id}/resolve`), onSuccess: () => { toast.success('Marked as fixed'); qc.invalidateQueries({ queryKey: ['platform', 'errors'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <>
      <PageHeader title="Errors" description="Crashes from the server, the background worker and people’s browsers. Emails, IDs and links are removed before anything is saved." />
      <Card>
        <div className="flex flex-wrap gap-2 border-b p-3"><Select className="h-9 w-full sm:w-40" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="open">Open</option><option value="resolved">Fixed</option></Select><SearchInput value={find} onChange={(v) => { setFind(v); setPage(1); }} placeholder="Search message or route" className="w-full sm:w-72" /></div>
        {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? <EmptyState icon={<LuCircleCheck />} title={find ? 'Nothing matches' : status === 'open' ? 'No open errors' : 'Nothing marked as fixed yet'} /> : (
          <>
            <ul className="divide-y">{q.data.items.map((e) => (
              <li key={e.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Badge>{SOURCE[e.source] ?? e.source}</Badge><span className="tabular text-muted-foreground">{e.count} time{e.count === 1 ? '' : 's'}, last {timeAgo(e.lastAt)}</span></div>
                  <div className="mt-1 break-words font-medium">{e.message}</div>
                  <div className="break-all text-xs text-muted-foreground">{[e.route, `first seen ${formatDateTime(e.firstAt)}`].filter(Boolean).join(' · ')}</div>
                  {e.stack && <details className="mt-1 text-xs"><summary className="cursor-pointer text-primary">Details for a developer</summary><pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-muted/40 p-3">{e.stack}</pre></details>}
                </div>
                {!e.resolvedAt && <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate(e.id)}>Mark as fixed</Button>}
              </li>
            ))}</ul>
            <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
