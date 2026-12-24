import type { Request } from 'express';
import { prisma } from '../../lib/prisma.js';
import { clientIp } from '../../lib/http.js';

/** Bump when the terms or privacy notice change materially: everyone is asked to accept again. */
export const LEGAL_VERSION = '2026-12-13';
export const DOCUMENTS = ['terms', 'privacy', 'adult'] as const;

export async function recordConsent(userId: string, req: Request) {
  const meta = { userId, version: LEGAL_VERSION, ipAddress: clientIp(req), userAgent: req.headers['user-agent']?.slice(0, 300) };
  await prisma.consentRecord.createMany({ data: DOCUMENTS.map((document) => ({ ...meta, document })) });
}

/** People known to have accepted this version. An acceptance never lapses within a version, so only a "yes" is remembered. */
const accepted = new Set<string>();

export async function consentRequired(userId: string) {
  if (accepted.has(userId)) return false;
  const have = await prisma.consentRecord.findMany({ where: { userId, version: LEGAL_VERSION }, select: { document: true } });
  if (DOCUMENTS.some((d) => !have.some((h) => h.document === d))) return true;
  if (accepted.size >= 50_000) accepted.clear();
  accepted.add(userId);
  return false;
}
