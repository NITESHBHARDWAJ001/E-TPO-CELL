/**
 * Putting things right after the fact: correcting a published result, taking someone out of a drive or putting them back,
 * and rechecking applicants against the college's rules between rounds. Every action needs a reason, is audited, and the
 * student is told.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { ACTIVE_APPLICATION, assertStaff, loadDrive } from './drives.service.js';
import { driveFacts, evaluateEligibility } from './eligibility.js';
import { loadStudentFacts, nameLookup, policyRules } from './facts.js';
import { restoreApplications } from './offer-rules.js';
import type { correctionBody } from './placements.schemas.js';

function inScope(ctx: OrgContext): Prisma.DriveApplicationWhereInput {
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  return { membership: scope };
}

async function liveDrive(ctx: OrgContext, driveId: string) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('This drive is no longer running');
  return d;
}

/** Changes one published result and moves the student to where the right result would have put them. */
export async function correctResult(ctx: OrgContext, driveId: string, stageId: string, input: z.infer<typeof correctionBody>, req: Request) {
  assertStaff(ctx);
  const d = await prisma.placementDrive.findFirst({ where: { id: driveId, organizationId: ctx.organizationId, deletedAt: null }, include: { stages: { orderBy: { position: 'asc' } }, company: { select: { name: true } } } });
  if (!d) throw notFound('Drive');
  if (!['PUBLISHED', 'CLOSED', 'COMPLETED'].includes(d.status)) throw conflict('Results can only be corrected on a drive that has run');
  const idx = d.stages.findIndex((s) => s.id === stageId);
  const stage = d.stages[idx];
  if (!stage) throw notFound('Stage');
  if (!stage.resultsPublishedAt) throw conflict('These results are not published yet, so change them in the results table');
  const app = await prisma.driveApplication.findFirst({ where: { AND: [{ id: input.applicationId, driveId }, inScope(ctx)] }, include: { results: true, offers: { where: { status: { in: ['EXTENDED', 'ACCEPTED', 'JOINED'] } }, select: { id: true } }, membership: { select: { userId: true } } } });
  if (!app) throw notFound('Application');
  if (app.status === 'WITHDRAWN') throw conflict('This student is out of the drive. Put them back first.');
  const before = app.results.find((r) => r.stageId === stageId);
  if (!before) throw conflict('There is no result to correct for this round');
  const wasPassed = before.outcome === 'PASSED';
  if (before.outcome === input.outcome) throw conflict('That is already the recorded result');
  const next = d.stages[idx + 1] ?? null;

  const data: Prisma.DriveApplicationUncheckedUpdateInput = {};
  if (input.outcome === 'PASSED') {
    if (app.currentStageId !== stageId) throw conflict('This student is no longer at that round');
    Object.assign(data, next ? { status: 'IN_PROCESS', currentStageId: next.id } : { status: 'SELECTED' });
  } else if (wasPassed) {
    if (app.offers.length) throw conflict('This student has a live offer from this drive. Revoke the offer first.');
    const expected = next?.id ?? stageId;
    if (app.currentStageId !== expected || app.results.some((r) => r.stageId === next?.id && r.outcome !== 'PENDING')) throw conflict('This student already has a later result. Correct the later round first.');
    Object.assign(data, { status: 'REJECTED', currentStageId: stageId });
  } else if (app.currentStageId === stageId) {
    data.status = 'REJECTED'; // absent or on hold, now not selected
  }
  await prisma.$transaction(async (tx) => {
    // Only if nobody moved the student in the meantime.
    const moved = await tx.driveApplication.updateMany({ where: { id: app.id, status: app.status, currentStageId: app.currentStageId }, data });
    if (!moved.count) throw conflict('This application changed just now. Reload and try again.');
    await tx.stageResult.update({ where: { id: before.id }, data: { outcome: input.outcome, correctedAt: new Date(), correctionNote: input.reason, decidedByKind: 'STAFF', decidedByUserId: ctx.userId, decidedAt: new Date() } });
    if (input.outcome === 'FAILED' && next) await tx.interview.updateMany({ where: { applicationId: app.id, stageId: next.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    await notify({
      userIds: [app.membership.userId], organizationId: ctx.organizationId, type: 'drive.result_corrected', severity: input.outcome === 'PASSED' ? 'SUCCESS' : 'WARNING',
      title: `${d.company.name}: your ${stage.name} result was corrected`,
      body: input.outcome === 'PASSED' ? (next ? `You are through to ${next.name}.` : 'You have been selected.') : 'You were not selected in this round. The earlier result was published by mistake. Contact the placement office with any questions.',
      link: `/app/org/${ctx.organizationId}/opportunities/${driveId}`,
    }, tx);
    await audit({ action: 'drive.result_corrected', entityType: 'DriveApplication', entityId: app.id, organizationId: ctx.organizationId, metadata: { driveId, stageId, from: before.outcome, to: input.outcome, reason: input.reason }, req }, tx);
  });
  return { status: data.status ?? app.status };
}

/** Takes applicants out of a drive, for example after they were placed elsewhere or broke a rule. */
export async function removeApplicants(ctx: OrgContext, driveId: string, ids: string[], reason: string, req: Request) {
  const d = await liveDrive(ctx, driveId);
  const apps = await prisma.driveApplication.findMany({ where: { AND: [{ id: { in: ids }, driveId }, inScope(ctx)] }, select: { id: true, status: true, membership: { select: { userId: true } } } });
  if (apps.length !== new Set(ids).size) throw forbidden('Some applications are not in this drive or not in your scope');
  const live = apps.filter((a) => ACTIVE_APPLICATION.includes(a.status));
  if (!live.length) throw conflict('None of these students is still in the drive');
  const liveIds = live.map((a) => a.id);
  await prisma.$transaction(async (tx) => {
    await tx.driveApplication.updateMany({ where: { id: { in: liveIds }, status: { in: ACTIVE_APPLICATION } }, data: { status: 'WITHDRAWN', withdrawnAt: new Date(), closedReason: 'STAFF', closedNote: reason } });
    await tx.interview.updateMany({ where: { applicationId: { in: liveIds }, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    await notify({ userIds: live.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'application.removed', title: `The placement office took you out of ${d.title}`, body: reason, link: `/app/org/${ctx.organizationId}/opportunities/${driveId}`, severity: 'WARNING' }, tx);
    await audit({ action: 'application.removed_by_staff', entityType: 'PlacementDrive', entityId: driveId, organizationId: ctx.organizationId, metadata: { applicationIds: liveIds, reason }, req }, tx);
  });
  return { removed: live.length };
}

/** Undo for a mistaken withdrawal, or for a student whose accepted offer fell through. */
export async function reinstate(ctx: OrgContext, driveId: string, applicationId: string, reason: string, req: Request) {
  const d = await liveDrive(ctx, driveId);
  const app = await prisma.driveApplication.findFirst({ where: { AND: [{ id: applicationId, driveId }, inScope(ctx)] }, select: { status: true } });
  if (!app) throw notFound('Application');
  if (app.status !== 'WITHDRAWN') throw conflict('This student is not withdrawn');
  await prisma.$transaction(async (tx) => {
    const [a] = await restoreApplications(tx, { id: applicationId });
    if (!a) throw conflict('This student is not withdrawn');
    await notify({ userIds: [a.membership.userId], organizationId: ctx.organizationId, type: 'application.reinstated', title: `You are back in ${d.title}`, body: 'The placement office reopened your application. Any interview slot has to be booked again.', link: `/app/org/${ctx.organizationId}/opportunities/${driveId}`, severity: 'SUCCESS' }, tx);
    await audit({ action: 'application.reinstated', entityType: 'DriveApplication', entityId: applicationId, organizationId: ctx.organizationId, metadata: { driveId, reason }, req }, tx);
  });
}

/** Applicants still in the drive who no longer meet the college's own rules (placed elsewhere since, new backlog, barred). */
export async function recheckApplicants(ctx: OrgContext, driveId: string) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) return { checked: 0, items: [] };
  const apps = await prisma.driveApplication.findMany({ where: { AND: [{ driveId, status: { in: ACTIVE_APPLICATION } }, inScope(ctx)] }, select: { id: true, membershipId: true, currentStage: { select: { name: true } }, membership: { select: { studentId: true, user: { select: { fullName: true } } } } } });
  if (!apps.length) return { checked: 0, items: [] };
  const [facts, policy, lookup] = await Promise.all([
    loadStudentFacts(ctx.organizationId, { applications: { some: { driveId, status: { in: ACTIVE_APPLICATION } } } }),
    d.bypassPolicy ? Promise.resolve([]) : policyRules(ctx.organizationId),
    nameLookup(ctx.organizationId),
  ]);
  const by = new Map(facts.map((f) => [f.membershipId, f]));
  const items = apps.flatMap((a) => {
    const f = by.get(a.membershipId);
    const reasons = f ? evaluateEligibility(f, driveFacts(d), [], policy, lookup).checks.filter((c) => !c.passed).map((c) => c.reason) : ['No longer an active student'];
    return reasons.length ? [{ applicationId: a.id, fullName: a.membership.user.fullName, studentId: a.membership.studentId, stage: a.currentStage?.name ?? null, reasons }] : [];
  });
  return { checked: apps.length, items };
}
