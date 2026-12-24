/**
 * Company drive add-on, phase 6: offers in the company console.
 *
 * The company proposes an offer, with its letter, for a candidate the office has published as selected.
 * Nothing reaches the student until the placement office checks and records it. Recording goes through
 * the platform's existing offer logic, so eligibility of the student, scope, notifications and the
 * student's accept or decline work exactly as for any other offer. After that the company can follow
 * the reply and joining.
 */
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile, storeFile } from '../../services/storage/index.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import type { RecruiterContext } from '../recruiters/recruiters.service.js';
import { assertStaff, loadDrive } from '../placements/drives.service.js';
import { bondFields, bondOrder, bondOrderMessage, pickBond, type Bond } from '../placements/bond.js';
import { createOffer } from '../placements/offers.service.js';
import { companyDrive, isEnabled, officeUserIds } from './company-drive.service.js';

export const offerProposalBody = z.object({
  applicationId: z.string().min(10).max(40),
  title: z.string().trim().min(2).max(160),
  ctcLpa: z.number().min(0).max(1000).nullable().optional(),
  stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  joiningDate: z.coerce.date().nullable().optional(),
  ...bondFields,
}).refine(bondOrder, bondOrderMessage);
export const offerDecisionBody = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() });

const terms = (p: { title: string; ctcLpa: number | null; stipendMonthly: number | null; location: string | null; joiningDate: Date | null } & Bond) => ({
  title: p.title, ctcLpa: p.ctcLpa, stipendMonthly: p.stipendMonthly, location: p.location, joiningDate: p.joiningDate, ...pickBond(p),
});

async function granted(rc: RecruiterContext, driveId: string) {
  const d = await companyDrive(rc, driveId);
  if (!d.delegation) throw forbidden('The placement office has not given your company access to run this drive');
  return d;
}

const candidateName = { membership: { select: { user: { select: { fullName: true } } } } } as const;

// ───────────────────────── Company ─────────────────────────

/** Every candidate selected in this drive, with where their offer stands. */
export async function companyView(rc: RecruiterContext, driveId: string) {
  const d = await granted(rc, driveId);
  const [apps, proposals] = await Promise.all([
    prisma.driveApplication.findMany({
      where: { driveId, status: 'SELECTED', releasedToRecruiterAt: { not: null } },
      orderBy: { membership: { user: { fullName: 'asc' } } },
      select: { id: true, ...candidateName, offers: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, title: true, ctcLpa: true, stipendMonthly: true, location: true, joiningDate: true, bondMonths: true, bondAmount: true, bondDocuments: true, bondNote: true, status: true, respondedAt: true, joinedAt: true, offerLetterFileId: true } } },
    }),
    prisma.companyOfferProposal.findMany({ where: { driveId, companyId: rc.companyId }, orderBy: { createdAt: 'desc' } }),
  ]);
  return {
    title: d.title,
    candidates: apps.map((a) => {
      const offer = a.offers[0];
      const p = proposals.find((x) => x.applicationId === a.id && x.status !== 'WITHDRAWN');
      return {
        applicationId: a.id,
        name: a.membership.user.fullName,
        // The office's own note on a recorded offer is never sent to the company.
        offer: offer ? { ...terms(offer), status: offer.status, respondedAt: offer.respondedAt, joinedAt: offer.joinedAt, hasLetter: Boolean(offer.offerLetterFileId) } : null,
        proposal: p ? { id: p.id, ...terms(p), status: p.status, decisionNote: p.decisionNote, hasLetter: Boolean(p.letterFileId) } : null,
      };
    }),
  };
}

export async function propose(rc: RecruiterContext, driveId: string, input: z.infer<typeof offerProposalBody>) {
  const d = await granted(rc, driveId);
  if (d.status === 'CANCELLED') throw conflict('This drive was cancelled');
  const app = await prisma.driveApplication.findFirst({ where: { id: input.applicationId, driveId, releasedToRecruiterAt: { not: null } }, select: { id: true, status: true } });
  if (!app) throw notFound('Candidate');
  if (app.status !== 'SELECTED') throw conflict('An offer can be proposed once the placement office publishes this candidate as selected');
  if (await prisma.offer.count({ where: { applicationId: app.id, status: { not: 'REVOKED' } } })) throw conflict('This candidate already has an offer for this drive');
  if (await prisma.companyOfferProposal.count({ where: { applicationId: app.id, status: 'PENDING' } })) throw conflict('An offer for this candidate is already waiting. Withdraw it to change it.');
  const { applicationId, ...offer } = input;
  const p = await prisma.companyOfferProposal.create({ data: { ...offer, organizationId: rc.organizationId, driveId, companyId: rc.companyId, applicationId, createdById: rc.userId } });
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'drive.offer_review', title: `${rc.companyName} sent an offer to check`, link: `/app/org/${rc.organizationId}/drives/${driveId}` });
  await audit({ action: 'company_drive.offer_proposed', entityType: 'CompanyOfferProposal', entityId: p.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId, applicationId } });
  return { id: p.id };
}

async function ownProposal(rc: RecruiterContext, driveId: string, proposalId: string) {
  await granted(rc, driveId);
  const p = await prisma.companyOfferProposal.findFirst({ where: { id: proposalId, driveId, companyId: rc.companyId } });
  if (!p) throw notFound('Offer');
  return p;
}

export async function uploadLetter(rc: RecruiterContext, driveId: string, proposalId: string, data: unknown, name: string | undefined) {
  const p = await ownProposal(rc, driveId, proposalId);
  if (p.status !== 'PENDING') throw conflict('The letter can only be changed while the office has not decided');
  if (!Buffer.isBuffer(data)) throw badRequest('Send the letter as a PDF');
  const app = await prisma.driveApplication.findUniqueOrThrow({ where: { id: p.applicationId }, select: { membership: { select: { userId: true } } } });
  await prisma.$transaction(async (tx) => {
    const file = await storeFile(tx, { organizationId: rc.organizationId, ownerUserId: app.membership.userId, purpose: 'OFFER_LETTER', originalName: name, data });
    await tx.companyOfferProposal.update({ where: { id: p.id }, data: { letterFileId: file.id } });
    await audit({ action: 'company_drive.offer_letter_uploaded', entityType: 'CompanyOfferProposal', entityId: p.id, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { fileId: file.id } }, tx);
  });
  if (p.letterFileId) await deleteStoredFile(p.letterFileId);
  return { ok: true };
}

export async function withdraw(rc: RecruiterContext, driveId: string, proposalId: string) {
  const p = await ownProposal(rc, driveId, proposalId);
  const moved = await prisma.companyOfferProposal.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { status: 'WITHDRAWN', letterFileId: null } });
  if (!moved.count) throw conflict('The placement office has already decided on this offer');
  if (p.letterFileId) await deleteStoredFile(p.letterFileId);
  return { ok: true };
}

async function letter(fileId: string | null) {
  const f = fileId ? await prisma.fileAsset.findFirst({ where: { id: fileId, deletedAt: null } }) : null;
  if (!f) throw notFound('Letter');
  return f;
}

/** The company can read back the letter it sent. */
export async function companyLetter(rc: RecruiterContext, driveId: string, proposalId: string) {
  const p = await ownProposal(rc, driveId, proposalId);
  return letter(p.letterFileId);
}

// ───────────────────────── Placement office ─────────────────────────

/** Proposals for students inside this staff member's offer scope. */
async function inScope(ctx: OrgContext, driveId: string) {
  assertStaff(ctx);
  if (!(await isEnabled(ctx.organizationId))) throw notFound('Company drive add-on');
  await loadDrive(ctx, driveId);
  const scope = membershipScopeWhere(ctx, 'placement.offer.manage');
  if (!scope) throw forbidden();
  const proposals = await prisma.companyOfferProposal.findMany({ where: { driveId, organizationId: ctx.organizationId, status: { not: 'WITHDRAWN' } }, orderBy: { createdAt: 'desc' }, take: 2000 });
  // Only the applicants who have a proposal are loaded, not every applicant of the drive.
  const apps = await prisma.driveApplication.findMany({ where: { driveId, membership: scope, id: { in: proposals.map((p) => p.applicationId) } }, select: { id: true, membershipId: true, ...candidateName } });
  const byId = new Map(apps.map((a) => [a.id, a]));
  return proposals.filter((p) => byId.has(p.applicationId)).map((p) => ({ p, app: byId.get(p.applicationId)! }));
}

async function one(ctx: OrgContext, driveId: string, proposalId: string) {
  const found = (await inScope(ctx, driveId)).find((x) => x.p.id === proposalId);
  if (!found) throw notFound('Offer');
  return found;
}

export async function officeView(ctx: OrgContext, driveId: string) {
  const items = await inScope(ctx, driveId);
  return { items: items.map(({ p, app }) => ({ id: p.id, name: app.membership.user.fullName, ...terms(p), status: p.status, decisionNote: p.decisionNote, hasLetter: Boolean(p.letterFileId) })) };
}

export async function officeLetter(ctx: OrgContext, driveId: string, proposalId: string, req: Request) {
  const { p } = await one(ctx, driveId, proposalId);
  const f = await letter(p.letterFileId);
  await audit({ action: 'file.downloaded', entityType: 'FileAsset', entityId: f.id, organizationId: ctx.organizationId, metadata: { purpose: 'OFFER_LETTER', via: 'company_offer_review' }, req });
  return f;
}

export async function decide(ctx: OrgContext, driveId: string, proposalId: string, input: z.infer<typeof offerDecisionBody>, req: Request) {
  const { p, app } = await one(ctx, driveId, proposalId);
  if (!input.approve && !input.note) throw badRequest('Say why the offer is not being recorded');
  // Claim first, so two people cannot record the same offer.
  const claimed = await prisma.companyOfferProposal.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { status: input.approve ? 'APPROVED' : 'REJECTED', decisionNote: input.approve ? null : input.note, decidedById: ctx.userId } });
  if (!claimed.count) throw conflict('This offer is not waiting for approval');
  // A letter that will never be used is not kept.
  if (!input.approve && p.letterFileId) {
    await prisma.companyOfferProposal.update({ where: { id: p.id }, data: { letterFileId: null } });
    await deleteStoredFile(p.letterFileId);
  }
  if (input.approve) {
    let offerId: string;
    try {
      offerId = (await createOffer(ctx, { ...terms(p), membershipId: app.membershipId, driveId, isOffCampus: false }, req)).id;
    } catch (e) {
      await prisma.companyOfferProposal.update({ where: { id: p.id }, data: { status: 'PENDING', decidedById: null } });
      throw e;
    }
    if (p.letterFileId) await prisma.offer.update({ where: { id: offerId }, data: { offerLetterFileId: p.letterFileId } });
  }
  await audit({ action: input.approve ? 'company_drive.offer_approved' : 'company_drive.offer_rejected', entityType: 'CompanyOfferProposal', entityId: p.id, organizationId: ctx.organizationId, req });
  return { ok: true };
}
