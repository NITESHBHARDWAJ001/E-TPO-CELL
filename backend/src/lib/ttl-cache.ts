import { env } from '../config/env.js';

/**
 * A small in-memory cache for read-only dashboards. While one request is computing a figure, others asking for
 * the same one wait for it instead of starting their own, so a rush of identical requests costs one query set.
 * Kept per process (no Redis); entries expire quickly, so a figure can be at most `ttlMs` old. Off in tests.
 */
const store = new Map<string, { at: number; value: Promise<unknown> }>();
const MAX_ENTRIES = 500;

export function cached<T>(key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
  if (env.isTest) return compute();
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>;
  if (store.size >= MAX_ENTRIES) {
    for (const [k, v] of store) if (now - v.at >= ttlMs) store.delete(k);
    if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  }
  const value = compute().catch((e) => {
    store.delete(key);
    throw e;
  });
  store.set(key, { at: now, value });
  return value;
}
