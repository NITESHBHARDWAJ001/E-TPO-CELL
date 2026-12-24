/**
 * Offline reading for a student on a weak connection (IndexedDB, no extra package).
 *
 * What is kept: only the last good copy of a few read-only lists (open opportunities and the student's own tasks).
 * What is never kept: contact details, offer letters, photos, test content, answers or anything written back.
 * Copies belong to one signed-in user and are wiped on sign-out. Nothing here changes data: while offline
 * a screen shows the saved copy with a notice, and every action still needs a connection.
 */
import { useEffect, useState } from 'react';

const DB = 'etpo-offline';
const STORE = 'reads';
const MAX_AGE_MS = 7 * 86_400_000;

/** Paths (after /api) whose GET responses may be saved. */
const SAVEABLE = [/^\/orgs\/[\w-]+\/opportunities(\/[\w-]+)?$/, /^\/orgs\/[\w-]+\/learning\/tasks\/mine(\/[\w-]+)?$/];
export const canSave = (path: string) => SAVEABLE.some((r) => r.test(path.split('?')[0]!));

let owner: string | null = null;
export const offlineOwner = { set: (id: string | null) => { if (owner && id !== owner) void clearOffline(); owner = id; } };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('no indexedDB'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

const keyOf = (url: string) => `${owner}|${url}`;

export async function saveRead(url: string, data: unknown) {
  if (!owner) return;
  try { await run('readwrite', (s) => s.put({ at: Date.now(), data }, keyOf(url))); } catch { /* storage full or blocked: skip */ }
}

export async function loadRead<T>(url: string): Promise<{ at: number; data: T } | null> {
  if (!owner) return null;
  try {
    const v = (await run('readonly', (s) => s.get(keyOf(url)))) as { at: number; data: T } | undefined;
    return v && Date.now() - v.at < MAX_AGE_MS ? v : null;
  } catch { return null; }
}

export async function clearOffline() {
  try { await run('readwrite', (s) => s.clear()); } catch { /* nothing saved */ }
}

/** Raised by the API client when it answered from a saved copy. */
const EVENT = 'etpo:offline-read';
export const announceOffline = (at: number) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { at } }));

/** The time of the saved copy being shown, or null when everything on screen is live. */
export function useOfflineNotice() {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const on = (e: Event) => setAt((e as CustomEvent<{ at: number }>).detail.at);
    const off = () => setAt(null);
    window.addEventListener(EVENT, on);
    window.addEventListener('online', off);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener('online', off); };
  }, []);
  return at;
}
