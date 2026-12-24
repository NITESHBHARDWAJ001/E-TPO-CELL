/**
 * Interview experiences: what students and graduates remember of a company's process, checked by staff before anyone else
 * sees it, next to what the college's own records say about that company's past drives.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';

const round = z.object({ name: z.string().trim().min(2).max(80), questions: z.array(z.string().trim().min(3).max(400)).max(15).default([]), notes: z.string().trim().max(1500).nullish() });
export const experienceBody = z.object({
  companyId: z.string().min(10).max(40),
  role: z.string().trim().min(2).max(120),
  year: z.number().int().min(2000).max(2100),
  rounds: z.array(round).min(1, 'Add at least one round').max(8),
  outcome: z.enum(['SELECTED', 'NOT_SELECTED', 'WAITING']),
  difficulty: z.number().int().min(1).max(5),
  advice: z.string().trim().max(2000).nullish(),
  anonymous: z.boolean().default(false),
});
export const reviewBody = z.object({ decision: z.enum(['PUBLISH', 'REJECT']), note: z.string().trim().max(500).nullish() }).refine((v) => v.decision === 'PUBLISH' || (v.note && v.note.length >= 5), { message: 'Tell the writer what to change', path: ['note'] });
export const listQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20), companyId: z.string().max(40).optional(), view: z.enum(['published', 'mine', 'waiting']).default('published') });

const canReview = (ctx: OrgContext) => ctx.userType === 'ORGANIZATION_STAFF' && (ctx.permissions.has('placement.drive.create') || ctx.permissions.has('preparation.program.create'));
function assertReader(ctx: OrgContext) {
  if (!ctx.permissions.has('placement.drive.read') && !ctx.permissions.has('alumni.read')) throw forbidden();
}

const include = { company: { select: { id: true, name: true } }, membership: { select: { user: { select: { fullName: true } }, batch: { select: { graduationYear: true } }, department: { select: { code: true } } } } } satisfies Prisma.InterviewExperienceInclude;
type Full = Prisma.InterviewExperienceGetPayload<{ include: typeof include }>;

function view(ctx: OrgContext, e: Full) {
  const mine = e.membershipId === ctx.membershipId;
  const { membership, membershipId: _m, reviewedById: _r, organizationId: _o, ...rest } = e;
  // Staff see the name even on anonymous entries, because they answer for what is published.
  const showName = !e.anonymous || mine || canReview(ctx);
  return { ...rest, reviewNote: mine || canReview(ctx) ? e.reviewNote : null, mine, author: showName ? { name: membership.user.fullName, department: membership.department?.code ?? null, graduationYear: membership.batch?.graduationYear ?? null } : null };
}

export async function list(ctx: OrgContext, q: z.infer<typeof listQuery>) {
  assertReader(ctx);
  if (q.view === 'waiting' && !canReview(ctx)) throw forbidden();
  const where: Prisma.InterviewExperienceWhereInput = { organizationId: ctx.organizationId, ...(q.companyId ? { companyId: q.companyId } : {}), ...(q.view === 'mine' ? { membershipId: ctx.membershipId } : { status: q.view === 'waiting' ? 'PENDING' : 'PUBLISHED' }) };
  const [rows, total, waiting] = await Promise.all([
    prisma.interviewExperience.findMany({ where, include, orderBy: q.view === 'waiting' ? { createdAt: 'asc' } : [{ year: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.interviewExperience.count({ where }),
    canReview(ctx) ? prisma.interviewExperience.count({ where: { organizationId: ctx.organizationId, status: 'PENDING' } }) : 0,
  ]);
  return { ...paged(rows.map((r) => view(ctx, r)), total, q), canReview: canReview(ctx), canWrite: ctx.userType === 'STUDENT_ALUMNI', waiting };
}

/** Companies the college has worked with, with how much there is to read about each. */
export async function companies(ctx: OrgContext, q: string | undefined) {
  assertReader(ctx);
  const rows = await prisma.company.findMany({
    where: { organizationId: ctx.organizationId, deletedAt: null, ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}), OR: [{ drives: { some: { deletedAt: null, status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } } } }, { experiences: { some: { status: 'PUBLISHED' } } }] },
    select: { id: true, name: true, industry: true, _count: { select: { drives: { where: { deletedAt: null, status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } } }, experiences: { where: { status: 'PUBLISHED' } } } } },
    orderBy: { name: 'asc' }, take: 300,
  });
  return { items: rows.map((c) => ({ id: c.id, name: c.name, industry: c.industry, drives: c._count.drives, experiences: c._count.experiences })).sort((a, b) => b.experiences - a.experiences || a.name.localeCompare(b.name)) };
}

/** What this company usually does here: rounds, skills and pay from past drives, plus averages from the experiences. */
export async function companyBrief(ctx: OrgContext, companyId: string) {
  assertReader(ctx);
  const c = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true, industry: true, website: true, description: true } });
  if (!c) throw notFound('Company');
  const [drives, stats, questions] = await Promise.all([
    prisma.placementDrive.findMany({ where: { companyId, organizationId: ctx.organizationId, deletedAt: null, status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] } }, orderBy: { publishedAt: 'desc' }, take: 10, select: { id: true, title: true, publishedAt: true, employmentType: true, ctcMinLpa: true, ctcMaxLpa: true, requiredSkills: true, stages: { orderBy: { position: 'asc' }, select: { name: true, kind: true } } } }),
    prisma.interviewExperience.aggregate({ where: { companyId, organizationId: ctx.organizationId, status: 'PUBLISHED' }, _count: { _all: true }, _avg: { difficulty: true } }),
    prisma.interviewExperience.findMany({ where: { companyId, organizationId: ctx.organizationId, status: 'PUBLISHED' }, select: { year: true, rounds: true }, orderBy: { year: 'desc' }, take: 60 }),
  ]);
  const skills = new Map<string, { name: string; drives: number }>();
  for (const d of drives) for (const s of new Set(d.requiredSkills)) { const e = skills.get(s.toLowerCase()) ?? { name: s, drives: 0 }; e.drives++; skills.set(s.toLowerCase(), e); }
  return {
    company: c, drives, experiences: stats._count._all, averageDifficulty: stats._avg.difficulty != null ? Math.round(stats._avg.difficulty * 10) / 10 : null,
    skills: [...skills.values()].sort((a, b) => b.drives - a.drives).slice(0, 12),
    questions: questions.flatMap((e) => (e.rounds as { name: string; questions: string[] }[]).flatMap((r) => r.questions.map((q) => ({ question: q, round: r.name, year: e.year })))).slice(0, 100),
  };
}

export async function save(ctx: OrgContext, id: string | null, body: z.infer<typeof experienceBody>, req: Request) {
  if (ctx.userType !== 'STUDENT_ALUMNI') throw forbidden('Experiences are written by students and graduates');
  assertReader(ctx);
  if (body.year > new Date().getFullYear() + 1) throw badRequest('Check the year');
  if (!(await prisma.company.findFirst({ where: { id: body.companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true } }))) throw badRequest('Unknown company');
  const data = { ...body, advice: body.advice || null, rounds: body.rounds as unknown as Prisma.InputJsonValue, status: 'PENDING', reviewNote: null, reviewedAt: null, reviewedById: null };
  if (id) {
    const moved = await prisma.interviewExperience.updateMany({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId }, data });
    if (!moved.count) throw notFound('Experience');
    return { id };
  }
  if ((await prisma.interviewExperience.count({ where: { membershipId: ctx.membershipId, status: 'PENDING' } })) >= 5) throw conflict('Five of your experiences are still being checked. Wait for those first.');
  const e = await prisma.interviewExperience.create({ data: { ...data, organizationId: ctx.organizationId, membershipId: ctx.membershipId } });
  await audit({ action: 'experience.submitted', entityType: 'InterviewExperience', entityId: e.id, organizationId: ctx.organizationId, req });
  return { id: e.id };
}

export async function remove(ctx: OrgContext, id: string, req: Request) {
  const e = await prisma.interviewExperience.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!e || (e.membershipId !== ctx.membershipId && !canReview(ctx))) throw notFound('Experience');
  await prisma.interviewExperience.delete({ where: { id } });
  await audit({ action: 'experience.deleted', entityType: 'InterviewExperience', entityId: id, organizationId: ctx.organizationId, metadata: { own: e.membershipId === ctx.membershipId }, req });
}

export async function review(ctx: OrgContext, id: string, body: z.infer<typeof reviewBody>, req: Request) {
  if (!canReview(ctx)) throw forbidden();
  const e = await prisma.interviewExperience.findFirst({ where: { id, organizationId: ctx.organizationId }, include });
  if (!e) throw notFound('Experience');
  const status = body.decision === 'PUBLISH' ? 'PUBLISHED' : 'REJECTED';
  if (e.status === status) throw conflict('That is already done');
  const author = await prisma.organizationMembership.findUniqueOrThrow({ where: { id: e.membershipId }, select: { userId: true } });
  await prisma.$transaction(async (tx) => {
    // The version that was read is the version that is published, even if the writer saves again meanwhile.
    const moved = await tx.interviewExperience.updateMany({ where: { id, updatedAt: e.updatedAt }, data: { status, reviewNote: body.note ?? null, reviewedAt: new Date(), reviewedById: ctx.userId } });
    if (!moved.count) throw conflict('The writer changed this just now. Read it again.');
    await notify({ userIds: [author.userId], organizationId: ctx.organizationId, type: 'experience.reviewed', title: status === 'PUBLISHED' ? `Your ${e.company.name} experience is published` : `Your ${e.company.name} experience needs changes`, body: body.note ?? (status === 'PUBLISHED' ? 'Thank you. Juniors can read it now.' : undefined), link: `/app/org/${ctx.organizationId}/experiences?view=mine`, severity: status === 'PUBLISHED' ? 'SUCCESS' : 'WARNING' }, tx);
    await audit({ action: `experience.${status.toLowerCase()}`, entityType: 'InterviewExperience', entityId: id, organizationId: ctx.organizationId, req }, tx);
  });
}
