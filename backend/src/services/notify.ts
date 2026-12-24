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
  // Large audiences are written and pushed in slices, so no single statement or job grows without limit.
  for (let i = 0; i < userIds.length; i += 5000) {
    await tx.notification.createMany({
      data: userIds.slice(i, i + 5000).map((userId) => ({
        userId,
        organizationId: input.organizationId ?? null,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
        severity: input.severity ?? 'INFO',
      })),
    });
  }
  if (pushConfigured()) {
    for (let i = 0; i < userIds.length; i += 500) {
      await tx.backgroundJob.create({
        data: {
          type: PUSH_JOB,
          organizationId: input.organizationId ?? undefined,
          maxAttempts: 3,
          payload: { userIds: userIds.slice(i, i + 500), type: input.type, title: input.title, body: input.body ?? null, link: input.link ?? null },
        },
      });
    }
  }
}
