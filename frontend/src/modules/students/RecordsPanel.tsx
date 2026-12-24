/** The college's side of a student record, and the student's own plan after college. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate, formatDateTime } from '@/lib/utils';
import { CAREER_PATH_LABEL, type CareerPath, type ProfileResponse } from '@/types/students';

export function RecordsPanel({ data, base, onChange }: { data: ProfileResponse; base: string; onChange: () => void }) {
  const { can } = useOrg();
  const [dialog, setDialog] = useState<null | 'plan' | 'pause' | 'resume' | 'unlock'>(null);
  const p = data.profile;
  const { self, canEdit } = data.access;
  const path: CareerPath = p?.careerPath ?? 'SEEKING';
  const paused = Boolean(p?.placementBlockedAt && (!p.placementBlockedUntil || new Date(p.placementBlockedUntil) > new Date()));
  const staff = !self;
  const done = (text: string) => () => { toast.success(text); setDialog(null); onChange(); };
  const onError = (e: unknown) => { toast.error(errorMessage(e)); };
  const lock = useMutation({ mutationFn: (locked: boolean) => api.put(`${base}/marks-lock`, { locked }), onSuccess: (_r, locked) => done(locked ? 'Marks locked' : 'The student can edit their marks again')(), onError });
  const resume = useMutation({ mutationFn: () => api.put(`${base}/placement-block`, { blocked: false }), onSuccess: done('They can apply again. They have been told.'), onError });
  if (data.membership.isAlumni) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Placement status</CardTitle></CardHeader>
      <CardContent className="space-y-4 pt-0 text-sm">
        <div>
          <div className="text-muted-foreground">After college</div>
          <div className="font-medium">{CAREER_PATH_LABEL[path]}{p?.careerPathDetail ? `: ${p.careerPathDetail}` : ''}</div>
          {self && path !== 'SEEKING' && <p className="text-xs text-muted-foreground">You won’t be able to apply to drives until you change this.</p>}
          {canEdit && <Button size="sm" variant="outline" className="mt-2" onClick={() => setDialog('plan')}>Change</Button>}
        </div>
        {(paused || (staff && can('placement.drive.manage'))) && (
          <div className="border-t pt-4">
            <div className="text-muted-foreground">Applying to drives</div>
            {paused ? <><Badge tone="danger">Paused{p!.placementBlockedUntil ? ` until ${formatDateTime(p!.placementBlockedUntil)}` : ''}</Badge><p className="mt-1">{p!.placementBlockReason}</p></> : <div className="font-medium">Allowed</div>}
            {staff && can('placement.drive.manage') && <Button size="sm" variant="outline" className="mt-2" onClick={() => setDialog(paused ? 'resume' : 'pause')}>{paused ? 'Let them apply again' : 'Pause applications'}</Button>}
          </div>
        )}
        <div className="border-t pt-4">
          <div className="text-muted-foreground">Marks</div>
          {p?.marksLockedAt ? <><div className="font-medium">From the college record</div><p className="text-xs text-muted-foreground">Confirmed {formatDate(p.marksLockedAt)}{p.officialActiveBacklogs != null ? ` · ${p.officialActiveBacklogs} active backlog${p.officialActiveBacklogs === 1 ? '' : 's'}` : ''}.{self ? ' If something is wrong, tell the placement office.' : ''}</p></> : <div className="font-medium">Entered by the student</div>}
          {staff && canEdit && p && <Button size="sm" variant="outline" className="mt-2" loading={lock.isPending} onClick={() => (p.marksLockedAt ? setDialog('unlock') : lock.mutate(true))}>{p.marksLockedAt ? 'Unlock' : 'Lock as correct'}</Button>}
        </div>
      </CardContent>
      {dialog === 'plan' && <PlanDialog path={path} detail={p?.careerPathDetail ?? ''} base={base} onClose={() => setDialog(null)} onDone={done('Saved')} />}
      {dialog === 'pause' && <PauseDialog name={data.membership.user.fullName} base={base} onClose={() => setDialog(null)} onDone={done('Paused. They have been told why.')} />}
      <ConfirmDialog open={dialog === 'resume'} onOpenChange={(o) => !o && setDialog(null)} title="Let them apply again?" description="They are told straight away." confirmLabel="Let them apply" loading={resume.isPending} onConfirm={() => resume.mutate()} />
      <ConfirmDialog open={dialog === 'unlock'} onOpenChange={(o) => !o && setDialog(null)} title="Unlock these marks?" description="The student can edit them again, and the backlog count goes back to their own list. The marks themselves stay." confirmLabel="Unlock" loading={lock.isPending} onConfirm={() => lock.mutate(false)} />
    </Card>
  );
}

function PlanDialog({ path, detail, base, onClose, onDone }: { path: CareerPath; detail: string; base: string; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(path);
  const [text, setText] = useState(detail);
  const save = useMutation({ mutationFn: () => api.put(`${base}/career-path`, { careerPath: value, detail: text.trim() || null }), onSuccess: onDone, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Plan after college</DialogTitle><DialogDescription>Students with another plan are left out of the placement rate and don’t get drive alerts. It can be changed back at any time.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-4">
        <Field label="Plan" htmlFor="cp-v"><Select id="cp-v" value={value} onChange={(e) => setValue(e.target.value as CareerPath)}>{Object.entries(CAREER_PATH_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        {value !== 'SEEKING' && <Field label="Details" htmlFor="cp-d" hint="For example the course, exam or business."><Input id="cp-d" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} /></Field>}
      </DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function PauseDialog({ name, base, onClose, onDone }: { name: string; base: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const save = useMutation({ mutationFn: () => api.put(`${base}/placement-block`, { blocked: true, reason: reason.trim(), until: until ? new Date(`${until}T23:59:00`).toISOString() : null }), onSuccess: onDone, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Pause applications for {name}</DialogTitle><DialogDescription>They can’t apply to new drives. Drives they are already in continue.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-4">
        <Field label="Reason" htmlFor="pa-r" required hint="The student reads this."><Textarea id="pa-r" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Missed two interviews without telling the office" /></Field>
        <Field label="Until" htmlFor="pa-u" hint="Blank means until you lift it."><Input id="pa-u" type="date" min={new Date().toLocaleDateString('en-CA')} value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
      </DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" loading={save.isPending} disabled={reason.trim().length < 5} onClick={() => save.mutate()}>Pause applications</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

const SECTIONS: [string, string][] = [['about', 'About'], ['skills', 'Skills'], ['projects', 'Projects'], ['experiences', 'Internships and experience'], ['certifications', 'Certifications'], ['achievements', 'Achievements']];

export function BuildResumeDialog({ base, onClose, onDone }: { base: string; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = useState(SECTIONS.map(([k]) => k));
  const [showPhone, setShowPhone] = useState(true);
  const [label, setLabel] = useState('');
  const make = useMutation({
    mutationFn: () => api.post<{ version: number; dropped: boolean }>(`${base}/resumes/build`, { sections: picked, showPhone, ...(label.trim() && { label: label.trim() }) }),
    onSuccess: (r) => { toast.success(`Résumé made and saved as version ${r.version}`); if (r.dropped) toast.warning('Some letters could not be printed (only English letters are supported). Read it before you use it.', { duration: 12_000 }); onDone(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent>
      <DialogHeader><DialogTitle>Make a résumé from the profile</DialogTitle><DialogDescription>A plain, single-column PDF that company screening software can read. Education is always included.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-4">
        <fieldset><legend className="mb-2 text-sm font-medium">Include</legend><div className="grid gap-2 sm:grid-cols-2">{SECTIONS.map(([k, l]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={picked.includes(k)} onChange={(e) => setPicked(e.target.checked ? SECTIONS.map(([s]) => s).filter((s) => s === k || picked.includes(s)) : picked.filter((s) => s !== k))} /> {l}</label>)}</div></fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={showPhone} onChange={(e) => setShowPhone(e.target.checked)} /> Print the phone number</label>
        <Field label="Name for this version" htmlFor="br-l" hint="Optional, e.g. Data roles"><Input id="br-l" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      </DialogBody>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={make.isPending} disabled={!picked.length} onClick={() => make.mutate()}>Make résumé</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}
