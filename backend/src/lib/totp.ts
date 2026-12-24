/** Time-based one-time codes (RFC 6238, SHA-1, 6 digits, 30 s): what every authenticator app expects. */
import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './crypto.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret() {
  let bits = '';
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g)!.map((x) => ALPHABET[parseInt(x, 2)]).join('');
}

function decode(secret: string) {
  const bits = [...secret.toUpperCase().replace(/[\s=]/g, '')].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}

export function totpAt(secret: string, step: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', decode(secret)).update(msg).digest();
  const o = h[19]! & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const currentStep = (now = Date.now()) => Math.floor(now / 30_000);

/** The matching time step, or null. One step of clock drift is allowed; a step already used is refused. */
export function matchTotp(secret: string, code: string, lastStep: number | null, now = Date.now()): number | null {
  for (const s of [currentStep(now), currentStep(now) - 1, currentStep(now) + 1]) {
    if (s > (lastStep ?? -1) && safeEqual(totpAt(secret, s), code)) return s;
  }
  return null;
}
