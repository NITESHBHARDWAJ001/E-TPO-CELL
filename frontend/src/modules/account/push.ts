import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

export type PushState = 'unsupported' | 'server-off' | 'blocked' | 'off' | 'on';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/sw.js').catch(() => undefined);
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Best-effort: stop this browser receiving the signed-in user's alerts (used on sign-out). */
export async function detachPush() {
  if (!pushSupported()) return;
  try {
    const sub = await currentSubscription();
    if (!sub) return;
    await api.post('/notifications/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe();
  } catch { /* nothing to detach */ }
}

export function usePush() {
  const [state, setState] = useState<PushState>(pushSupported() ? 'off' : 'unsupported');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!pushSupported()) return setState('unsupported');
    const cfg = await api.get<{ enabled: boolean }>('/notifications/push/config').catch(() => ({ enabled: false }));
    if (!cfg.enabled) return setState('server-off');
    if (Notification.permission === 'denied') return setState('blocked');
    setState((await currentSubscription()) && Notification.permission === 'granted' ? 'on' : 'off');
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const enable = async () => {
    setBusy(true);
    try {
      const cfg = await api.get<{ publicKey: string | null }>('/notifications/push/config');
      if (!cfg.publicKey) throw new Error('Browser notifications are not enabled on this server');
      if ((await Notification.requestPermission()) !== 'granted') return await refresh();
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.publicKey) }));
      await api.post('/notifications/push/subscribe', sub.toJSON());
      await refresh();
    } finally { setBusy(false); }
  };

  const disable = async () => {
    setBusy(true);
    try { await detachPush(); await refresh(); } finally { setBusy(false); }
  };

  return { state, busy, enable, disable };
}
