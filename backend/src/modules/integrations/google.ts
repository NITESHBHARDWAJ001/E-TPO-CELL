/**
 * Google OAuth (authorization code + PKCE) and Gmail send. Only the send-only scope is requested, so this app
 * can never read a mailbox. Tokens are stored encrypted and never leave the server.
 */
import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { decryptSecret, encryptSecret } from '../../lib/secrets.js';
import { prisma } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { logger } from '../../config/logger.js';

export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'openid', 'email'];
const STATE_TTL_MS = 10 * 60_000;

export const googleConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.INTEGRATION_ENCRYPTION_KEY);
const need = () => { if (!googleConfigured()) throw new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'Gmail is not set up on this platform yet. An administrator needs to add the Google credentials.'); };

export async function startConsent(userId: string, organizationId: string) {
  need();
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await prisma.oAuthState.create({ data: { stateHash: sha256(state), userId, organizationId, verifierEnc: encryptSecret(verifier), expiresAt: new Date(Date.now() + STATE_TTL_MS) } });
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: env.GOOGLE_REDIRECT_URI, response_type: 'code', scope: GMAIL_SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  return `${env.GOOGLE_AUTH_URL}?${q.toString()}`;
}

async function tokenCall(params: Record<string, string>) {
  const r = await fetch(env.GOOGLE_TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string };
  return { ok: r.ok, j };
}

const idEmail = (idToken?: string) => {
  try {
    const p = JSON.parse(Buffer.from(idToken!.split('.')[1]!, 'base64url').toString('utf8')) as { email?: string; email_verified?: boolean };
    return p.email_verified === false ? null : (p.email?.toLowerCase() ?? null);
  } catch { return null; }
};

/** Completes the handshake. Returns where the user should land; never throws details to the browser. */
export async function completeConsent(code: string, state: string) {
  need();
  const row = await prisma.oAuthState.findUnique({ where: { stateHash: sha256(state) } });
  if (!row || row.expiresAt < new Date()) return { ok: false as const, organizationId: row?.organizationId ?? null, reason: 'expired' };
  await prisma.oAuthState.delete({ where: { id: row.id } }); // single use
  const { ok, j } = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: env.GOOGLE_REDIRECT_URI, code_verifier: decryptSecret(row.verifierEnc) });
  const email = idEmail(j.id_token);
  if (!ok || !j.access_token || !j.refresh_token || !email) {
    logger.warn({ reason: j.error ?? 'missing tokens' }, 'google consent failed');
    return { ok: false as const, organizationId: row.organizationId, reason: j.refresh_token ? 'failed' : 'no_refresh_token' };
  }
  if (!(j.scope ?? '').includes('gmail.send')) return { ok: false as const, organizationId: row.organizationId, reason: 'scope_denied' };
  const data = { email, refreshTokenEnc: encryptSecret(j.refresh_token), accessTokenEnc: encryptSecret(j.access_token), accessExpiresAt: new Date(Date.now() + (j.expires_in ?? 3600) * 1000), scope: j.scope ?? '', revokedAt: null };
  await prisma.mailConnection.upsert({ where: { userId_provider: { userId: row.userId, provider: 'GOOGLE' } }, create: { userId: row.userId, provider: 'GOOGLE', ...data }, update: data });
  return { ok: true as const, organizationId: row.organizationId, userId: row.userId, email };
}

export async function activeConnection(userId: string) {
  return prisma.mailConnection.findFirst({ where: { userId, provider: 'GOOGLE', revokedAt: null } });
}

async function accessToken(conn: NonNullable<Awaited<ReturnType<typeof activeConnection>>>) {
  if (conn.accessTokenEnc && conn.accessExpiresAt && conn.accessExpiresAt.getTime() > Date.now() + 60_000) return decryptSecret(conn.accessTokenEnc);
  const { ok, j } = await tokenCall({ grant_type: 'refresh_token', refresh_token: decryptSecret(conn.refreshTokenEnc) });
  if (!ok || !j.access_token) {
    if (j.error === 'invalid_grant') {
      await prisma.mailConnection.update({ where: { id: conn.id }, data: { revokedAt: new Date() } });
      throw new AppError(409, 'MAIL_RECONNECT', 'Your Gmail connection has expired or was revoked. Connect Gmail again.');
    }
    throw new AppError(502, 'MAIL_PROVIDER_ERROR', 'Could not reach Google to authorise sending. Try again shortly.');
  }
  await prisma.mailConnection.update({ where: { id: conn.id }, data: { accessTokenEnc: encryptSecret(j.access_token), accessExpiresAt: new Date(Date.now() + (j.expires_in ?? 3600) * 1000) } });
  return j.access_token;
}

export async function disconnect(userId: string) {
  const conn = await prisma.mailConnection.findUnique({ where: { userId_provider: { userId, provider: 'GOOGLE' } } });
  if (!conn) return;
  // Best effort: ask Google to revoke the grant, then delete our copy whatever the answer.
  try {
    await fetch(env.GOOGLE_REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: decryptSecret(conn.refreshTokenEnc) }), signal: AbortSignal.timeout(10_000) });
  } catch { /* the local delete below is what matters */ }
  await prisma.mailConnection.delete({ where: { id: conn.id } });
}

const noCrlf = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const mimeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export function buildMime(o: { from: string; fromName?: string; to: string; toName?: string; subject: string; text: string }) {
  const addr = (email: string, name?: string) => (name ? `${mimeWord(noCrlf(name).replace(/["<>]/g, ''))} <${noCrlf(email)}>` : noCrlf(email));
  const body = Buffer.from(o.text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${addr(o.from, o.fromName)}`, `To: ${addr(o.to, o.toName)}`, `Subject: ${mimeWord(noCrlf(o.subject))}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', body,
  ].join('\r\n');
}

/** Sends one message from the user's own mailbox. Returns Google's message id. */
export async function gmailSend(userId: string, build: (fromEmail: string) => string) {
  need();
  const conn = await activeConnection(userId);
  if (!conn) throw new AppError(409, 'MAIL_NOT_CONNECTED', 'Connect your Gmail account before sending.');
  const token = await accessToken(conn);
  const mime = build(conn.email);
  const r = await fetch(`${env.GMAIL_API_URL}/users/me/messages/send`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw: Buffer.from(mime, 'utf8').toString('base64url') }), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json().catch(() => ({}))) as { id?: string; error?: { message?: string; status?: string } };
  if (!r.ok || !j.id) {
    if (r.status === 401 || r.status === 403) throw new AppError(409, 'MAIL_RECONNECT', 'Google refused to send from this account. Disconnect and connect Gmail again.');
    throw new AppError(502, 'MAIL_PROVIDER_ERROR', `Gmail could not send the message${j.error?.message ? `: ${j.error.message}` : ''}`);
  }
  return { id: j.id, from: conn.email };
}
