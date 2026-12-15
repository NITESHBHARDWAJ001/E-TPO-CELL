/** Placement office side of the company drive add-on: the switch and the per-drive panel. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Textarea } from '@/components/ui/form-controls';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { OfficeInterviews } from './OfficeInterviews';
import { OfficeOffers } from './OfficeOffers';
import { OfficeTests } from './OfficeTests';
import { UpdateComposer, UpdateList, type DriveUpdate, type UpdateInput } from './common';

interface StaffView {
  delegation: { allowDirectUpdates: boolean; grantedAt: string } | null;
  updates: DriveUpdate[];
  stages: { id: string; name: string }[];
  canManage: boolean;
}

export function AddonSettingCard() {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const key = ['org', orgId, 'company-drive', 'settings'];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<{ enabled: boolean }>(`/orgs/${orgId}/company-drive/settings`), retry: false });
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.put(`/orgs/${orgId}/company-drive/settings`, { enabled }),
    onSuccess: (_d, enabled) => { toast.success(enabled ? 'Company drive add-on is on' : 'Company drive add-on is off'); qc.invalidateQueries({ queryKey: ['org', orgId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!q.data) return null;
  return (
    <Card className="mt-6">
      <CardHeader><CardTitle>Company drive add-on</CardTitle><CardDescription>Lets companies you choose send updates for their drives, and shows students their progress through each drive. Switching it off hides it; nothing is deleted.</CardDescription></CardHeader>
      <CardContent className="pt-0">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Checkbox checked={q.data.enabled} disabled={!can('organization.settings.manage') || save.isPending} onCheckedChange={(c) => save.mutate(c === true)} />
          Turn on for this college
        </label>
      </CardContent>
    </Card>
  );
}

/** Returns nothing when the add-on is off, so the drive page looks as it did before. */
export function useStaffDriveAddon(driveId: string) {
  const { orgId } = useOrg();
  return useQuery({ queryKey: ['org', orgId, 'company-drive', driveId], queryFn: () => api.get<StaffView>(`/orgs/${orgId}/company-drive/drives/${driveId}`), retry: false });
}

export function DriveAddonPanel({ driveId, companyName }: { driveId: string; companyName: string }) {
  const { orgId } = useOrg();
  const qc = useQueryClient();
  const q = useStaffDriveAddon(driveId);
  const [rejecting, setRejecting] = useState<DriveUpdate | null>(null);
  const [reason, setReason] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'company-drive', driveId] });
  const opts = (message: string) => ({ onSuccess: () => { toast.success(message); refresh(); }, onError: (e: unknown) => toast.error(errorMessage(e)) });
  const base = `/orgs/${orgId}/company-drive`;
  const grant = useMutation({ mutationFn: (v: { granted: boolean; allowDirectUpdates: boolean }) => api.put(`${base}/drives/${driveId}/delegation`, v), ...opts('Company access saved') });
  const post = useMutation({ mutationFn: (v: UpdateInput) => api.post(`${base}/drives/${driveId}/updates`, v), ...opts('Update sent') });
  const approve = useMutation({ mutationFn: (id: string) => api.post(`${base}/updates/${id}/approve`), ...opts('Update approved and sent') });
  const reject = useMutation({
    mutationFn: () => api.post(`${base}/updates/${rejecting!.id}/reject`, { reason }),
    onSuccess: () => { toast.success('Update declined'); setRejecting(null); setReason(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = q.data;
  if (!d) return null;
  return (
    <>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <CardHeader><CardTitle>Updates</CardTitle><CardDescription>Messages to applicants about this drive. Results are still published from “Applicants & rounds”.</CardDescription></CardHeader>
        <CardContent className="pt-0">
          <UpdateList updates={d.updates} actions={(u) => u.status === 'PENDING' && d.canManage && (
            <div className="flex gap-2 pt-1">
              <Button size="sm" loading={approve.isPending && approve.variables === u.id} onClick={() => approve.mutate(u.id)}>Approve and send</Button>
              <Button size="sm" variant="outline" onClick={() => setRejecting(u)}>Decline</Button>
            </div>
          )} />
        </CardContent>
      </Card>
      {d.canManage && (
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Company access</CardTitle><CardDescription>What {companyName}’s recruiters can do on this drive.</CardDescription></CardHeader>
            <CardContent className="space-y-3 pt-0">
              <label className="flex items-start gap-3 text-sm">
                <Checkbox className="mt-0.5" checked={Boolean(d.delegation)} disabled={grant.isPending} onCheckedChange={(c) => grant.mutate({ granted: c === true, allowDirectUpdates: false })} />
                <span><span className="block font-medium">Can run this drive</span><span className="block text-xs text-muted-foreground">Shortlist released candidates and write updates. You still publish results, and each update waits for your approval.</span></span>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <Checkbox className="mt-0.5" checked={Boolean(d.delegation?.allowDirectUpdates)} disabled={!d.delegation || grant.isPending} onCheckedChange={(c) => grant.mutate({ granted: true, allowDirectUpdates: c === true })} />
                <span><span className="block font-medium">Send without approval</span><span className="block text-xs text-muted-foreground">Their updates go straight to students.</span></span>
              </label>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Send an update</CardTitle></CardHeader>
            <CardContent className="pt-0"><UpdateComposer stages={d.stages} busy={post.isPending} submitLabel="Send to students" hint="Sent as a notification to every applicant still in the drive." onSubmit={(v, reset) => post.mutate(v, { onSuccess: reset })} /></CardContent>
          </Card>
        </div>
      )}
      <ConfirmDialog open={Boolean(rejecting)} onOpenChange={(o) => !o && setRejecting(null)} title="Decline this update?" description="The company sees your reason." confirmLabel="Decline" destructive loading={reject.isPending} onConfirm={() => (reason.trim().length >= 3 ? reject.mutate() : toast.error('Give a short reason'))}>
        <Field label="Reason" htmlFor="reject-reason"><Textarea id="reject-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog>
    </div>
    <OfficeTests driveId={driveId} canManage={d.canManage} />
    <OfficeInterviews driveId={driveId} canManage={d.canManage} />
    <OfficeOffers driveId={driveId} />
    </>
  );
}
