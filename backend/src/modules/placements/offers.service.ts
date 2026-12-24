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
import { acceptanceEffect, closeOthers, restoreApplications } from './offer-rules.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import { randomToken } from '../../lib/crypto.js';
import { bondBinds, bondChanged, bondKey, BOND_KEYS, bondOrder, bondOrderMessage, bondStated, pickBond, type Bond } from './bond.js';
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
  let driveType: string | null = null;
  let bond: Bond = pickBond(input);
  if (input.driveId) {
    const d = await prisma.placementDrive.findFirst({ where: { id: input.driveId, organizationId: ctx.organizationId, deletedAt: null } });
    if (!d) throw badRequest('Unknown drive');
    if (companyId && companyId !== d.companyId) throw badRequest('The drive belongs to a different company');
    companyId = d.companyId;
    driveType = d.employmentType;
    // What the company told students in the drive carries over unless this offer says otherwise.
    if (!bondStated(input)) bond = pickBond(d);
    const app = await prisma.driveApplication.findUnique({ where: { driveId_membershipId: { driveId: d.id, membershipId: input.membershipId } } });
    if (!app || app.status !== 'SELECTED') throw conflict('Only students selected in this drive can receive an offer through it. Publish the final round first.');
    const existing = await prisma.offer.findFirst({ where: { applicationId: app.id, status: { notIn: ['REVOKED', 'DECLINED', 'EXPIRED'] } } });
    if (existing) throw conflict('This student already has an offer recorded for this drive');
    applicationId = app.id;
  }
  if (!companyId) throw badRequest('Choose the company making the offer');
  const company = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true } });
  if (!company) throw badRequest('Unknown company');
  if (!input.driveId && !input.isOffCampus) throw badRequest('Offers without a drive must be marked as off-campus');

  const kind = input.kind ?? (driveType === 'INTERNSHIP' || (driveType === 'INTERNSHIP_PPO' && input.ctcLpa == null) || (!driveType && input.ctcLpa == null && input.stipendMonthly != null) ? 'INTERNSHIP' : 'JOB');
  const policy = await prisma.placementPolicy.findUnique({ where: { organizationId: ctx.organizationId }, select: { offerReplyDays: true } });
  const replyBy = input.replyBy !== undefined ? input.replyBy : policy?.offerReplyDays ? new Date(Date.now() + policy.offerReplyDays * 86_400_000) : null;
  if (replyBy && replyBy <= new Date()) throw badRequest('The reply date has to be in the future');
  const zone = await orgZone(ctx.organizationId);

  const offer = await prisma.$transaction(async (tx) => {
    const o = await tx.offer.create({
      data: {
        organizationId: ctx.organizationId,
        membershipId: input.membershipId,
        companyId: company.id,
        driveId: input.driveId ?? null,
        applicationId,
        title: input.title,
        kind,
        replyBy,
        ctcLpa: input.ctcLpa ?? null,
        stipendMonthly: input.stipendMonthly ?? null,
        location: input.location ?? null,
        joiningDate: input.joiningDate ?? null,
        isOffCampus: input.isOffCampus,
        notes: input.notes ?? null,
        ...bond,
        createdById: ctx.userId,
      },
    });
    await tx.companyActivity.create({ data: { organizationId: ctx.organizationId, companyId: company.id, kind: 'DRIVE', summary: `Offer recorded: ${input.title}`, actorMembershipId: ctx.membershipId, metadata: { offerId: o.id } } });
    await audit({ action: 'offer.created', entityType: 'Offer', entityId: o.id, organizationId: ctx.organizationId, metadata: { membershipId: input.membershipId, companyId: company.id, ctcLpa: input.ctcLpa ?? null }, req }, tx);
    await notify({ userIds: [attrs.ownerUserId!], organizationId: ctx.organizationId, type: 'offer.extended', title: `You have an offer from ${company.name}`, body: `${input.title}${replyBy ? `. Answer by ${formatInZone(replyBy, zone)}` : ''}`, link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'SUCCESS' }, tx);
    return o;
  });
  return { id: offer.id };
}

export async function updateOffer(ctx: OrgContext, id: string, input: z.infer<typeof offerUpdateBody>, req: Request) {
  assertStaff(ctx);
  const o = await scopedOffer(ctx, id);
  const data: Prisma.OfferUpdateInput = { ...input };
  if (input.replyBy && input.replyBy <= new Date()) throw badRequest('The reply date has to be in the future');
  if (input.status && input.status !== o.status) {
    const allowed: Record<string, string[]> = { REVOKED: ['EXTENDED', 'ACCEPTED'], JOINED: ['ACCEPTED'], EXTENDED: ['REVOKED', 'DECLINED', 'EXPIRED'] };
    if (!allowed[input.status]!.includes(o.status)) throw conflict(`An offer that is ${o.status.toLowerCase()} can’t be marked ${input.status.toLowerCase()}`);
    if (input.status === 'JOINED') data.joinedAt = new Date();
    if (input.status === 'EXTENDED') {
      const replyBy = input.replyBy !== undefined ? input.replyBy : o.replyBy;
      if (replyBy && replyBy <= new Date()) throw badRequest('Set a new reply date to reopen this offer');
      if (o.applicationId && (await prisma.offer.findFirst({ where: { applicationId: o.applicationId, id: { not: id }, status: { notIn: ['REVOKED', 'DECLINED', 'EXPIRED'] } } }))) throw conflict('This student already has another live offer for this drive');
      data.respondedAt = null;
      data.closedReason = null;
    }
  }
  const newBond = bondChanged(o, input);
  if (newBond && !bondOrder({ ...pickBond(o), ...Object.fromEntries(BOND_KEYS.filter((k) => input[k] !== undefined).map((k) => [k, input[k]])) })) throw badRequest(bondOrderMessage.message);
  let restored = 0;
  await prisma.$transaction(async (tx) => {
    await tx.offer.update({ where: { id }, data });
    await audit({ action: 'offer.updated', entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, metadata: { fields: Object.keys(input), status: input.status ?? null }, req }, tx);
    if (newBond && ['EXTENDED', 'ACCEPTED', 'JOINED'].includes(o.status)) {
      await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'offer.bond_changed', title: `The bond details of your ${o.company.name} offer changed`, body: o.status === 'EXTENDED' ? 'Read them before you answer.' : 'You have already accepted this offer. If this isn’t what you agreed to, tell the placement office.', link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'WARNING' }, tx);
    }
    if (input.status === 'EXTENDED') {
      await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'offer.extended', title: `Your ${o.company.name} offer is open again`, body: 'You can accept or decline it.', link: `/app/org/${ctx.organizationId}/my-offers` }, tx);
    }
    if (input.status === 'REVOKED') {
      // The student gave up other drives for this offer, so losing it puts them back in.
      if (o.status === 'ACCEPTED') {
        const back = await restoreApplications(tx, { membershipId: o.membershipId, closedReason: 'OFFER_ACCEPTED', closedNote: o.id });
        restored = back.length;
        if (restored) await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'application.reinstated', title: `You are back in ${restored} drive${restored === 1 ? '' : 's'}`, body: back.map((a) => `${a.drive.company.name}: ${a.drive.title}`).join(', ').slice(0, 400), link: `/app/org/${ctx.organizationId}/opportunities`, severity: 'SUCCESS' }, tx);
      }
      await notify({ userIds: [o.membership.userId], organizationId: ctx.organizationId, type: 'offer.revoked', title: `Your ${o.company.name} offer was withdrawn`, link: `/app/org/${ctx.organizationId}/my-offers`, severity: 'WARNING' }, tx);
    }
  });
  return { restored };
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
  const rows = await prisma.offer.findMany({ where: { organizationId: ctx.organizationId, membershipId: ctx.membershipId }, include: offerInclude, orderBy: { createdAt: 'desc' } });
  return Promise.all(
    rows.map(async ({ notes: _staffOnly, ...row }) => {
      const o = { ...row, bondKey: bondKey(row) };
      if (o.status !== 'EXTENDED') return { ...o, ifAccepted: null };
      const e = await acceptanceEffect(prisma, o);
      return {
        ...o,
        ifAccepted: {
          blockedBy: e.blockedBy?.company.name ?? null,
          offers: e.offers.map((x) => `${x.company.name}: ${x.title}`),
          applications: e.applications.map((a) => `${a.drive.company.name}: ${a.drive.title}`),
        },
      };
    }),
  );
}

/** Turns the public "is this offer genuine" link on or off. Only the student can share their own offer. */
export async function shareOffer(ctx: OrgContext, id: string, on: boolean, req: Request) {
  const o = await prisma.offer.findFirst({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId } });
  if (!o) throw notFound('Offer');
  if (on && !['EXTENDED', 'ACCEPTED', 'JOINED'].includes(o.status)) throw conflict('Only a live offer can be shared');
  const verifyCode = on ? (o.verifyCode ?? randomToken(16)) : null;
  await prisma.offer.update({ where: { id }, data: { verifyCode } });
  await audit({ action: on ? 'offer.verification_shared' : 'offer.verification_stopped', entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, req });
  return { verifyCode };
}

/** Public check. Shows what the college recorded, and no pay, contact details or letter. */
export async function verifyOffer(code: string) {
  const o = await prisma.offer.findFirst({
    where: { verifyCode: code, organization: { status: 'ACTIVE', deletedAt: null }, membership: { deletedAt: null } },
    select: { title: true, kind: true, status: true, isOffCampus: true, createdAt: true, company: { select: { name: true } }, organization: { select: { name: true, city: true } }, membership: { select: { user: { select: { fullName: true } }, department: { select: { name: true } }, batch: { select: { graduationYear: true } } } } },
  });
  if (!o) throw notFound('Offer');
  return { student: o.membership.user.fullName, department: o.membership.department?.name ?? null, graduationYear: o.membership.batch?.graduationYear ?? null, company: o.company.name, role: o.title, kind: o.kind, status: o.status, offCampus: o.isOffCampus, recordedOn: o.createdAt, college: o.organization.name, city: o.organization.city, live: ['EXTENDED', 'ACCEPTED', 'JOINED'].includes(o.status) };
}

export async function respondToOffer(ctx: OrgContext, id: string, decision: 'ACCEPT' | 'DECLINE', seenBond: string | null | undefined, req: Request) {
  const o = await prisma.offer.findFirst({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId }, include: { company: { select: { name: true } } } });
  if (!o) throw notFound('Offer');
  if (o.status === 'EXPIRED' || (o.status === 'EXTENDED' && o.replyBy && o.replyBy < new Date())) throw conflict('The reply date for this offer has passed. Talk to the placement office.');
  if (o.status !== 'EXTENDED') throw conflict('You have already responded to this offer');
  if (decision === 'ACCEPT' && bondBinds(o) && seenBond !== bondKey(o)) throw conflict('This offer has a bond, or its bond details just changed. Read them and confirm before you accept.');
  return prisma.$transaction(async (tx) => {
    // One answer at a time per student, so two offers accepted at the same moment can't both go through.
    await tx.$queryRaw`SELECT id FROM "OrganizationMembership" WHERE id = ${ctx.membershipId} FOR UPDATE`;
    const moved = await tx.offer.updateMany({ where: { id, status: 'EXTENDED', ...(decision === 'ACCEPT' ? pickBond(o) : {}) }, data: { status: decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() } });
    if (!moved.count) throw conflict('This offer was answered or changed a moment ago. Open it again.');
    const closed = decision === 'ACCEPT' ? await closeOthers(tx, { ...o, companyName: o.company.name }) : { offers: 0, applications: 0 };
    await audit({ action: `offer.${decision === 'ACCEPT' ? 'accepted' : 'declined'}`, entityType: 'Offer', entityId: id, organizationId: ctx.organizationId, metadata: { closedOffers: closed.offers, closedApplications: closed.applications, ...(decision === 'ACCEPT' && bondBinds(o) ? { bondAccepted: { ...pickBond(o) } } : {}) }, req }, tx);
    if (o.createdById) {
      await notify({ userIds: [o.createdById], organizationId: ctx.organizationId, type: 'offer.response', title: `A student ${decision === 'ACCEPT' ? 'accepted' : 'declined'} their ${o.company.name} offer`, link: `/app/org/${ctx.organizationId}/offers` }, tx);
    }
    return { closed };
  });
}

/** Called by the shared file-download route for OFFER_LETTER files. */
export async function canDownloadOfferLetter(ctx: OrgContext, fileId: string) {
  const o = await prisma.offer.findFirst({ where: { offerLetterFileId: fileId, organizationId: ctx.organizationId }, select: { membershipId: true } });
  if (!o) {
    // Not an offer yet: a letter the student sent in for checking. Only they and the staff who check it may read it.
    const r = await prisma.offerReport.findFirst({ where: { letterFileId: fileId, organizationId: ctx.organizationId }, select: { membershipId: true } });
    if (!r) return false;
    return r.membershipId === ctx.membershipId || can(ctx, 'placement.offer.manage', await membershipAttrs(ctx.organizationId, r.membershipId));
  }
  if (o.membershipId === ctx.membershipId) return true;
  const attrs = await membershipAttrs(ctx.organizationId, o.membershipId);
  return can(ctx, 'placement.offer.manage', attrs) || can(ctx, 'placement.application.read', attrs);
}
