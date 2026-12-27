/** Tells the server about crashes in the browser, and gives the person a way forward instead of a blank page. */
import { useEffect } from 'react';
import { isRouteErrorResponse, useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';

const sent = new Set<string>();
/** Tokens and record ids in the address never leave the browser. */
export const cleanRoute = (path: string) => path.split('/').map((p) => (/^[A-Za-z0-9_-]{16,}$/.test(p) ? ':id' : p)).join('/');

export function reportError(err: unknown) {
  const e = err instanceof Error ? err : new Error(String(err));
  // A refused request is an answer, not a crash. A failed script download is a connection problem or a new release.
  if (e instanceof ApiError || isChunkError(e) || sent.has(e.message) || sent.size >= 5) return;
  sent.add(e.message);
  void fetch('/api/public/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ message: (e.message || 'Unknown error').slice(0, 1000), stack: e.stack?.slice(0, 6000), route: cleanRoute(location.pathname).slice(0, 300) }) }).catch(() => undefined);
}
export const isChunkError = (e: unknown) => e instanceof Error && /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(e.message);

export function watchErrors() {
  window.addEventListener('error', (e) => e.error && reportError(e.error));
  window.addEventListener('unhandledrejection', (e) => e.reason instanceof Error && reportError(e.reason));
}

export function CrashPage() {
  const err = useRouteError();
  const moved = isChunkError(err);
  useEffect(() => { if (!isRouteErrorResponse(err)) reportError(err); }, [err]);
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 px-6 text-center" role="alert">
      <h1 className="text-xl font-semibold">{moved ? 'This page needs a reload' : 'Something broke on this page'}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{moved ? 'Either the site was just updated or your connection dropped.' : 'The problem has been reported. Reloading usually helps; anything you had already saved is safe.'}</p>
      <div className="flex gap-2"><Button onClick={() => location.reload()}>Reload</Button><Button variant="outline" onClick={() => location.assign('/app?all=1')}>Go to my dashboard</Button></div>
    </div>
  );
}
