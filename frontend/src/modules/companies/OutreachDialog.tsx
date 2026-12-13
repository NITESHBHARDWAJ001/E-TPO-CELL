import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuMail, LuSend, LuSparkles } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDateTime } from '@/lib/utils';
import { useAiStatus } from '../ai/AiDrafts';

interface GmailStatus { configured: boolean; connected: boolean; email: string | null; limits: { perUser: number; perOrganisation: number; minGapSeconds: number } }

export function useGmail() {
  const { orgId, canAny } = useOrg();
  const enabled = canAny('company.outreach.create', 'company.outreach.approve');
  return useQuery({ queryKey: ['org', orgId, 'gmail'], queryFn: () => api.get<GmailStatus>(`/orgs/${orgId}/integrations/google`), enabled });
}

/** Shows whether the signed-in person's Gmail is connected, and lets them connect or disconnect it. */
export function GmailStatusBar() {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useGmail();
  const [confirm, setConfirm] = useState(false);
  const connect = useMutation({
    mutationFn: () => api.post<{ url: string }>(`/orgs/${orgId}/integrations/google/start`),
    onSuccess: (r) => { window.location.assign(r.url); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const off = useMutation({
    mutationFn: () => api.delete(`/orgs/${orgId}/integrations/google`),
    onSuccess: () => { setConfirm(false); toast.success('Gmail disconnected'); qc.invalidateQueries({ queryKey: ['org', orgId, 'gmail'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!q.data) return null;
  const s = q.data;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
      <div className="flex items-center gap-2"><LuMail className="size-4 text-muted-foreground" />
        {!s.configured ? <span className="text-muted-foreground">Gmail is not set up on this platform yet. An administrator needs to add the Google credentials.</span>
          : s.connected ? <span>Sending from <b>{s.email}</b> <Badge tone="success">Connected</Badge></span>
          : <span>Connect your own Gmail to email contacts. The app can only send, never read your inbox.</span>}
      </div>
      {s.configured && (s.connected
        ? <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>Disconnect</Button>
        : <Button size="sm" loading={connect.isPending} onClick={() => connect.mutate()}>Connect Gmail</Button>)}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Disconnect Gmail?" description="Your Google access is revoked and the stored tokens are deleted. You can reconnect any time." confirmLabel="Disconnect" loading={off.isPending} onConfirm={() => off.mutate()} />
    </div>
  );
}

export function ComposeEmailDialog({ companyId, contact, companyName, onClose }: { companyId: string; contact: { id: string; name: string; email: string }; companyName: string; onClose: () => void }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const gmail = useGmail();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(`Hello ${contact.name.split(' ')[0]},\n\n`);
  const [asking, setAsking] = useState(false);
  const aiStatus = useAiStatus();
  const [purpose, setPurpose] = useState('CAMPUS_DRIVE');
  const [tone, setTone] = useState('FORMAL');
  const [notes, setNotes] = useState('');
  const [aiWarnings, setAiWarnings] = useState<string[] | null>(null);
  const draft = useMutation({
    mutationFn: () => api.post<{ subject: string; body: string; warnings: string[] }>(`/orgs/${orgId}/ai/outreach/draft`, { companyId, contactId: contact.id, purpose, tone, notes: notes.trim() || undefined }),
    onSuccess: (r) => { setSubject(r.subject); setBody(r.body); setAiWarnings(r.warnings); aiStatus.refetch(); toast.success('AI draft added. Read and edit it before sending.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const send = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/companies/${companyId}/outreach/send`, { contactId: contact.id, subject: subject.trim(), body: body.trim() }),
    onSuccess: () => { toast.success(`Email sent to ${contact.name}`); qc.invalidateQueries({ queryKey: ['org', orgId, 'outreach', companyId] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'company-activity', companyId] }); onClose(); },
    onError: (e) => { setAsking(false); toast.error(errorMessage(e)); },
  });
  const ready = !!gmail.data?.connected;
  const valid = subject.trim().length >= 3 && body.trim().length >= 10;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Email {contact.name}</DialogTitle><DialogDescription>To {contact.email} at {companyName}. Sent from your own Gmail, one recipient only. A short opt-out line is added at the end.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          {!ready && <p className="rounded-md border border-warning/40 bg-warning/5 p-2 text-sm">Connect your Gmail first (button above the contacts list).</p>}
          {aiStatus.data?.configured && (
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Purpose"><Select value={purpose} onChange={(e) => setPurpose(e.target.value)}><option value="CAMPUS_DRIVE">Invite for a campus drive</option><option value="INTERNSHIPS">Ask about internships</option><option value="FOLLOW_UP">Follow up</option></Select></Field>
                <Field label="Tone"><Select value={tone} onChange={(e) => setTone(e.target.value)}><option value="FORMAL">Formal</option><option value="FRIENDLY">Friendly</option></Select></Field>
                <Button type="button" variant="outline" loading={draft.isPending} disabled={aiStatus.data.remainingToday < 1} onClick={() => draft.mutate()}><LuSparkles /> Draft with AI</Button>
              </div>
              <Field label="Guidance for the AI (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="e.g. mention we are planning drives in the autumn" /></Field>
              {aiWarnings && aiWarnings.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-[12.5px] text-warning-foreground">{aiWarnings.map((w) => <li key={w}>{w}</li>)}</ul>}
              <p className="text-[12px] text-muted-foreground">The AI only sees the contact's first name and job title, the company profile and an anonymous summary of what students want. It never sees emails or phone numbers. You decide what is sent.</p>
            </div>
          )}
          <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} /></Field>
          <Field label="Message"><Textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} /></Field>
          {gmail.data && <p className="text-[12px] text-muted-foreground">Limits: {gmail.data.limits.perUser} emails a day per person, {gmail.data.limits.perOrganisation} per organisation.</p>}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ready || !valid} onClick={() => setAsking(true)}><LuSend /> Review and send</Button></DialogFooter>
        <ConfirmDialog open={asking} onOpenChange={setAsking} title="Send this email?" description={`It will be sent to ${contact.email} from ${gmail.data?.email ?? 'your Gmail'}. Sent emails cannot be recalled.`} confirmLabel="Send email" loading={send.isPending} onConfirm={() => send.mutate()} />
      </DialogContent>
    </Dialog>
  );
}

interface Sent { id: string; to: string; from: string; subject: string; status: string; error: string | null; createdAt: string; sentAt: string | null }

export function OutreachHistory({ companyId }: { companyId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ['org', orgId, 'outreach', companyId], queryFn: () => api.get<{ items: Sent[] }>(`/orgs/${orgId}/companies/${companyId}/outreach`) });
  if (!q.data?.items.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Emails sent</CardTitle><CardDescription>Outreach sent from this platform.</CardDescription></CardHeader>
      <CardContent className="pt-0"><ul className="divide-y text-sm">{q.data.items.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><div><div className="font-medium">{m.subject}</div><div className="text-xs text-muted-foreground">To {m.to}{m.from ? ` from ${m.from}` : ''} · {formatDateTime(m.sentAt ?? m.createdAt)}</div></div><Badge tone={m.status === 'SENT' ? 'success' : m.status === 'FAILED' ? 'danger' : 'neutral'}>{m.status === 'SENT' ? 'Sent' : m.status === 'FAILED' ? 'Failed' : 'Sending'}</Badge></li>
      ))}</ul></CardContent>
    </Card>
  );
}
