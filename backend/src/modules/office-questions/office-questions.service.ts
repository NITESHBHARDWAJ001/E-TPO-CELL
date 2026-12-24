/**
 * "Ask the placement office". Each question is a private conversation between one student and the staff who look after
 * them. When an answer would help others, staff publish their own rewording of it, never the conversation itself.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { staffCovering } from '../../rbac/staff.js';

/** Staff who run drives are the ones who can answer. */
export const ANSWER = 'placement.drive.manage';
const VISIBLE_DRIVES = ['PUBLISHED', 'CLOSED', 'COMPLETED'];
const MAX_WAITING = 10;
const MAX_MESSAGES = 200;

const message = z.string().trim().min(5, 'Write a little more').max(2000);
export const askBody = z.object({ body: message, driveId: z.string().min(10).max(40).nullable().optional() });
export const replyBody = z.object({ body: z.string().trim().min(1).max(2000) });
export const publishBody = z.object({ question: z.string().trim().min(10).max(500), answer: z.string().trim().min(2).max(2000) });
export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  view: z.enum(['common', 'mine', 'waiting', 'answered', 'closed']).default('common'),
  driveId: z.string().max(40).optional(),
  q: z.string().trim().max(120).optional(),
});

const isStudent = (ctx: OrgContext) => ctx.userType === 'STUDENT_ALUMNI' && ctx.permissions.has('placement.application.apply');
const answerScope = (ctx: OrgContext) => (ctx.userType === 'ORGANIZATION_STAFF' ? membershipScopeWhere(ctx, ANSWER) : null);
const linkTo = (ctx: OrgContext, id: string) => `/app/org/${ctx.organizationId}/ask/${id}`;

const drive = { select: { id: true, title: true, company: { select: { name: true } } } } as const;

export async function list(ctx: OrgContext, q: z.infer<typeof listQuery>) {
  const scope = answerScope(ctx);
  if (!isStudent(ctx) && !scope) throw forbidden();
  const page = { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
  const base = { organizationId: ctx.organizationId, ...(q.driveId ? { driveId: q.driveId } : {}) };
  const staff = scope ? { organizationId: ctx.organizationId, membership: scope } : null;
  const waiting = staff ? await prisma.officeQuestion.count({ where: { ...staff, status: 'WAITING' } }) : 0;
  const extra = { canAnswer: Boolean(scope), canAsk: isStudent(ctx), waiting };

  if (q.view === 'common') {
    const and: Prisma.OfficeQuestionWhereInput[] = [{ OR: [{ driveId: null }, { drive: { deletedAt: null, status: { in: VISIBLE_DRIVES } } }] }];
    if (q.q) and.push({ OR: [{ publishedQuestion: { contains: q.q, mode: 'insensitive' } }, { publishedAnswer: { contains: q.q, mode: 'insensitive' } }] });
    const where: Prisma.OfficeQuestionWhereInput = { ...base, publishedAt: { not: null }, AND: and };
    const [rows, total] = await Promise.all([
      prisma.officeQuestion.findMany({ where, orderBy: { publishedAt: 'desc' }, ...page, select: { id: true, publishedQuestion: true, publishedAnswer: true, publishedAt: true, drive } }),
      prisma.officeQuestion.count({ where }),
    ]);
    // Students get no conversation id, so a published answer can't be traced back to whoever asked.
    return { ...paged(rows.map((r) => ({ key: scope ? r.id : null, question: r.publishedQuestion!, answer: r.publishedAnswer!, publishedAt: r.publishedAt, drive: r.drive })), total, q), ...extra };
  }

  if (q.view === 'mine' ? !isStudent(ctx) : !staff) throw forbidden();
  const where: Prisma.OfficeQuestionWhereInput = {
    ...base,
    ...(q.view === 'mine' ? { membershipId: ctx.membershipId } : { ...staff, status: q.view.toUpperCase() }),
    ...(q.q ? { OR: [{ messages: { some: { body: { contains: q.q, mode: 'insensitive' } } } }, ...(staff ? [{ membership: { user: { fullName: { contains: q.q, mode: 'insensitive' as const } } } }] : [])] } : {}),
  };
  const [rows, total] = await Promise.all([
    // Longest wait first for staff, newest first for everything else.
    prisma.officeQuestion.findMany({ where, orderBy: { lastMessageAt: q.view === 'waiting' ? 'asc' : 'desc' }, ...page, include: { drive, membership: { select: { studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } } } }, messages: { orderBy: { createdAt: 'asc' }, take: 1, select: { body: true } } } }),
    prisma.officeQuestion.count({ where }),
  ]);
  return {
    ...paged(rows.map((r) => ({ id: r.id, status: r.status, preview: r.messages[0]?.body.slice(0, 200) ?? '', lastMessageAt: r.lastMessageAt, published: Boolean(r.publishedAt), drive: r.drive, student: staff ? { name: r.membership.user.fullName, studentId: r.membership.studentId, department: r.membership.department?.code ?? null } : null })), total, q),
    ...extra,
  };
}

/** The asker, or staff whose scope covers the asker. Anyone else is told it does not exist. */
async function load(ctx: OrgContext, id: string) {
  const scope = answerScope(ctx);
  const or: Prisma.OfficeQuestionWhereInput[] = [];
  if (ctx.userType === 'STUDENT_ALUMNI') or.push({ membershipId: ctx.membershipId });
  if (scope) or.push({ membership: scope });
  const q = or.length ? await prisma.officeQuestion.findFirst({ where: { id, organizationId: ctx.organizationId, OR: or }, include: { drive, membership: { select: { userId: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } } } } } }) : null;
  if (!q) throw notFound('Question');
  return { q, office: q.membershipId !== ctx.membershipId };
}

export async function get(ctx: OrgContext, id: string) {
  const { q, office } = await load(ctx, id);
  const messages = await prisma.officeQuestionMessage.findMany({ where: { questionId: id }, orderBy: { createdAt: 'asc' }, take: MAX_MESSAGES });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(messages.map((m) => m.authorUserId))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  return {
    id: q.id, status: q.status, createdAt: q.createdAt, drive: q.drive, office,
    student: { name: q.membership.user.fullName, studentId: q.membership.studentId, department: q.membership.department?.code ?? null },
    published: q.publishedAt ? { question: q.publishedQuestion!, answer: q.publishedAnswer!, at: q.publishedAt } : null,
    messages: messages.map((m) => ({ id: m.id, body: m.body, createdAt: m.createdAt, fromOffice: m.fromOffice, author: names.get(m.authorUserId) ?? 'Former member', mine: m.authorUserId === ctx.userId })),
  };
}

export async function ask(ctx: OrgContext, input: z.infer<typeof askBody>, req: Request) {
  if (!isStudent(ctx)) throw forbidden('Only students can ask the placement office');
  let about = '';
  if (input.driveId) {
    const d = await prisma.placementDrive.findFirst({ where: { id: input.driveId, organizationId: ctx.organizationId, deletedAt: null, status: { in: VISIBLE_DRIVES } }, select: { title: true, company: { select: { name: true } } } });
    if (!d) throw badRequest('Unknown drive');
    about = ` about ${d.company.name}`;
  }
  if ((await prisma.officeQuestion.count({ where: { membershipId: ctx.membershipId, status: 'WAITING' } })) >= MAX_WAITING) throw conflict(`You have ${MAX_WAITING} questions waiting already. Add to one of those instead.`);
  const staff = await staffCovering(ctx.organizationId, ANSWER, ctx.membershipId);
  const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
  return prisma.$transaction(async (tx) => {
    const q = await tx.officeQuestion.create({ data: { organizationId: ctx.organizationId, membershipId: ctx.membershipId, driveId: input.driveId ?? null, messages: { create: { authorUserId: ctx.userId, fromOffice: false, body: input.body } } } });
    await notify({ userIds: staff, organizationId: ctx.organizationId, type: 'question.asked', title: `${me.fullName} asked a question${about}`, body: input.body.slice(0, 160), link: linkTo(ctx, q.id) }, tx);
    await audit({ action: 'office_question.asked', entityType: 'OfficeQuestion', entityId: q.id, organizationId: ctx.organizationId, metadata: { driveId: input.driveId ?? null }, req }, tx);
    return { id: q.id };
  });
}

export async function reply(ctx: OrgContext, id: string, body: string, req: Request) {
  const { q, office } = await load(ctx, id);
  if ((await prisma.officeQuestionMessage.count({ where: { questionId: id } })) >= MAX_MESSAGES) throw conflict('This conversation is full. Start a new question.');
  // A follow-up goes to whoever has been answering; if they have left or lost access, to everyone who can.
  let to = [q.membership.userId];
  if (!office) {
    const able = await staffCovering(ctx.organizationId, ANSWER, q.membershipId);
    const answered = new Set((await prisma.officeQuestionMessage.findMany({ where: { questionId: id, fromOffice: true }, distinct: ['authorUserId'], select: { authorUserId: true } })).map((m) => m.authorUserId));
    const known = able.filter((u) => answered.has(u));
    to = known.length ? known : able;
  }
  await prisma.$transaction(async (tx) => {
    await tx.officeQuestionMessage.create({ data: { questionId: id, authorUserId: ctx.userId, fromOffice: office, body } });
    await tx.officeQuestion.update({ where: { id }, data: { status: office ? 'ANSWERED' : 'WAITING', lastMessageAt: new Date() } });
    await notify({ userIds: to, organizationId: ctx.organizationId, type: office ? 'question.answered' : 'question.followup', title: office ? 'The placement office answered your question' : `${q.membership.user.fullName} replied to a question`, body: body.slice(0, 160), link: linkTo(ctx, id), severity: office ? 'SUCCESS' : 'INFO' }, tx);
    if (office) await audit({ action: 'office_question.answered', entityType: 'OfficeQuestion', entityId: id, organizationId: ctx.organizationId, req }, tx);
  });
}

export async function close(ctx: OrgContext, id: string, req: Request) {
  const { office } = await load(ctx, id);
  await prisma.officeQuestion.update({ where: { id }, data: { status: 'CLOSED' } });
  await audit({ action: 'office_question.closed', entityType: 'OfficeQuestion', entityId: id, organizationId: ctx.organizationId, metadata: { byOffice: office }, req });
}

export async function publish(ctx: OrgContext, id: string, input: z.infer<typeof publishBody> | null, req: Request) {
  const { q, office } = await load(ctx, id);
  if (!office) throw forbidden('Only the placement office can publish an answer');
  if (input) {
    const text = `${input.question}\n${input.answer}`.toLowerCase();
    const who = [q.membership.user.fullName, q.membership.studentId].filter((x): x is string => Boolean(x && x.length >= 3));
    if (who.some((x) => text.includes(x.toLowerCase()))) throw badRequest('Take the student’s name or roll number out before publishing');
  }
  await prisma.officeQuestion.update({ where: { id }, data: input ? { publishedQuestion: input.question, publishedAnswer: input.answer, publishedAt: q.publishedAt ?? new Date() } : { publishedQuestion: null, publishedAnswer: null, publishedAt: null } });
  await audit({ action: input ? 'office_question.published' : 'office_question.unpublished', entityType: 'OfficeQuestion', entityId: id, organizationId: ctx.organizationId, req });
}
