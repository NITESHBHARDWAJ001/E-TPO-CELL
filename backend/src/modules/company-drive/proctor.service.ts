/**
 * Company drive add-on, phase 4: the "Standard" safeguards. While the test runs, the student's browser
 * sends a camera photo and a whole-screen photo at intervals.
 *
 * Privacy rules this file enforces:
 *  - only after the student agrees, and only for tests set to STANDARD;
 *  - photos are private files, opened only by placement staff who manage the drive, and every look is logged;
 *  - the company sees how many photos exist, never the photos;
 *  - deleted after RETENTION_DAYS unless the office holds them for a dispute. No face recognition.
 *
 * Honest scope: the browser takes the photos, so a modified browser can send nothing or something else.
 * Missing photos are visible to the reviewer; they are not proof of anything.
 */
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { randomToken } from '../../lib/crypto.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { storage } from '../../services/storage/index.js';
import type { OrgContext } from '../../rbac/context.js';
import { running, staffTest } from './test.service.js';

export const CAPTURE_KINDS = ['CAMERA', 'SCREEN'] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
export const CAPTURE_MAX_BYTES = 300 * 1024;
export const RETENTION_DAYS = 90;
const MIN_GAP_MS = 10_000;
const MAX_PER_ATTEMPT = 1000;

export const holdBody = z.object({ hold: z.boolean() });
export const exemptionBody = z.object({ applicationId: z.string().min(10).max(40), reason: z.string().trim().min(3).max(300) });

const cutoff = () => new Date(Date.now() - RETENTION_DAYS * 86_400_000);

export async function saveCapture(ctx: OrgContext, testId: string, sessionKey: string, kind: CaptureKind, data: unknown) {
  const { attempt } = await running(ctx, testId, sessionKey);
  if (!attempt.captureConsentAt) throw conflict('This test does not take photos');
  if (!Buffer.isBuffer(data) || data.length < 4 || data.length > CAPTURE_MAX_BYTES) throw badRequest('Send a JPEG photo under 300 KB');
  if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw badRequest('Send a JPEG photo under 300 KB');
  const [recent, total] = await Promise.all([
    prisma.companyTestCapture.count({ where: { attemptId: attempt.id, kind, at: { gt: new Date(Date.now() - MIN_GAP_MS) } } }),
    prisma.companyTestCapture.count({ where: { attemptId: attempt.id } }),
  ]);
  if (recent || total >= MAX_PER_ATTEMPT) return { saved: false };
  // Same key shape as other private files, which the storage layer insists on.
  const now = new Date();
  const key = `${ctx.organizationId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomToken(24)}`;
  await storage.put(key, data);
  try {
    await prisma.companyTestCapture.create({ data: { attemptId: attempt.id, kind, storageKey: key, sizeBytes: data.length } });
  } catch (e) {
    await storage.remove(key).catch(() => undefined);
    throw e;
  }
  return { saved: true };
}

/** Deletes expired photos, photos of removed attempts and of erased accounts. Run by the worker. */
export async function purgeCaptures() {
  const gone = await prisma.companyTestCapture.findMany({
    where: {
      OR: [
        { attemptId: null },
        { at: { lt: cutoff() }, attempt: { holdEvidence: false } },
        { attempt: { application: { membership: { user: { deletedAt: { not: null } } } } } },
      ],
    },
    select: { id: true, storageKey: true },
    take: 500,
  });
  let removed = 0;
  for (const c of gone) {
    try {
      await storage.remove(c.storageKey);
    } catch {
      continue; // keep the row, so the file is tried again
    }
    await prisma.companyTestCapture.deleteMany({ where: { id: c.id } });
    removed += 1;
  }
  return removed;
}

// ───────────────────────── Placement office review ─────────────────────────

async function staffAttempt(ctx: OrgContext, testId: string, attemptId: string) {
  const t = await staffTest(ctx, testId);
  const a = await prisma.companyTestAttempt.findFirst({ where: { id: attemptId, testId: t.id } });
  if (!a) throw notFound('Attempt');
  return a;
}

export async function listCaptures(ctx: OrgContext, testId: string, attemptId: string, req: Request) {
  const a = await staffAttempt(ctx, testId, attemptId);
  await purgeCaptures();
  const items = await prisma.companyTestCapture.findMany({ where: { attemptId: a.id }, orderBy: { at: 'asc' }, select: { id: true, kind: true, at: true } });
  await audit({ action: 'company_drive.evidence_listed', entityType: 'CompanyTestAttempt', entityId: a.id, organizationId: ctx.organizationId, req });
  return { items, hold: a.holdEvidence, retentionDays: RETENTION_DAYS };
}

export async function openCapture(ctx: OrgContext, testId: string, attemptId: string, captureId: string, req: Request) {
  const a = await staffAttempt(ctx, testId, attemptId);
  const c = await prisma.companyTestCapture.findFirst({ where: { id: captureId, attemptId: a.id } });
  if (!c || (!a.holdEvidence && c.at < cutoff())) throw notFound('Photo');
  await audit({ action: 'company_drive.evidence_viewed', entityType: 'CompanyTestCapture', entityId: c.id, organizationId: ctx.organizationId, metadata: { attemptId: a.id, kind: c.kind }, req });
  return { stream: await storage.open(c.storageKey), size: c.sizeBytes };
}

export async function setHold(ctx: OrgContext, testId: string, attemptId: string, hold: boolean, req: Request) {
  const a = await staffAttempt(ctx, testId, attemptId);
  await prisma.companyTestAttempt.update({ where: { id: a.id }, data: { holdEvidence: hold } });
  await audit({ action: hold ? 'company_drive.evidence_held' : 'company_drive.evidence_released', entityType: 'CompanyTestAttempt', entityId: a.id, organizationId: ctx.organizationId, req });
  return { hold };
}

export async function exempt(ctx: OrgContext, testId: string, input: z.infer<typeof exemptionBody>, req: Request) {
  const t = await staffTest(ctx, testId);
  const app = await prisma.driveApplication.findFirst({ where: { id: input.applicationId, driveId: t.driveId, releasedToRecruiterAt: { not: null } } });
  if (!app) throw notFound('Candidate');
  const data = { reason: input.reason, grantedById: ctx.userId };
  await prisma.companyTestExemption.upsert({ where: { testId_applicationId: { testId: t.id, applicationId: app.id } }, create: { testId: t.id, applicationId: app.id, ...data }, update: data });
  await audit({ action: 'company_drive.capture_exempted', entityType: 'CompanyTest', entityId: t.id, organizationId: ctx.organizationId, metadata: { applicationId: app.id }, req });
  return { ok: true };
}

export async function removeExemption(ctx: OrgContext, testId: string, applicationId: string, req: Request) {
  const t = await staffTest(ctx, testId);
  await prisma.companyTestExemption.deleteMany({ where: { testId: t.id, applicationId } });
  await audit({ action: 'company_drive.capture_exemption_removed', entityType: 'CompanyTest', entityId: t.id, organizationId: ctx.organizationId, metadata: { applicationId }, req });
  return { ok: true };
}
