/**
 * What accepting, losing or not answering a job offer does to the student's other offers and applications.
 * The rule itself is each college's choice (PlacementPolicy.acceptRule); with NONE nothing here runs.
 */
import type { Prisma } from '@prisma/client';
import { prisma, type Tx } from '../../lib/prisma.js';
import { conflict } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { beatsOffer, driveCtc } from './eligibility.js';
import { oneJobRule, PLACED_STATUSES } from './facts.js';

const OPEN = ['APPLIED', 'IN_PROCESS'];
type OfferLike = { id: string; membershipId: string; organizationId: string; kind: string; ctcLpa: number | null; driveId: string | null };

/** What would close if this offer were accepted now. Used for the warning a student sees and again when they accept. */
export async function acceptanceEffect(tx: Tx, offer: OfferLike) {
  const rule = oneJobRule(await tx.placementPolicy.findUnique({ where: { organizationId: offer.organizationId } }));
  if (!rule || offer.kind !== 'JOB') return { rule, blockedBy: null, offers: [], applications: [] };
  const [others, apps] = await Promise.all([
    tx.offer.findMany({ where: { membershipId: offer.membershipId, kind: 'JOB', id: { not: offer.id }, status: { in: ['EXTENDED', ...PLACED_STATUSES] } }, select: { id: true, title: true, status: true, ctcLpa: true, createdById: true, company: { select: { name: true } } } }),
    tx.driveApplication.findMany({
      where: { membershipId: offer.membershipId, status: { in: [...OPEN, 'SELECTED'] }, ...(offer.driveId ? { driveId: { not: offer.driveId } } : {}), offers: { none: {} }, drive: { status: { in: ['PUBLISHED', 'CLOSED'] }, employmentType: { not: 'INTERNSHIP' }, bypassPolicy: false } },
      select: { id: true, drive: { select: { id: true, title: true, ctcMinLpa: true, ctcMaxLpa: true, company: { select: { name: true } } } } },
    }),
  ]);
  const held = others.filter((o) => PLACED_STATUSES.includes(o.status));
  const best = Math.max(0, ...held.map((o) => o.ctcLpa ?? 0));
  const blockedBy = held.find((o) => o.status === 'JOINED') ?? (held.length && !beatsOffer(rule, offer.ctcLpa, best) ? held[0]! : null);
  // Only something that still beats the offer being accepted may stay open.
  const stays = (ctc: number | null) => beatsOffer(rule, ctc, offer.ctcLpa ?? 0);
  return {
    rule,
    blockedBy,
    offers: others.filter((o) => PLACED_STATUSES.includes(o.status) || !stays(o.ctcLpa)),
    applications: apps.filter((a) => !stays(driveCtc(a.drive))),
  };
}

/** Closes everything the college's rule says must close. Runs inside the transaction that accepts the offer. */
export async function closeOthers(tx: Tx, offer: OfferLike & { companyName: string }) {
  const e = await acceptanceEffect(tx, offer);
  if (e.blockedBy) throw conflict(`You have already ${e.blockedBy.status === 'JOINED' ? 'joined' : 'accepted'} ${e.blockedBy.company.name}. Your college allows one job per student, so talk to the placement office if you want to change.`);
  if (e.offers.length) {
    await tx.offer.updateMany({ where: { id: { in: e.offers.map((o) => o.id) } }, data: { status: 'DECLINED', respondedAt: new Date(), closedReason: 'OTHER_OFFER_ACCEPTED' } });
    for (const o of e.offers) {
      if (o.createdById) await notify({ userIds: [o.createdById], organizationId: offer.organizationId, type: 'offer.response', title: `A student gave up their ${o.company.name} offer`, body: 'They accepted another job.', link: `/app/org/${offer.organizationId}/offers` }, tx);
    }
  }
  const appIds = e.applications.map((a) => a.id);
  if (appIds.length) {
    await tx.driveApplication.updateMany({ where: { id: { in: appIds } }, data: { status: 'WITHDRAWN', withdrawnAt: new Date(), closedReason: 'OFFER_ACCEPTED', closedNote: offer.id } });
    await tx.interview.updateMany({ where: { applicationId: { in: appIds }, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    await tx.driveDayEntry.updateMany({ where: { applicationId: { in: appIds }, state: { not: 'DONE' } }, data: { state: 'LEFT' } });
  }
  return { offers: e.offers.length, applications: appIds.length };
}

const restoreSelect = { id: true, driveId: true, currentStageId: true, membership: { select: { userId: true } }, results: { select: { stageId: true, outcome: true } }, drive: { select: { title: true, status: true, company: { select: { name: true } }, stages: { orderBy: { position: 'asc' }, select: { id: true, resultsPublishedAt: true } } } } } satisfies Prisma.DriveApplicationSelect;

/** Puts closed applications back exactly where they were. Drives that have finished are left alone. */
export async function restoreApplications(tx: Tx, where: Prisma.DriveApplicationWhereInput) {
  const apps = await tx.driveApplication.findMany({ where: { AND: [where, { status: 'WITHDRAWN', drive: { status: { in: ['PUBLISHED', 'CLOSED'] }, deletedAt: null } }] }, select: restoreSelect });
  for (const a of apps) {
    const last = a.drive.stages[a.drive.stages.length - 1];
    const selected = last && a.currentStageId === last.id && last.resultsPublishedAt && a.results.some((r) => r.stageId === last.id && r.outcome === 'PASSED');
    const status = selected ? 'SELECTED' : a.currentStageId === a.drive.stages[0]?.id ? 'APPLIED' : 'IN_PROCESS';
    await tx.driveApplication.update({ where: { id: a.id }, data: { status, withdrawnAt: null, closedReason: null, closedNote: null, currentStageId: a.currentStageId ?? a.drive.stages[0]?.id ?? null } });
  }
  return apps;
}

/** Called by the job worker: unanswered offers past their date lapse, and the office is told. */
export async function expireOffers(now = new Date()) {
  const due = await prisma.offer.findMany({ where: { status: 'EXTENDED', replyBy: { lt: now } }, take: 500, select: { id: true, organizationId: true, createdById: true, company: { select: { name: true } }, membership: { select: { userId: true, user: { select: { fullName: true } } } } } });
  let expired = 0;
  for (const o of due) {
    await prisma.$transaction(async (tx) => {
      const moved = await tx.offer.updateMany({ where: { id: o.id, status: 'EXTENDED', replyBy: { lt: now } }, data: { status: 'EXPIRED' } });
      if (!moved.count) return; // answered, extended or handled by another worker in the meantime
      expired++;
      await notify({ userIds: [o.membership.userId], organizationId: o.organizationId, type: 'offer.expired', title: `Your ${o.company.name} offer has lapsed`, body: 'The reply date passed. Talk to the placement office if you still want it.', link: `/app/org/${o.organizationId}/my-offers`, severity: 'WARNING' }, tx);
      if (o.createdById) await notify({ userIds: [o.createdById], organizationId: o.organizationId, type: 'offer.expired', title: `${o.membership.user.fullName} did not answer the ${o.company.name} offer`, body: 'It has lapsed. You can reopen it with a new date.', link: `/app/org/${o.organizationId}/offers` }, tx);
      await audit({ action: 'offer.expired', entityType: 'Offer', entityId: o.id, organizationId: o.organizationId, actorType: 'SYSTEM' }, tx);
    });
  }
  return expired;
}
