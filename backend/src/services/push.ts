/**
 * Web Push (browser notifications). Sends go through the user's browser vendor push service, signed with our VAPID keys.
 * Payloads are short (title, body, in-app link) and never carry sensitive document or contact content.
 * Subscriptions the push service reports as gone (404/410) are deleted; repeated other failures prune them too.
 */
import * as webpush from 'web-push';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../lib/prisma.js';

export const pushConfigured = () => Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

let ready = false;
function init() {
  if (ready) return;
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);
  ready = true;
}

/** Notification type -> preference category (the part before the first dot). */
export const categoryOf = (type: string) => type.split('.')[0] ?? type;

export const CATEGORIES: Record<string, string> = {
  drive: 'Placement drives and interviews',
  reminder: 'Reminders (interviews, deadlines, tasks)',
  announcement: 'Announcements',
  offer: 'Offers',
  question: 'Questions to the placement office',
  task: 'Tasks and reviews',
  submission: 'Tasks and reviews',
  interview: 'Mock interviews',
  assessment: 'Assessments',
  learning: 'Learning programmes',
  crm: 'Employer follow-ups',
  company: 'Employer follow-ups',
  mentorship: 'Mentoring',
  mentor: 'Mentoring',
  referral: 'Referrals',
  membership: 'Account and access',
  role: 'Account and access',
  organization: 'Account and access',
  recruiter: 'Account and access',
  alumni: 'Account and access',
};

export interface PushPayload { title: string; body?: string; link?: string; type: string; tag?: string }

const MAX_FAILURES = 5;

export async function pushToUsers(userIds: string[], payload: PushPayload) {
  if (!pushConfigured() || !userIds.length) return { sent: 0, removed: 0, skipped: 0 };
  init();
  const category = categoryOf(payload.type);
  const muted = await prisma.notificationPreference.findMany({ where: { userId: { in: userIds }, category, push: false }, select: { userId: true } });
  const mutedSet = new Set(muted.map((m) => m.userId));
  const subs = await prisma.pushSubscription.findMany({ where: { userId: { in: userIds.filter((u) => !mutedSet.has(u)) } } });
  const body = JSON.stringify({ title: payload.title.slice(0, 120), body: payload.body?.slice(0, 200), link: payload.link, type: payload.type, tag: payload.tag ?? payload.type });
  let sent = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 86_400, urgency: 'normal' });
      sent++;
      await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastPushedAt: new Date(), failures: 0 } });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410 || s.failures + 1 >= MAX_FAILURES) {
        await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
        removed++;
      } else {
        await prisma.pushSubscription.update({ where: { id: s.id }, data: { failures: { increment: 1 } } }).catch(() => undefined);
      }
      logger.warn({ status, subscriptionId: s.id }, 'web push failed');
    }
  }));
  return { sent, removed, skipped: mutedSet.size };
}
