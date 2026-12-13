/**
 * Staff announcements. Recipients are active students inside the author's `announcement.create` scope, so a department
 * coordinator can never reach another department. Sending is two-step (preview the count, then send with that count)
 * and rate-limited, so one slip cannot blast a whole college.
 */
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, tooMany } from '../../lib/errors.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { resolveTargets } from '../learning/common.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { Request } from 'express';

export const DAILY_LIMIT = 10;
const KEY = 'announcement.create';

export const targetBody = z.object({
  targetType: z.enum(['ALL', 'DEPARTMENT', 'BATCH', 'GROUP']),
  refIds: z.array(z.string().max(40)).max(50).default([]),
});
export const sendBody = targetBody.extend({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(2000),
  /** The count the author saw in the preview; the send is refused if the audience has since changed. */
  expectedCount: z.number().int().min(1),
});

async function audience(ctx: OrgContext, t: z.infer<typeof targetBody>) {
  if (t.targetType === 'ALL') {
    const scope = membershipScopeWhere(ctx, KEY);
    if (!scope) throw forbidden();
    const members = await prisma.organizationMembership.findMany({
      where: { AND: [scope, { userType: 'STUDENT_ALUMNI', status: 'ACTIVE', roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } }] },
      select: { id: true, userId: true },
    });
    return { members, label: 'All students in your scope' };
  }
  if (!t.refIds.length) throw badRequest('Choose at least one target');
  return resolveTargets(ctx, KEY, t.targetType, t.refIds);
}

export async function preview(ctx: OrgContext, t: z.infer<typeof targetBody>) {
  const a = await audience(ctx, t);
  return { count: new Set(a.members.map((m) => m.userId)).size, label: a.label };
}

export async function send(ctx: OrgContext, input: z.infer<typeof sendBody>, req: Request) {
  const a = await audience(ctx, input);
  const userIds = [...new Set(a.members.map((m) => m.userId))].filter((u) => u !== ctx.userId);
  if (!userIds.length) throw badRequest('No students match this audience');
  if (userIds.length !== input.expectedCount) throw conflict(`The audience is now ${userIds.length} students, not ${input.expectedCount}. Preview again before sending.`);
  const recent = await prisma.announcement.count({ where: { authorId: ctx.userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  if (recent >= DAILY_LIMIT) throw tooMany(`You can send ${DAILY_LIMIT} announcements per day`);

  return prisma.$transaction(async (tx) => {
    const ann = await tx.announcement.create({ data: { organizationId: ctx.organizationId, authorId: ctx.userId, title: input.title, body: input.body, targetType: input.targetType, targetLabel: a.label.slice(0, 200), recipientCount: userIds.length } });
    await tx.announcementRecipient.createMany({ data: userIds.map((userId) => ({ announcementId: ann.id, userId })) });
    await notify({ userIds, organizationId: ctx.organizationId, type: 'announcement.new', title: input.title, body: input.body.slice(0, 160), link: `/app/org/${ctx.organizationId}/announcements?open=${ann.id}` }, tx);
    await audit({ action: 'announcement.sent', entityType: 'Announcement', entityId: ann.id, organizationId: ctx.organizationId, metadata: { targetType: input.targetType, recipients: userIds.length }, req }, tx);
    return ann;
  });
}

const shape = (a: { id: string; title: string; body: string; targetLabel: string; recipientCount: number; createdAt: Date }, author?: string | null) => ({ id: a.id, title: a.title, body: a.body, audience: a.targetLabel, recipients: a.recipientCount, createdAt: a.createdAt, author: author ?? null });

export async function listSent(ctx: OrgContext) {
  const rows = await prisma.announcement.findMany({ where: { organizationId: ctx.organizationId, authorId: ctx.userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.map((a) => shape(a));
}

export async function listReceived(ctx: OrgContext) {
  const rows = await prisma.announcement.findMany({
    where: { organizationId: ctx.organizationId, recipients: { some: { userId: ctx.userId } } },
    orderBy: { createdAt: 'desc' }, take: 50,
  });
  const authors = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.authorId))] } }, select: { id: true, fullName: true } });
  const name = new Map(authors.map((u) => [u.id, u.fullName]));
  return rows.map((a) => shape(a, name.get(a.authorId)));
}
