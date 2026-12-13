import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuDownload } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { api, errorMessage, files } from '@/lib/api';
import { formatDate, humanize } from '@/lib/utils';

export interface PrivacyRequest { id: string; type: string; details: string; status: string; response: string | null; dueAt: string; createdAt: string }

const TYPES = [['GRIEVANCE', 'Grievance'], ['ACCESS', 'Question about my data'], ['CORRECTION', 'Correct my data'], ['ERASURE', 'Erase my account and data'], ['CONSENT_WITHDRAWAL', 'Withdraw consent'], ['NOMINATION', 'Nominate someone to act for me']] as const;

export function PrivacyCard() {
  const qc = useQueryClient();
  const [type, setType] = useState<string>('GRIEVANCE');
  const [details, setDetails] = useState('');
  const q = useQuery({ queryKey: ['privacy', 'requests'], queryFn: () => api.get<{ items: PrivacyRequest[] }>('/privacy/requests') });
  const send = useMutation({
    mutationFn: () => api.post('/privacy/requests', { type, details }),
    onSuccess: () => { toast.success('Request recorded. You will be told when it is answered.'); setDetails(''); void qc.invalidateQueries({ queryKey: ['privacy'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your data and privacy</CardTitle>
        <CardDescription>Download what we hold about you, or ask us to act on it. See the <Link to="/privacy" target="_blank" className="text-primary hover:underline">privacy notice</Link>.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        <Button variant="outline" size="sm" onClick={() => files.download('/privacy/export', 'my-data.json').catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Download my data</Button>
        <Field label="Request type" htmlFor="privacyType"><Select id="privacyType" value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Details" htmlFor="privacyDetails" hint={type === 'NOMINATION' ? 'Give the person’s name and how to reach them.' : type === 'ERASURE' ? 'Erasure cannot be undone once carried out.' : undefined}>
          <Textarea id="privacyDetails" rows={3} maxLength={3000} value={details} onChange={(e) => setDetails(e.target.value)} />
        </Field>
        <Button size="sm" disabled={details.trim().length < 10} loading={send.isPending} onClick={() => send.mutate()}>Submit request</Button>
        {!!q.data?.items.length && (
          <ul className="divide-y rounded-md border text-sm">
            {q.data.items.map((r) => (
              <li key={r.id} className="space-y-1 p-3">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{humanize(r.type)}</span><Badge tone={r.status === 'RESOLVED' ? 'success' : r.status === 'REJECTED' ? 'danger' : 'warning'}>{humanize(r.status)}</Badge><span className="text-xs text-muted-foreground">sent {formatDate(r.createdAt)}, due {formatDate(r.dueAt)}</span></div>
                {r.response && <p>{r.response}</p>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
