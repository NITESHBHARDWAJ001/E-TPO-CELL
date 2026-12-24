/** Dates in messages use the college's own time zone, set in the organisation settings. */
import { prisma } from './prisma.js';

export const DEFAULT_ZONE = 'Asia/Kolkata';

export function isZone(z: string) {
  try { new Intl.DateTimeFormat('en-IN', { timeZone: z }); return true; } catch { return false; }
}

export const formatInZone = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone, timeZoneName: 'short' }).format(d);

export async function orgZone(organizationId: string): Promise<string> {
  const o = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
  const z = (o?.settings as { timeZone?: unknown } | null)?.timeZone;
  return typeof z === 'string' && isZone(z) ? z : DEFAULT_ZONE;
}
