/**
 * Background worker: polls the BackgroundJob table. Run with `npm run worker`.
 * Register handlers here as modules introduce job types (resume parsing, outreach sends, digests…).
 */
import { jobs } from '../services/jobs/index.js';
import { logger } from '../config/logger.js';
import { prisma } from '../lib/prisma.js';
import { sendQueuedInvitation } from '../modules/students/import.service.js';
import { finaliseExpired as finaliseInterviews } from '../modules/interviews/interviews.service.js';
import { CODE_JOB, evaluateCodingAnswer, finaliseExpired } from '../modules/assessments/assessments.service.js';

import { purgeCaptures } from '../modules/company-drive/proctor.service.js';
import { PUSH_JOB } from '../services/notify.js';
import { tellNewlyEligible } from '../modules/placements/late-eligible.js';
import { expireOffers } from '../modules/placements/offer-rules.js';
import { recordError } from '../services/errors-log.js';
import { runReminders } from '../services/reminders.js';
import { pushToUsers } from '../services/push.js';

const POLL_MS = 5000;
let running = true;

// Housekeeping: purge long-expired sessions and verification tokens.
jobs.register('maintenance.cleanup', async () => {
  const cutoff = new Date(Date.now() - 30 * 86_400_000);
  const [sessions, tokens] = await Promise.all([
    prisma.session.deleteMany({ where: { expiresAt: { lt: cutoff } } }),
    prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: cutoff } } }),
  ]);
  return { sessions: sessions.count, tokens: tokens.count };
});

// Browser push, queued by notify() in the same transaction as the in-app notification.
jobs.register(PUSH_JOB, async (p) => {
  const j = p as { userIds: string[]; type: string; title: string; body: string | null; link: string | null };
  return pushToUsers(j.userIds, { type: j.type, title: j.title, body: j.body ?? undefined, link: j.link ?? undefined });
});

// Bulk-import invitation emails (queued spaced apart; token minted at send time).
jobs.register('invitation.send', sendQueuedInvitation);

// Coding answers: run against test cases in the external sandbox (never in this process).
jobs.register(CODE_JOB, evaluateCodingAnswer);

async function loop() {
  logger.info('Job worker started');
  let lastCleanup = 0;
  let lastSweep = 0;
  let lastReminders = 0;
  let lastEligible = 0;
  while (running) {
    try {
      if (Date.now() - lastCleanup > 6 * 3600_000) {
        const day = new Date().toISOString().slice(0, 13);
        await jobs.enqueue('maintenance.cleanup', {}, { dedupeKey: `cleanup:${day}` });
        lastCleanup = Date.now();
      }
      if (Date.now() - lastSweep > 60_000) {
        // Auto-submit assessment attempts whose timer has run out.
        await finaliseExpired();
        await finaliseInterviews(); // close timed-out mock interviews and write their feedback
        await purgeCaptures(); // company test photos past their retention date
        await expireOffers(); // unanswered offers past their reply date
        lastSweep = Date.now();
      }
      if (Date.now() - lastReminders > 5 * 60_000) {
        const c = await runReminders();
        if (c.interviews + c.deadlines + c.tasks + c.offers) logger.info(c, 'Reminders sent');
        await prisma.reminderLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
        lastReminders = Date.now();
      }
      if (Date.now() - lastEligible > 30 * 60_000) {
        lastEligible = Date.now(); // set first: a failure waits for the next turn instead of repeating a heavy pass
        const told = await tellNewlyEligible();
        if (told) logger.info({ told }, 'Told students about drives they now qualify for');
      }
      const n = await jobs.runOnce();
      if (n === 0) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      logger.error({ err }, 'Worker loop error');
      if (err instanceof Error) await recordError({ source: 'WORKER', message: err.message, stack: err.stack });
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
  await prisma.$disconnect();
}

process.on('SIGINT', () => (running = false));
process.on('SIGTERM', () => (running = false));
void loop();
