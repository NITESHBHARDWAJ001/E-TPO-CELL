/** A student's progress through one drive, plus the updates sent to them. Hidden when the add-on is off. */
import { useQuery } from '@tanstack/react-query';
import { LuCheck, LuX } from 'react-icons/lu';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { cn, formatDate, formatDateTime } from '@/lib/utils';
import { KIND_LABEL, type UpdateKind } from './common';

interface Journey {
  status: string;
  steps: { key: string; label: string; state: 'DONE' | 'CURRENT' | 'UPCOMING' | 'FAILED' | 'SKIPPED'; at: string | null }[];
  updates: { id: string; kind: UpdateKind; title: string; body: string; authorKind: string; publishedAt: string }[];
}
const STATE_LABEL = { DONE: 'done', CURRENT: 'you are here', UPCOMING: 'not yet', FAILED: 'not cleared', SKIPPED: 'not applicable' } as const;

export function JourneyCard({ driveId }: { driveId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'opportunity', driveId, 'journey'], queryFn: () => api.get<Journey>(`/orgs/${orgId}/company-drive/journey/${driveId}`), retry: false });
  const j = q.data;
  if (!j) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Your progress</CardTitle></CardHeader>
      <CardContent className="space-y-4 pt-0">
        <ol className="flex flex-wrap gap-2">
          {j.steps.map((s) => (
            <li key={s.key} className={cn('min-w-28 flex-1 rounded-lg border px-3 py-2', s.state === 'DONE' && 'border-success/40 bg-success/5', s.state === 'CURRENT' && 'border-primary bg-primary/5', s.state === 'FAILED' && 'border-destructive/40 bg-destructive/5', s.state === 'SKIPPED' && 'opacity-50')}>
              <div className="flex items-center gap-1 text-sm font-medium">
                {s.state === 'DONE' && <LuCheck className="size-3.5 text-success" />}
                {s.state === 'FAILED' && <LuX className="size-3.5 text-destructive" />}
                {s.label}
              </div>
              <div className="text-xs text-muted-foreground">{STATE_LABEL[s.state]}{s.at ? ` · ${formatDate(s.at)}` : ''}</div>
            </li>
          ))}
        </ol>
        {j.updates.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Updates</h3>
            <ul className="divide-y">
              {j.updates.map((u) => (
                <li key={u.id} className="py-2">
                  <div className="text-sm font-medium">{u.title}</div>
                  <p className="whitespace-pre-line text-sm">{u.body}</p>
                  <p className="text-xs text-muted-foreground">{KIND_LABEL[u.kind]} · from the {u.authorKind === 'STAFF' ? 'placement office' : 'company'} · {formatDateTime(u.publishedAt)}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
