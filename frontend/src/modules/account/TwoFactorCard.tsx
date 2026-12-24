/** Two-step sign-in with an authenticator app. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { LuDownload } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export function TwoFactorCard() {
  const { user, reload } = useAuth();
  const on = Boolean(user?.twoFactor?.on);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const clear = () => { setPassword(''); setCode(''); };
  const onError = (e: unknown) => toast.error(errorMessage(e));
  const begin = useMutation({ mutationFn: () => api.post<{ secret: string; uri: string }>('/auth/two-factor/setup', { password }), onSuccess: (r) => { setSetup(r); clear(); }, onError });
  const enable = useMutation({ mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/two-factor/enable', { code: code.trim() }), onSuccess: (r) => { setCodes(r.recoveryCodes); setSetup(null); clear(); void reload(); }, onError });
  const disable = useMutation({ mutationFn: () => api.post('/auth/two-factor/disable', { password, code: code.trim() }), onSuccess: () => { toast.success('Two-step sign-in is off'); setTurningOff(false); clear(); void reload(); }, onError });
  const saveCodes = () => { const url = URL.createObjectURL(new Blob([`Recovery codes for ${user?.email}. Each works once.\n\n${codes!.join('\n')}\n`], { type: 'text/plain' })); const a = document.createElement('a'); a.href = url; a.download = 'recovery-codes.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); };
  const passwordField = <Field label="Your password" htmlFor="tf-p"><Input id="tf-p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>;
  const codeField = (label: string) => <Field label={label} htmlFor="tf-c"><Input id="tf-c" inputMode={setup ? 'numeric' : 'text'} autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} /></Field>;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2">Two-step sign-in {on ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</CardTitle><CardDescription>After your password, sign-in also asks for a code from an app on your phone, so a stolen password is not enough. Recommended for placement staff.</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0">
        {codes ? (
          <>
            <p className="text-sm">It’s on. Save these recovery codes somewhere safe. Each works once if you lose your phone, and they are not shown again.</p>
            <ul className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-3 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
            <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={saveCodes}><LuDownload /> Download codes</Button><Button onClick={() => setCodes(null)}>I’ve saved them</Button></div>
          </>
        ) : setup ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); enable.mutate(); }}>
            <p className="text-sm">Scan this with Google Authenticator, Microsoft Authenticator or a similar app, then type the 6-digit code it shows.</p>
            <div className="w-fit rounded-lg bg-white p-3"><QRCodeSVG value={setup.uri} size={176} /></div>
            <p className="text-xs text-muted-foreground">Can’t scan? Enter this key: <span className="break-all font-mono">{setup.secret}</span></p>
            {codeField('6-digit code')}
            <div className="flex gap-2"><Button type="submit" loading={enable.isPending} disabled={code.trim().length < 6}>Turn on</Button><Button type="button" variant="outline" onClick={() => { setSetup(null); clear(); }}>Cancel</Button></div>
          </form>
        ) : on ? (
          <>
            <p className="text-sm">{user?.twoFactor?.recoveryCodesLeft ?? 0} recovery codes left.{(user?.twoFactor?.recoveryCodesLeft ?? 0) < 3 && ' Turn it off and on again to get new ones.'}</p>
            {turningOff ? <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); disable.mutate(); }}>{passwordField}{codeField('Code from the app, or a recovery code')}<div className="flex gap-2"><Button type="submit" variant="destructive" loading={disable.isPending} disabled={!password || code.trim().length < 6}>Turn off</Button><Button type="button" variant="outline" onClick={() => { setTurningOff(false); clear(); }}>Cancel</Button></div></form> : <Button variant="outline" onClick={() => setTurningOff(true)}>Turn off</Button>}
          </>
        ) : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); begin.mutate(); }}>{passwordField}<Button type="submit" loading={begin.isPending} disabled={!password}>Set up</Button></form>}
      </CardContent>
    </Card>
  );
}
