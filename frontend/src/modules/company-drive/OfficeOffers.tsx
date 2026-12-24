/** Placement office: check the company's offers before they are recorded and shown to students. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { api, errorMessage, files } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate } from '@/lib/utils';
import { bondLine } from '@/modules/placements/Bond';
import { formatCtc } from '@/modules/placements/common';
import { PROPOSAL_STATUS, type OfficeOffer } from './offerTypes';

export function OfficeOffers({ driveId }: { driveId: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const base = `/orgs/${orgId}/company-drive/drives/${driveId}/offers`;
  const key = ['org', orgId, 'company-drive', driveId, 'offers'];
  // Staff without the offer permission get a refusal here, and the card stays hidden.
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ items: OfficeOffer[] }>(base), retry: false });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post(`${base}/${v.id}/decision`, { approve: v.approve, note: notes[v.id]?.trim() || undefined }),
    onSuccess: (_d, v) => toast.success(v.approve ? 'Offer recorded and sent to the student' : 'Sent back to the company'),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  if (!q.data?.items.length) return null;
  return (
    <Card className="mt-5">
      <CardHeader><CardTitle>Company offers</CardTitle><CardDescription>Recording one creates a normal offer: the student is told and can accept or decline it.</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0">
        {q.data.items.map((o) => (
          <div key={o.id} className="border-b pb-3 text-sm last:border-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{o.name}</span>
              <Badge tone={o.status === 'APPROVED' ? 'success' : o.status === 'PENDING' ? 'warning' : 'neutral'}>{o.status === 'PENDING' ? 'Needs your approval' : PROPOSAL_STATUS[o.status]}</Badge>
            </div>
            <div className="text-muted-foreground">{o.title} · {formatCtc(o.ctcLpa, null, o.stipendMonthly)}{o.location ? ` · ${o.location}` : ''}{o.joiningDate ? ` · joining ${formatDate(o.joiningDate)}` : ''}{` · ${bondLine(o) ?? 'bond not stated'}`}</div>
            {o.status === 'PENDING' && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {o.hasLetter
                  ? <Button size="sm" variant="outline" onClick={() => files.download(`${base}/${o.id}/letter`, 'offer-letter.pdf').catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Read the letter</Button>
                  : <span className="text-muted-foreground">No letter attached.</span>}
                <Button size="sm" loading={decide.isPending && decide.variables?.id === o.id && decide.variables.approve} onClick={() => decide.mutate({ id: o.id, approve: true })}>Record offer</Button>
                <Input aria-label={`Reason for not recording the offer for ${o.name}`} className="max-w-xs" placeholder="Reason for not recording" value={notes[o.id] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [o.id]: e.target.value }))} />
                <Button size="sm" variant="outline" disabled={!notes[o.id]?.trim()} onClick={() => decide.mutate({ id: o.id, approve: false })}>Send back</Button>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
