import type { Request } from 'express';
import { prisma } from '../../lib/prisma.js';
import { clientIp } from '../../lib/http.js';

/** Bump when the terms or privacy notice change materially: everyone is asked to accept again. */
export const LEGAL_VERSION = '2026-12-13';
const DOCUMENTS = ['terms', 'privacy', 'adult'] as const;

export async function recordConsent(userId: string, req: Request) {
  const meta = { userId, version: LEGAL_VERSION, ipAddress: clientIp(req), userAgent: req.headers['user-agent']?.slice(0, 300) };
  await prisma.consentRecord.createMany({ data: DOCUMENTS.map((document) => ({ ...meta, document })) });
}

export async function consentRequired(userId: string) {
  const have = await prisma.consentRecord.findMany({ where: { userId, version: LEGAL_VERSION }, select: { document: true } });
  return DOCUMENTS.some((d) => !have.some((h) => h.document === d));
}
