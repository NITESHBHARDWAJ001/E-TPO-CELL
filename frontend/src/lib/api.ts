/**
 * Typed fetch client.
 * - Access token lives in memory only (never localStorage).
 * - Refresh token is an HttpOnly cookie; refresh requests echo the etpo_csrf cookie in X-CSRF-Token.
 * - Concurrent 401s share one refresh (single-flight) to avoid tripping refresh-reuse detection.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries((this.details as { path: string; message: string }[]).map((d) => [d.path, d.message]));
  }
}

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshing: Promise<RefreshResult | null> | null = null;

export interface RefreshResult {
  accessToken: string;
  user: import('@/types/api').Me;
}

export const tokenStore = {
  set: (t: string | null) => (accessToken = t),
  get: () => accessToken,
  onLost: (fn: () => void) => (onSessionLost = fn),
};

const readCookie = (name: string) =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);

export async function refreshSession(): Promise<RefreshResult | null> {
  if (!readCookie('etpo_csrf')) return null;
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRF-Token': readCookie('etpo_csrf') ?? '' },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as RefreshResult;
      accessToken = data.accessToken;
      return data;
    } catch {
      return null;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

type Query = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, query?: Query) {
  const url = new URL(`/api${path}`, window.location.origin);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  return url.pathname + url.search;
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query, retried = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const csrf = readCookie('etpo_csrf');
  if (csrf && path.startsWith('/auth/')) headers['X-CSRF-Token'] = csrf;

  const res = await fetch(buildUrl(path, query), {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && !retried && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const refreshed = await refreshSession();
    if (refreshed) return request<T>(method, path, body, query, true);
    accessToken = null;
    onSessionLost?.();
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown } }).error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return data as T;
}

/** Authorised binary request with the same 401 → refresh → retry behaviour as JSON calls. */
async function rawFetch(path: string, init: RequestInit, retried = false): Promise<Response> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(`/api${path}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && !retried) {
    if (await refreshSession()) return rawFetch(path, init, true);
    accessToken = null;
    onSessionLost?.();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const e = (data as { error?: { code?: string; message?: string; details?: unknown } }).error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return res;
}

export const files = {
  /** Upload a file as the raw request body (the API checks the real content type). */
  upload: async <T>(path: string, file: File, method: 'POST' | 'PUT' = 'POST', extra: Record<string, string> = {}) => {
    const res = await rawFetch(path, {
      method,
      body: file,
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), ...extra },
    });
    return (res.status === 204 ? undefined : await res.json()) as T;
  },
  /** A private file as a temporary in-page address, for showing it. Revoke it when done. */
  objectUrl: async (path: string) => URL.createObjectURL(await (await rawFetch(path, { method: 'GET' })).blob()),
  /** Download through the authorised API (files are never exposed as public URLs). */
  download: async (path: string, fallbackName = 'download') => {
    const res = await rawFetch(path, { method: 'GET' });
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const name = star ? decodeURIComponent(star) : fallbackName;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  delete: <T = void>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
