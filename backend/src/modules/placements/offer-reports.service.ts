/**
 * Off-campus offers reported by students. The student gives the details and the letter; staff check them, match the
 * employer to a company record, and only then does it become an offer that counts in any figure.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile, storeFile } from '../../services/storage/index.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { staffCovering } from '../../rbac/staff.js';
import { createCompany, findDuplicates } from '../companies/companies.service.js';
import { bondFields, bondOrder, bondOrderMessage, pickBond } from './bond.js';
import { assertStaff } from './drives.service.js';
import { createOffer } from './offers.service.js';

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
export const reportBody = z
  .object({
    companyName: z.string().trim().min(2).max(160),
    title: z.string().trim().min(2).max(160),
    kind: z.enum(['JOB', 'INTERNSHIP']),
    ctcLpa: z.number().min(0).max(1000).nullable().optional(),
    stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
    location: text(120),
    joiningDate: z.coerce.date().nullable().optional(),
    ...bondFields,
  })
  .refine(bondOrder, bondOrderMessage)
  .refine((v) => (v.kind === 'JOB' ? v.ctcLpa != null : v.stipendMonthly != null || v.ctcLpa != null), { message: 'Enter the pay shown in the letter', path: ['ctcLpa'] });
export const reportReviewBody = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    /** The version that was read, so a letter swapped at the last second is never approved unseen. */
    seen: z.coerce.date(),
    companyId: z.string().min(10).max(40).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine((v) => v.decision === 'APPROVE' || (v.note && v.note.length >= 5), { message: 'Tell the student what is wrong', path: ['note'] });
export const reportListQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20), status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') });

type Body = z.infer<typeof reportBody>;
const data = (b: Body) => ({ companyName: b.companyName, title: b.title, kind: b.kind, ctcLpa: b.ctcLpa ?? null, stipendMonthly: b.stipendMonthly ?? null, location: b.location ?? null, joiningDate: b.joiningDate ?? null, ...pickBond(b) });

// ───────────────────────── Student ─────────────────────────

function assertStudent(ctx: OrgContext) {
  if (ctx.userType !== 'STUDENT_ALUMNI') throw forbidden('Only students report their own offers');
}

async function own(ctx: OrgContext, id: string) {
  assertStudent(ctx);
  const r = await prisma.offerReport.findFirst({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId } });
  if (!r) throw notFound('Offer');
  if (r.status === 'APPROVED') throw conflict('This offer is already recorded. Talk to the placement office to change it.');
  return r;
}

export async function myReports(ctx: OrgContext) {
  assertStudent(ctx);
  const rows = await prisma.offerReport.findMany({ where: { organizationId: ctx.organizationId, membershipId: ctx.membershipId, status: { not: 'APPROVED' } }, orderBy: { createdAt: 'desc' } });
  return rows.map(({ reviewedById: _r, organizationId: _o, membershipId: _m, ...r }) => r);
}

export async function createReport(ctx: OrgContext, body: Body, req: Request) {
  assertStudent(ctx);
  if ((await prisma.offerReport.count({ where: { membershipId: ctx.membershipId, status: { not: 'APPROVED' } } })) >= 5) throw conflict('You already have five offers waiting. Finish or remove one first.');
  const r = await prisma.offerReport.create({ data: { ...data(body), organizationId: ctx.organizationId, membershipId: ctx.membershipId } });
  await audit({ action: 'offer_report.created', entityType: 'OfferReport', entityId: r.id, organizationId: ctx.organizationId, req });
  return { id: r.id };
}

async function tellStaff(ctx: OrgContext, r: { companyName: string }) {
  const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
  await notify({ userIds: await staffCovering(ctx.organizationId, 'placement.offer.manage', ctx.membershipId), organizationId: ctx.organizationId, type: 'offer.reported', title: `${me.fullName} reported an offer from ${r.companyName}`, body: 'Check the letter and record it.', link: `/app/org/${ctx.organizationId}/offers?view=reported` });
}

/** Any change puts it back in the queue, because staff approve what they read. */
export async function updateReport(ctx: OrgContext, id: string, body: Body, req: Request) {
  const r = await own(ctx, id);
  const status = r.letterFileId ? 'PENDING' : 'NEEDS_LETTER';
  const moved = await prisma.offerReport.updateMany({ where: { id, status: { not: 'APPROVED' } }, data: { ...data(body), status, reviewNote: null } });
  if (!moved.count) throw conflict('This offer has just been recorded');
  if (status === 'PENDING' && r.status === 'REJECTED') await tellStaff(ctx, body);
  await audit({ action: 'offer_report.updated', entityType: 'OfferReport', entityId: id, organizationId: ctx.organizationId, req });
}

export async function uploadReportLetter(ctx: OrgContext, id: string, pdf: Buffer, name: string | undefined, req: Request) {
  const r = await own(ctx, id);
  const old = await prisma.$transaction(async (tx) => {
    // The row is locked first, so the letter can't change under an approval that is going through.
    await tx.$queryRaw`SELECT id FROM "OfferReport" WHERE id = ${id} FOR UPDATE`;
    const now = await tx.offerReport.findUnique({ where: { id }, select: { status: true, letterFileId: true } });
    if (!now || now.status === 'APPROVED') throw conflict('This offer has just been recorded');
    const file = await storeFile(tx, { organizationId: ctx.organizationId, ownerUserId: ctx.userId, purpose: 'OFFER_LETTER', originalName: name, data: pdf });
    await tx.offerReport.update({ where: { id }, data: { letterFileId: file.id, status: 'PENDING', reviewNote: null } });
    await audit({ action: 'offer_report.letter_uploaded', entityType: 'OfferReport', entityId: id, organizationId: ctx.organizationId, metadata: { fileId: file.id }, req }, tx);
    return now.letterFileId;
  });
  if (old) await deleteStoredFile(old);
  if (r.status !== 'PENDING') await tellStaff(ctx, r);
}

export async function removeReport(ctx: OrgContext, id: string, req: Request) {
  const r = await own(ctx, id);
  const gone = await prisma.offerReport.deleteMany({ where: { id, status: { not: 'APPROVED' } } });
  if (!gone.count) throw conflict('This offer has just been recorded');
  if (r.letterFileId) await deleteStoredFile(r.letterFileId);
  await audit({ action: 'offer_report.removed', entityType: 'OfferReport', entityId: id, organizationId: ctx.organizationId, req });
}

// ───────────────────────── Staff ─────────────────────────

function staffWhere(ctx: OrgContext): Prisma.OfferReportWhereInput {
  assertStaff(ctx);
  const scope = membershipScopeWhere(ctx, 'placement.offer.manage');
  if (!scope) throw forbidden();
  return { organizationId: ctx.organizationId, membership: scope };
}

export async function listReports(ctx: OrgContext, q: z.infer<typeof reportListQuery>) {
  const base = staffWhere(ctx);
  const where = { ...base, status: q.status };
  const [rows, total, waiting] = await Promise.all([
    prisma.offerReport.findMany({ where, orderBy: { createdAt: q.status === 'PENDING' ? 'asc' : 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { membership: { select: { studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } } } } } }),
    prisma.offerReport.count({ where }),
    prisma.offerReport.count({ where: { ...base, status: 'PENDING' } }),
  ]);
  // Offers the student already has, so the same one isn't recorded twice.
  const held = rows.length ? await prisma.offer.findMany({ where: { membershipId: { in: rows.map((r) => r.membershipId) }, status: { in: ['EXTENDED', 'ACCEPTED', 'JOINED'] } }, select: { membershipId: true, title: true, status: true, company: { select: { name: true } } } }) : [];
  const items = await Promise.all(
    rows.map(async ({ membership, membershipId, organizationId: _o, reviewedById: _r, ...r }) => ({
      ...r,
      student: { name: membership.user.fullName, studentId: membership.studentId, department: membership.department?.code ?? null },
      holds: held.filter((h) => h.membershipId === membershipId).map((h) => ({ company: h.company.name, title: h.title, status: h.status })),
      matches: r.status === 'PENDING' ? (await findDuplicates(ctx, r.companyName)).map((d) => ({ id: d.id, name: d.name, exact: d.reason === 'SAME_NAME' })) : [],
    })),
  );
  return { ...paged(items, total, q), waiting, canAddCompany: ctx.permissions.has('company.create') };
}

export async function reviewReport(ctx: OrgContext, id: string, input: z.infer<typeof reportReviewBody>, req: Request) {
  const r = await prisma.offerReport.findFirst({ where: { ...staffWhere(ctx), id }, include: { membership: { select: { userId: true } } } });
  if (!r) throw notFound('Offer');
  if (r.status !== 'PENDING') throw conflict('This offer is not waiting to be checked');
  const claim = (status: string) => prisma.offerReport.updateMany({ where: { id, status: 'PENDING', updatedAt: input.seen }, data: { status, reviewNote: input.note ?? null, reviewedById: ctx.userId, reviewedAt: new Date() } });
  const stale = () => conflict('The student changed this just now. Read it again.');

  if (input.decision === 'REJECT') {
    if (!(await claim('REJECTED')).count) throw stale();
    await notify({ userIds: [r.membership.userId], organizationId: ctx.organizationId, type: 'offer.report_returned', title: `Your ${r.companyName} offer needs a change`, body: input.note!, link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'WARNING' });
    await audit({ action: 'offer_report.rejected', entityType: 'OfferReport', entityId: id, organizationId: ctx.organizationId, req });
    return { offerId: null };
  }

  if (input.companyId && !(await prisma.company.findFirst({ where: { id: input.companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true } }))) throw badRequest('Unknown company');
  const same = input.companyId ? null : (await findDuplicates(ctx, r.companyName)).find((d) => d.reason === 'SAME_NAME');
  if (!input.companyId && !same && !ctx.permissions.has('company.create')) throw forbidden('This company is not on your list yet. Ask someone who can add companies, or choose an existing one.');
  // Claim before writing anything, so two people can't record the same offer.
  if (!(await claim('APPROVED')).count) throw stale();
  let offerId: string;
  try {
    const companyId = input.companyId ?? same?.id ?? (await createCompany(ctx, { name: r.companyName, confirmDuplicate: false, source: { kind: 'MANUAL', detail: 'Off-campus offer reported by a student' } }, req)).id;
    offerId = (await createOffer(ctx, { membershipId: r.membershipId, companyId, title: r.title, kind: r.kind as 'JOB' | 'INTERNSHIP', ctcLpa: r.ctcLpa, stipendMonthly: r.stipendMonthly, location: r.location, joiningDate: r.joiningDate, ...pickBond(r), isOffCampus: true, replyBy: null }, req)).id;
  } catch (e) {
    await prisma.offerReport.update({ where: { id }, data: { status: 'PENDING', reviewedById: null, reviewedAt: null } });
    throw e;
  }
  await prisma.$transaction([
    prisma.offer.update({ where: { id: offerId }, data: { offerLetterFileId: r.letterFileId } }),
    prisma.offerReport.update({ where: { id }, data: { offerId, letterFileId: null } }),
  ]);
  await audit({ action: 'offer_report.approved', entityType: 'OfferReport', entityId: id, organizationId: ctx.organizationId, metadata: { offerId }, req });
  return { offerId };
}
