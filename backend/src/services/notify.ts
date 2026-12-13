import type { NotificationSeverity } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma.js';
import { pushConfigured } from './push.js';

export interface NotifyInput {
  userIds: string[];
  organizationId?: string | null;
  type: string;
  title: string;
  body?: string;
  link?: string;
  severity?: NotificationSeverity;
}

export const PUSH_JOB = 'push.send';

/** In-app notifications, plus a queued browser push (same transaction, so a rollback sends nothing). */
export async function notify(input: NotifyInput, tx: Tx = prisma) {
  const userIds = [...new Set(input.userIds)];
  if (!userIds.length) return;
  await tx.notification.createMany({
    data: userIds.map((userId) => ({
      userId,
      organizationId: input.organizationId ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      link: input.link,
      severity: input.severity ?? 'INFO',
    })),
  });
  if (pushConfigured()) {
    await tx.backgroundJob.create({
      data: {
        type: PUSH_JOB,
        organizationId: input.organizationId ?? undefined,
        maxAttempts: 3,
        payload: { userIds, type: input.type, title: input.title, body: input.body ?? null, link: input.link ?? null },
      },
    });
  }
}
