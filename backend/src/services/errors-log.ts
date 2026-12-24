/**
 * Groups unexpected failures so a platform admin can see them without reading server logs.
 * Only the message, the code location and the route pattern are kept: never bodies, queries or user details.
 */
import { prisma } from '../lib/prisma.js';
import { sha256 } from '../lib/crypto.js';
import { logger } from '../config/logger.js';
import { notify } from './notify.js';

const HOUR = 3_600_000;
/** Ids, emails, long numbers and quoted values can be personal, and also stop equal errors from grouping. */
export const scrub = (s: string) =>
  s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\b(?:postgres(?:ql)?|https?):\/\/\S+/gi, '[url]').replace(/\bc[a-z0-9]{20,}\b/g, '[id]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]').replace(/\d{5,}/g, '[number]').replace(/"[^"]{40,}"/g, '"[text]"');

export async function recordError(input: { source: 'API' | 'WEB' | 'WORKER'; message: string; stack?: string | null; route?: string | null }) {
  try {
    const message = scrub(input.message).slice(0, 500) || 'Unknown error';
    const stack = input.stack ? scrub(input.stack.split('\n').filter((l) => /^\s*at |@/.test(l)).slice(0, 12).join('\n')).slice(0, 3000) : null;
    const route = input.route ? scrub(input.route.split('?')[0]!).slice(0, 200) : null;
    const fingerprint = sha256(`${input.source}|${message}|${route ?? ''}|${stack?.split('\n')[0] ?? ''}`);
    const now = new Date();
    const e = await prisma.errorEvent.upsert({
      where: { fingerprint },
      create: { fingerprint, source: input.source, message, stack, route },
      update: { count: { increment: 1 }, lastAt: now, resolvedAt: null },
    });
    // One notice per problem per hour, claimed atomically so parallel failures don't repeat it.
    const claimed = await prisma.errorEvent.updateMany({ where: { id: e.id, OR: [{ alertedAt: null }, { alertedAt: { lt: new Date(now.getTime() - HOUR) } }] }, data: { alertedAt: now } });
    if (claimed.count) {
      const admins = await prisma.platformAdmin.findMany({ select: { userId: true }, take: 50 });
      await notify({ userIds: admins.map((a) => a.userId), type: 'platform.error', title: `${{ API: 'Server', WEB: 'Browser', WORKER: 'Background job' }[input.source]} error: ${message.slice(0, 120)}`, body: route ?? undefined, link: '/app/platform/errors', severity: 'CRITICAL' });
    }
  } catch (err) {
    logger.error({ err }, 'Could not record an error event');
  }
}
