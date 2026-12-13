/** AES-256-GCM for secrets stored at rest (OAuth tokens). Format: v1.<iv>.<tag>.<ciphertext>, all base64url. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

function key() {
  const raw = env.INTEGRATION_ENCRYPTION_KEY;
  const buf = raw ? Buffer.from(raw, 'base64') : null;
  if (!buf || buf.length !== 32) throw new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'INTEGRATION_ENCRYPTION_KEY must be 32 random bytes, base64 encoded');
  return buf;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, ct] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unrecognised secret format');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
