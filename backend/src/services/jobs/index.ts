/**
 * Database-backed job queue. The JobQueue interface is the seam for a future
 * BullMQ implementation — business code only calls `jobs.enqueue(...)` and registers handlers.
 */
import os from 'node:os';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../config/logger.js';

export interface EnqueueOptions {
  organizationId?: string;
  runAt?: Date;
  maxAttempts?: number;
  dedupeKey?: string;
}

export type JobHandler = (payload: unknown, meta: { jobId: string; attempt: number }) => Promise<unknown>;

export interface JobQueue {
  enqueue(type: string, payload: Prisma.InputJsonValue, opts?: EnqueueOptions): Promise<string>;
  register(type: string, handler: JobHandler): void;
  runOnce(): Promise<number>;
}

class DbJobQueue implements JobQueue {
  private handlers = new Map<string, JobHandler>();
  private workerId = `${os.hostname()}:${process.pid}`;

  async enqueue(type: string, payload: Prisma.InputJsonValue, opts: EnqueueOptions = {}) {
    if (opts.dedupeKey) {
      const existing = await prisma.backgroundJob.findUnique({ where: { dedupeKey: opts.dedupeKey } });
      if (existing) return existing.id;
    }
    const job = await prisma.backgroundJob.create({
      data: {
        type,
        payload,
        organizationId: opts.organizationId,
        runAt: opts.runAt ?? new Date(),
        maxAttempts: opts.maxAttempts ?? 5,
        dedupeKey: opts.dedupeKey,
      },
    });
    return job.id;
  }

  register(type: string, handler: JobHandler) {
    this.handlers.set(type, handler);
  }

  /** Claims up to 10 due jobs atomically (SKIP LOCKED) and runs them. Returns count processed. */
  async runOnce() {
    const types = [...this.handlers.keys()];
    if (!types.length) return 0;
    const claimed = await prisma.$queryRaw<{ id: string; type: string; payload: unknown; attempts: number; maxAttempts: number }[]>`
      UPDATE "BackgroundJob" SET status = 'RUNNING', "lockedAt" = now(), "lockedBy" = ${this.workerId},
             attempts = attempts + 1, "updatedAt" = now()
      WHERE id IN (
        SELECT id FROM "BackgroundJob"
        WHERE status = 'PENDING' AND "runAt" <= now() AND type = ANY(${types})
        ORDER BY "runAt" ASC
        LIMIT 10
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, type, payload, attempts, "maxAttempts"`;

    for (const job of claimed) {
      const handler = this.handlers.get(job.type);
      try {
        const result = await handler!(job.payload, { jobId: job.id, attempt: job.attempts });
        await prisma.backgroundJob.update({
          where: { id: job.id },
          data: { status: 'SUCCEEDED', completedAt: new Date(), result: (result ?? null) as Prisma.InputJsonValue },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const final = job.attempts >= job.maxAttempts;
        const backoffMs = Math.min(60 * 60_000, 2 ** job.attempts * 15_000);
        await prisma.backgroundJob.update({
          where: { id: job.id },
          data: {
            status: final ? 'FAILED' : 'PENDING',
            lastError: message.slice(0, 2000),
            runAt: final ? undefined : new Date(Date.now() + backoffMs),
            lockedAt: null,
            lockedBy: null,
          },
        });
        logger.warn({ jobId: job.id, type: job.type, attempt: job.attempts, final }, `Job failed: ${message}`);
      }
    }
    return claimed.length;
  }
}

export const jobs: JobQueue = new DbJobQueue();
