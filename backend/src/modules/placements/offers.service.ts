/**
 * Offers. A student may hold several; reports keep "total offers" and "unique placed students"
 * apart. Offer letters are PRIVATE files downloadable only by the student and in-scope staff.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile, storeFile } from '../../services/storage/index.js';
import { can, membershipAttrs, membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { assertStaff } from './drives.service.js';
import type { offerBody, offerListQuery, offerUpdateBody } from './placements.schemas.js';

const offerInclude = {
  company: { select: { id: true, name: true } },
  drive: { select: { id: true, title: true } },
  membership: { select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
  offerLetter: { select: { id: true, originalName: true, sizeBytes: true } },
} satisfies Prisma.OfferInclude;

async function scopedOffer(ctx: OrgContext, id: string) {
  const scope = membershipScopeWhere(ctx, 'placement.offer.manage');
  if (!scope) throw forbidden();
  const o = await prisma.offer.findFirst({ where: { id, organizationId: ctx.organizationId, membership: scope }, include: { membership: { select: { userId: true } }, company: { select: { name: true } } } });
  if (!o) throw notFound('Offer');
  return o;
}

export async function createOffer(ctx: OrgContext, input: z.infer<typeof offerBody>, req: Request) {
  assertStaff(ctx);
  const attrs = await membershipAttrs(ctx.organizationId, input.membershipId);
  if (attrs.userType !== 'STUDENT_ALUMNI') throw badRequest('Offers can only be recorded for students');
  if (!can(ctx, 'placement.offer.manage', attrs)) throw forbidden('This student is outside your scope');

  let companyId = input.companyId ?? null;
  let applicationId: string | null = null;
  if (input.driveId) {
    const d = await prisma.placementDrive.findFirst({ where: { id: input.driveId, organizationId: ctx.organizationId, deletedAt: null } });
    if (!d) throw badRequest('Unknown drive');
    if (companyId && companyId !== d.companyId) throw badRequest('The drive belongs to a different company');
    companyId = d.companyId;
    const app = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId: d.id, membershipId: input.membershipId } } });
    if (!app || app.status !== 'SELECTED') throw conflict('Only students selected in this drive can receive an offer through it. Publish the final round first.');
    const existing = await prisma.offer.findFirst({ where: { applicationId: app.id, status: { not: 'REVOKED' } } });
    if (existing) throw conflict('This student already has an offer recorded for this drive');
    applicationId = app.id;
  }
  if (!companyId) throw badRequest('Choose the company making the offer');
  const company = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true } });
  if (!company) throw badRequest('Unknown company');
  if (!input.driveId && !input.isOffCampus) throw badRequest('Offers without a drive must be marked as off-campus');

  const offer = await prisma.$transaction(async (tx) => {
    const o = await tx.offer.create({
      data: {
        organizationId: ctx.organizationId,
        membershipId: input.membershipId,
        companyId: company.id,
        driveId: input.driveId ?? null,
        applicationId,
        title: input.title,
        ctcLpa: input.ctcLpa ?? null,
        stipendMonthly: input.stipendMonthly ?? null,
        location: input.location ?? null,
        joiningDate: input.joiningDate ?? null,
        isOffCampus: input.isOffCampus,
        notes: input.notes ?? null,
        createdById: ctx.userId,
      },
    });
    await tx.companyActivity.create({ data: { organizationId: ctx.organizationId, companyId: company.id, kind: 'DRIVE', summary: `Offer recorded: ${input.title}`, actorMembershipId: ctx.membershipId, metadata: { offerId: o.id } } });
    await audit({ action: 'offer.created', entityType: 'Offer', entityId: o.id, organizationId: ctx.organizationId, metadata: { membershipId: input.membershipId, companyId: company.id, ctcLpa: input.ctcLpa ?? null }, req }, tx);
    await notify({ userIds: [attrs.ownerUserId!], organizationId: ctx.organizationId, type: 'offer.extended', title: `You have an offer from ${company.name}`, body: input.title, link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'SUCCESS' }, tx);
    return o;
  });
  return { id: offer.id };
}

export async function updateOffer(ctx: OrgContext, id: string, input: z.infer<typeof offerUpdateBody>, req: Request) {
  assertStaff(ctx);
  const o = await scopedOffer(ctx, id);
  const data: Prisma.OfferUpdateInput = { ...input };
  if (input.status && input.status !== o.status) {
    const allowed: Record<string, string[]> = { REVOKED: ['EXTENDED', 'ACCEPTED'], JOINED: ['ACCEPTED'], EXTENDED: ['REVOKED'] };
    if (!allowed[input.status]!.includes(o.status)) throw conflict(`An offer that is ${o.status.toLowerCase()} can’t be marked ${input.status.toLowerCase()}`);
    if (input.status === 'JOINED') data.joinedAt = new Date();
  }
  await prisma.$transaction(async (tx) => {
    await tx.offer.update({ where: { id }, data });
    await audit({ action: 'offer.updated', entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, metadata: { fields: Object.keys(input), status: input.status ?? null }, req }, tx);
    if (input.status === 'REVOKED') {
      await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'offer.revoked', title: `Your ${o.company.name} offer was withdrawn`, link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'WARNING' }, tx);
    }
  });
}

export async function uploadOfferLetter(ctx: OrgContext, id: string, data: Buffer, name: string | undefined, req: Request) {
  assertStaff(ctx);
  const o = await scopedOffer(ctx, id);
  const previous = o.offerLetterFileId;
  await prisma.$transaction(async (tx) => {
    const file = await storeFile(tx, { organizationId: ctx.organizationId, ownerUserId: o.membership.userId, purpose: 'OFFER_LETTER', originalName: name, data });
    await tx.offer.update({ where: { id }, data: { offerLetterFileId: file.id } });
    await audit({ action: 'offer.letter_uploaded', entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, metadata: { fileId: file.id }, req }, tx);
    await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'offer.letter', title: `Your ${o.company.name} offer letter is available`, link: `/app/org/${ctx.organizationId}/my-offers` }, tx);
  });
  if (previous) await deleteStoredFile(previous);
}

export async function listOffers(ctx: OrgContext, q: z.infer<typeof offerListQuery>) {
  assertStaff(ctx);
  const scope = membershipScopeWhere(ctx, 'placement.offer.manage') ?? membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  const mWhere: Prisma.OrganizationMembershipWhereInput[] = [scope];
  if (q.departmentId) mWhere.push({ departmentId: q.departmentId });
  if (q.batchId) mWhere.push({ batchId: q.batchId });
  if (q.q) mWhere.push({ OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { studentId: { contains: q.q, mode: 'insensitive' } }] });
  const where: Prisma.OfferWhereInput = {
    organizationId: ctx.organizationId,
    membership: { AND: mWhere },
    ...(q.status ? { status: q.status } : {}),
    ...(q.companyId ? { companyId: q.companyId } : {}),
    ...(q.driveId ? { driveId: q.driveId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.offer.findMany({ where, include: offerInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.offer.count({ where }),
  ]);
  return paged(rows, total, q);
}

export async function myOffers(ctx: OrgContext) {
  return prisma.offer.findMany({ where: { organizationId: ctx.organizationId, membershipId: ctx.membershipId }, include: offerInclude, orderBy: { createdAt: 'desc' } });
}

export async function respondToOffer(ctx: OrgContext, id: string, decision: 'ACCEPT' | 'DECLINE', req: Request) {
  const o = await prisma.offer.findFirst({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId }, include: { company: { select: { name: true } } } });
  if (!o) throw notFound('Offer');
  if (o.status !== 'EXTENDED') throw conflict('You have already responded to this offer');
  await prisma.$transaction(async (tx) => {
    await tx.offer.update({ where: { id }, data: { status: decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() } });
    await audit({ action: `offer.${decision === 'ACCEPT' ? 'accepted' : 'declined'}`, entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, req }, tx);
    if (o.createdById) {
      await notify({ userIds: [o.createdById], organizationId: ctx.organizationId, type: 'offer.response', title: `A student ${decision === 'ACCEPT' ? 'accepted' : 'declined'} their ${o.company.name} offer`, link: `/app/org/${ctx.organizationId}/offers` }, tx);
    }
  });
}

/** Called by the shared file-download route for OFFER_LETTER files. */
export async function canDownloadOfferLetter(ctx: OrgContext, fileId: string) {
  const o = await prisma.offer.findFirst({ where: { offerLetterFileId: fileId, organizationId: ctx.organizationId }, select: { membershipId: true } });
  if (!o) return false;
  if (o.membershipId === ctx.membershipId) return true;
  const attrs = await membershipAttrs(ctx.organizationId, o.membershipId);
  return can(ctx, 'placement.offer.manage', attrs) || can(ctx, 'placement.application.read', attrs);
}
