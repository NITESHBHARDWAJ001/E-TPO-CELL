import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/** Asks existing accounts (and everyone after a material change) to accept the current terms. Cannot be dismissed. */
export function ConsentGate() {
  const { user, reload, logout } = useAuth();
  const qc = useQueryClient();
  const [accept, setAccept] = useState(false);
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!user?.consentRequired) return null;

  const submit = async () => {
    setBusy(true);
    try { await api.post('/privacy/consent', { acceptTerms: true, isAdult: true }); await reload(); void qc.invalidateQueries(); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent hideClose>
        <DialogHeader><DialogTitle>Please review our terms</DialogTitle><DialogDescription>You need to accept the current terms and privacy notice to continue.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3 text-sm">
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>I have read and accept the <Link to="/terms" target="_blank" className="text-primary hover:underline">terms of use</Link> and <Link to="/privacy" target="_blank" className="text-primary hover:underline">privacy notice</Link>.</span></label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={adult} onChange={(e) => setAdult(e.target.checked)} /><span>I am 18 years of age or older.</span></label>
          <p className="text-muted-foreground">Under 18? Do not continue. Your institution needs a parent’s or guardian’s consent first.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => void logout()}>Sign out</Button>
          <Button disabled={!accept || !adult} loading={busy} onClick={submit}>Accept and continue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
