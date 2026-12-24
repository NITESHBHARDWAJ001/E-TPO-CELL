/**
 * Placement drives (staff side): CRUD, stages, publication, eligible-student lists,
 * the organization placement policy and placement statistics.
 */
import { cached } from '../../lib/ttl-cache.js';
import { BOND_KEYS, bondChanged, bondOrder, bondOrderMessage, pickBond } from './bond.js';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { driveFacts, evaluateEligibility, type EligibilityRule } from './eligibility.js';
import { LIVE_OFFER_STATUSES, loadStudentFacts, nameLookup, parseRules, policyRules } from './facts.js';
import { cohortWhere, placementFigures } from './figures.js';
import { currentSeason, loadSeason } from './seasons.service.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import type {
  createDriveBody,
  policyBody,
  driveListQuery,
  eligibilityListQuery,
  eligibilityPreviewBody,
  stageInput,
  updateDriveBody,
} from './placements.schemas.js';

export const ACTIVE_APPLICATION = ['APPLIED', 'IN_PROCESS'];

export function assertStaff(ctx: OrgContext) {
  if (ctx.userType !== 'ORGANIZATION_STAFF') throw forbidden();
}

export async function loadDrive(ctx: OrgContext, id: string) {
  const d = await prisma.placementDrive.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!d) throw notFound('Drive');
  return d;
}

async function assertCompany(ctx: OrgContext, companyId: string) {
  const c = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, name: true, ownerMembershipId: true } });
  if (!c) throw badRequest('Unknown company');
  return c;
}

/** Rules referencing departments/batches must point at this organization's own records. */
async function assertRuleRefs(ctx: OrgContext, rules: EligibilityRule[]) {
  const deptIds = rules.flatMap((r) => (r.type === 'DEPARTMENTS' ? r.departmentIds : []));
  const batchIds = rules.flatMap((r) => (r.type === 'BATCHES' ? r.batchIds : []));
  if (deptIds.length) {
    const n = await prisma.department.count({ where: { organizationId: ctx.organizationId, id: { in: deptIds } } });
    if (n !== new Set(deptIds).size) throw badRequest('An eligibility rule refers to an unknown department');
  }
  if (batchIds.length) {
    const n = await prisma.batch.count({ where: { organizationId: ctx.organizationId, id: { in: batchIds } } });
    if (n !== new Set(batchIds).size) throw badRequest('An eligibility rule refers to an unknown batch');
  }
}

async function companyActivity(tx: Tx, ctx: OrgContext, companyId: string, summary: string, driveId: string) {
  await tx.companyActivity.create({ data: { organizationId: ctx.organizationId, companyId, kind: 'DRIVE', summary, actorMembershipId: ctx.membershipId, metadata: { driveId } } });
}

// ───────────────────────── CRUD ─────────────────────────

export async function listDrives(ctx: OrgContext, q: z.infer<typeof driveListQuery>) {
  assertStaff(ctx);
  const and: Prisma.PlacementDriveWhereInput[] = [{ organizationId: ctx.organizationId, deletedAt: null }];
  if (q.status) and.push({ status: q.status });
  if (q.companyId) and.push({ companyId: q.companyId });
  if (q.seasonId) and.push({ seasonId: q.seasonId });
  if (q.q) and.push({ OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { company: { name: { contains: q.q, mode: 'insensitive' } } }] });
  const where = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.placementDrive.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true, title: true, status: true, employmentType: true, ctcMinLpa: true, ctcMaxLpa: true, stipendMonthly: true, applicationDeadline: true, driveDate: true, openings: true, createdAt: true, publishedAt: true,
        company: { select: { id: true, name: true } },
        _count: { select: { applications: true } },
      },
    }),
    prisma.placementDrive.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const [selected, offers] = ids.length
    ? await Promise.all([
        prisma.driveApplication.groupBy({ by: ['driveId'], where: { driveId: { in: ids }, status: 'SELECTED' }, _count: true }),
        prisma.offer.groupBy({ by: ['driveId'], where: { driveId: { in: ids }, status: { in: LIVE_OFFER_STATUSES } }, _count: true }),
      ])
    : [[], []];
  const sel = new Map(selected.map((s) => [s.driveId, s._count]));
  const off = new Map(offers.map((o) => [o.driveId, o._count]));
  return paged(rows.map((r) => ({ ...r, applications: r._count.applications, selected: sel.get(r.id) ?? 0, offers: off.get(r.id) ?? 0 })), total, q);
}

function stageData(s: z.infer<typeof stageInput>, position: number) {
  return { name: s.name, kind: s.kind, scheduledAt: s.scheduledAt ?? null, venue: s.venue ?? null, position };
}

export async function createDrive(ctx: OrgContext, input: z.infer<typeof createDriveBody>, req: Request) {
  assertStaff(ctx);
  const company = await assertCompany(ctx, input.companyId);
  await assertRuleRefs(ctx, input.eligibilityRules);
  if (input.seasonId) await loadSeason(ctx, input.seasonId);
  const seasonId = input.seasonId !== undefined ? input.seasonId : ((await currentSeason(ctx.organizationId))?.id ?? null);
  const { stages, ...d } = input;
  const drive = await prisma.$transaction(async (tx) => {
    const created = await tx.placementDrive.create({
      data: {
        organizationId: ctx.organizationId,
        companyId: company.id,
        seasonId,
        title: d.title,
        description: d.description,
        employmentType: d.employmentType,
        locations: d.locations,
        ctcMinLpa: d.ctcMinLpa ?? null,
        ctcMaxLpa: d.ctcMaxLpa ?? null,
        stipendMonthly: d.stipendMonthly ?? null,
        compensationNote: d.compensationNote ?? null,
        ...pickBond(d),
        requiredSkills: d.requiredSkills,
        openings: d.openings ?? null,
        applicationDeadline: d.applicationDeadline ?? null,
        driveDate: d.driveDate ?? null,
        venue: d.venue ?? null,
        eligibilityRules: d.eligibilityRules as unknown as Prisma.InputJsonValue,
        bypassPolicy: d.bypassPolicy,
        resumeRequired: d.resumeRequired,
        allowWithdrawal: d.allowWithdrawal,
        releasedFields: d.releasedFields,
        status: 'DRAFT',
        createdById: ctx.userId,
        stages: { create: stages.map((s, i) => stageData(s, i)) },
      },
    });
    await companyActivity(tx, ctx, company.id, `Drive drafted: ${created.title}`, created.id);
    await audit({ action: 'drive.created', entityType: 'PlacementDrive', entityId: created.id, organizationId: ctx.organizationId, metadata: { title: created.title, companyId: company.id }, req }, tx);
    return created;
  });
  return { id: drive.id };
}

export async function getDrive(ctx: OrgContext, id: string) {
  assertStaff(ctx);
  const d = await prisma.placementDrive.findFirst({
    where: { id, organizationId: ctx.organizationId, deletedAt: null },
    include: {
      company: { select: { id: true, name: true, website: true } },
      season: { select: { id: true, name: true } },
      stages: { orderBy: { position: 'asc' } },
      panels: { orderBy: { name: 'asc' } },
    },
  });
  if (!d) throw notFound('Drive');
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  const appWhere: Prisma.DriveApplicationWhereInput = { driveId: id, ...(scope ? { membership: scope } : { id: '__none__' }) };
  const [byStatus, byStage, results, attendance, offers, recruiters, proposedBy] = await Promise.all([
    prisma.driveApplication.groupBy({ by: ['status'], where: appWhere, _count: true }),
    prisma.driveApplication.groupBy({ by: ['currentStageId'], where: { ...appWhere, status: { in: ACTIVE_APPLICATION } }, _count: true }),
    prisma.stageResult.groupBy({ by: ['stageId', 'outcome'], where: { stage: { driveId: id }, application: appWhere }, _count: true }),
    prisma.attendanceRecord.groupBy({ by: ['stageId'], where: { stage: { driveId: id }, application: appWhere }, _count: true }),
    prisma.offer.count({ where: { driveId: id, status: { in: LIVE_OFFER_STATUSES } } }),
    prisma.recruiter.count({ where: { companyId: d.companyId, organizationId: ctx.organizationId, status: 'ACTIVE' } }),
    d.proposedByRecruiterId
      ? prisma.recruiter.findUnique({ where: { id: d.proposedByRecruiterId }, select: { user: { select: { fullName: true, email: true } } } })
      : Promise.resolve(null),
  ]);
  const lookup = await nameLookup(ctx.organizationId);
  // Two drives on one day compete for the same students and rooms, so the office sees it here.
  const day = d.driveDate && !['COMPLETED', 'CANCELLED'].includes(d.status) ? d.driveDate : null;
  const sameDay = day
    ? await prisma.placementDrive.findMany({
        where: { organizationId: ctx.organizationId, deletedAt: null, id: { not: id }, status: { in: ['DRAFT', 'PROPOSED', 'PUBLISHED', 'CLOSED'] }, driveDate: { gt: new Date(day.getTime() - 12 * 3_600_000), lt: new Date(day.getTime() + 12 * 3_600_000) } },
        select: { id: true, title: true, driveDate: true, venue: true, company: { select: { name: true } } },
        take: 5,
      })
    : [];
  return {
    ...d,
    sameDay,
    eligibilityRules: parseRules(d.eligibilityRules),
    policyRules: d.bypassPolicy ? [] : await policyRules(ctx.organizationId),
    lookup: { departments: Object.fromEntries(lookup.departments ?? []), batches: Object.fromEntries(lookup.batches ?? []) },
    stages: d.stages.map((s) => ({
      ...s,
      active: byStage.find((b) => b.currentStageId === s.id)?._count ?? 0,
      attendance: attendance.find((a) => a.stageId === s.id)?._count ?? 0,
      outcomes: Object.fromEntries(results.filter((r) => r.stageId === s.id).map((r) => [r.outcome, r._count])),
    })),
    counts: Object.fromEntries(byStatus.map((b) => [b.status, b._count])),
    offers,
    activeRecruiters: recruiters,
    proposedBy: proposedBy ? { name: proposedBy.user.fullName, email: proposedBy.user.email } : null,
    access: {
      manage: ctx.permissions.has('placement.drive.manage'),
      publishResults: ctx.permissions.has('placement.result.publish'),
      interviews: ctx.permissions.has('placement.interview.manage'),
      offers: ctx.permissions.has('placement.offer.manage'),
      recruiters: ctx.permissions.has('recruiter.manage'),
      applications: ctx.permissions.has('placement.application.read'),
    },
  };
}

export async function updateDrive(ctx: OrgContext, id: string, input: z.infer<typeof updateDriveBody>, req: Request) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, id);
  if (['COMPLETED', 'CANCELLED'].includes(d.status)) throw conflict('This drive is closed for edits');
  if (input.eligibilityRules) await assertRuleRefs(ctx, input.eligibilityRules);
  if (input.seasonId) await loadSeason(ctx, input.seasonId);
  if (input.releasedFields && !ctx.permissions.has('recruiter.manage')) throw forbidden('Changing what recruiters can see needs recruiter management access');
  const data: Prisma.PlacementDriveUncheckedUpdateInput = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    (data as Record<string, unknown>)[k] = k === 'eligibilityRules' ? (v as Prisma.InputJsonValue) : v;
  }
  const merged = { ctcMinLpa: input.ctcMinLpa !== undefined ? input.ctcMinLpa : d.ctcMinLpa, ctcMaxLpa: input.ctcMaxLpa !== undefined ? input.ctcMaxLpa : d.ctcMaxLpa };
  if (merged.ctcMinLpa != null && merged.ctcMaxLpa != null && merged.ctcMinLpa > merged.ctcMaxLpa) throw badRequest('Minimum CTC cannot exceed maximum CTC');
  if (!bondOrder({ ...pickBond(d), ...Object.fromEntries(BOND_KEYS.filter((k) => input[k] !== undefined).map((k) => [k, input[k]])) })) throw badRequest(bondOrderMessage.message);
  const notices = ['PUBLISHED', 'CLOSED'].includes(d.status) ? await changeNotices(ctx, d, input) : [];
  await prisma.$transaction(async (tx) => {
    await tx.placementDrive.update({ where: { id }, data });
    for (const n of notices) await notify(n, tx);
    await audit({ action: 'drive.updated', entityType: 'PlacementDrive', entityId: id, organizationId: ctx.organizationId, metadata: { fields: Object.keys(data) }, req }, tx);
  });
  if (d.status === 'PUBLISHED' && (input.eligibilityRules || input.bypassPolicy !== undefined)) {
    return { warning: 'Eligibility changed after publishing. Existing applications keep the eligibility recorded when they applied.', notified: notices.reduce((n, x) => n + x.userIds.length, 0) };
  }
  return { notified: notices.reduce((n, x) => n + x.userIds.length, 0) };
}

/** Students plan their day around these details, so a change is never silent. */
async function changeNotices(ctx: OrgContext, d: Prisma.PlacementDriveGetPayload<object>, input: z.infer<typeof updateDriveBody>) {
  const zone = await orgZone(ctx.organizationId);
  const same = (a: Date | null | undefined, b: Date | null | undefined) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
  const parts: string[] = [];
  if (input.driveDate !== undefined && !same(input.driveDate, d.driveDate)) parts.push(input.driveDate ? `Drive date: ${formatInZone(input.driveDate, zone)}` : 'The drive date is no longer fixed');
  if (input.venue !== undefined && (input.venue ?? '') !== (d.venue ?? '')) parts.push(input.venue ? `Venue: ${input.venue}` : 'The venue is no longer fixed');
  const pay = (['ctcMinLpa', 'ctcMaxLpa', 'stipendMonthly'] as const).some((k) => input[k] !== undefined && (input[k] ?? null) !== d[k]);
  if (pay) parts.push('The pay details changed');
  if (bondChanged(d, input)) parts.push('The bond details changed. Read them again');
  if (input.locations && input.locations.join('|') !== d.locations.join('|')) parts.push(`Work location: ${input.locations.join(', ') || 'not stated'}`);
  const out: Parameters<typeof notify>[0][] = [];
  const link = `/app/org/${ctx.organizationId}/opportunities/${d.id}`;
  if (parts.length) {
    const apps = await prisma.driveApplication.findMany({ where: { driveId: d.id, status: { in: ACTIVE_APPLICATION } }, select: { membership: { select: { userId: true } } } });
    out.push({ userIds: apps.map((a) => a.membership.userId), organizationId: ctx.organizationId, type: 'drive.changed', title: `${input.title ?? d.title}: details changed`, body: parts.join('. '), link, severity: 'WARNING' });
  }
  if (d.status === 'PUBLISHED' && input.applicationDeadline !== undefined && !same(input.applicationDeadline, d.applicationDeadline)) {
    // The deadline only matters to students who were told about the drive and have not applied.
    const told = await prisma.notification.findMany({ where: { type: 'drive.published', organizationId: ctx.organizationId, link }, distinct: ['userId'], select: { userId: true } });
    const applied = new Set((await prisma.driveApplication.findMany({ where: { driveId: d.id }, select: { membership: { select: { userId: true } } } })).map((a) => a.membership.userId));
    out.push({ userIds: told.map((t) => t.userId).filter((u) => !applied.has(u)), organizationId: ctx.organizationId, type: 'drive.deadline_changed', title: `${input.title ?? d.title}: apply by ${input.applicationDeadline ? formatInZone(input.applicationDeadline, zone) : 'the time the office closes it'}`, body: 'The application deadline changed.', link });
  }
  return out.filter((n) => n.userIds.length);
}

export async function replaceStages(ctx: OrgContext, id: string, stages: z.infer<typeof stageInput>[], req: Request) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, id);
  if (['COMPLETED', 'CANCELLED'].includes(d.status)) throw conflict('This drive is closed for edits');
  const current = await prisma.recruitmentStage.findMany({ where: { driveId: id }, include: { _count: { select: { results: true, currentFor: true, interviews: true, attendance: true } } } });
  const keep = new Set(stages.filter((s) => s.id).map((s) => s.id!));
  for (const k of keep) if (!current.some((c) => c.id === k)) throw badRequest('Unknown stage in the list');
  const removed = current.filter((c) => !keep.has(c.id));
  for (const r of removed) {
    const used = r._count.results + r._count.currentFor + r._count.interviews + r._count.attendance;
    if (used) throw conflict(`“${r.name}” already has candidates or results, so it can’t be removed`);
  }
  // Reordering must not move a stage with published results behind one that hasn't run yet.
  const published = current.filter((c) => c.resultsPublishedAt);
  for (const p of published) {
    const newPos = stages.findIndex((s) => s.id === p.id);
    const before = stages.slice(0, newPos);
    if (before.some((s) => !s.id || !current.find((c) => c.id === s.id)?.resultsPublishedAt)) {
      throw conflict(`“${p.name}” has published results, so only stages that have also run can come before it`);
    }
  }
  // Candidates waiting at a round hear about a new time or place for it.
  const zone = await orgZone(ctx.organizationId);
  const moved = ['PUBLISHED', 'CLOSED'].includes(d.status)
    ? stages.flatMap((s) => {
        const c = current.find((x) => x.id === s.id);
        return c && ((s.scheduledAt?.getTime() ?? null) !== (c.scheduledAt?.getTime() ?? null) || (s.venue ?? '') !== (c.venue ?? '')) ? [{ id: c.id, name: s.name, at: s.scheduledAt ?? null, venue: s.venue ?? null }] : [];
      })
    : [];
  const waiting = moved.length ? await prisma.driveApplication.findMany({ where: { driveId: id, status: { in: ACTIVE_APPLICATION }, currentStageId: { in: moved.map((m) => m.id) } }, select: { currentStageId: true, membership: { select: { userId: true } } } }) : [];
  await prisma.$transaction(async (tx) => {
    for (const m of moved) {
      await notify({ userIds: waiting.filter((w) => w.currentStageId === m.id).map((w) => w.membership.userId), organizationId: ctx.organizationId, type: 'drive.changed', title: `${d.title}: ${m.name} details changed`, body: [m.at ? formatInZone(m.at, zone) : 'Time to be announced', m.venue].filter(Boolean).join(', '), link: `/app/org/${ctx.organizationId}/opportunities/${id}`, severity: 'WARNING' }, tx);
    }
    await tx.recruitmentStage.updateMany({ where: { driveId: id }, data: { position: { increment: 100 } } });
    for (const r of removed) await tx.recruitmentStage.delete({ where: { id: r.id } });
    for (const [i, s] of stages.entries()) {
      if (s.id) await tx.recruitmentStage.update({ where: { id: s.id }, data: stageData(s, i) });
      else await tx.recruitmentStage.create({ data: { driveId: id, ...stageData(s, i) } });
    }
    // Applicants who have not started any stage sit at the first stage.
    const first = await tx.recruitmentStage.findFirst({ where: { driveId: id }, orderBy: { position: 'asc' } });
    if (first) await tx.driveApplication.updateMany({ where: { driveId: id, status: 'APPLIED', currentStageId: null }, data: { currentStageId: first.id } });
    await audit({ action: 'drive.stages_updated', entityType: 'PlacementDrive', entityId: id, organizationId: ctx.organizationId, metadata: { stages: stages.map((s) => s.name) }, req }, tx);
  });
}

export async function setDriveStatus(ctx: OrgContext, id: string, status: 'PUBLISHED' | 'CLOSED' | 'COMPLETED' | 'CANCELLED', note: string | null, req: Request) {
  assertStaff(ctx);
  const d = await prisma.placementDrive.findFirst({
    where: { id, organizationId: ctx.organizationId, deletedAt: null },
    include: { company: { select: { id: true, name: true } }, _count: { select: { stages: true } } },
  });
  if (!d) throw notFound('Drive');
  const allowed: Record<string, string[]> = {
    PUBLISHED: ['DRAFT', 'PROPOSED', 'CLOSED'],
    CLOSED: ['PUBLISHED'],
    COMPLETED: ['PUBLISHED', 'CLOSED'],
    CANCELLED: ['DRAFT', 'PROPOSED', 'PUBLISHED', 'CLOSED'],
  };
  if (!allowed[status]!.includes(d.status)) throw conflict(`A ${d.status.toLowerCase()} drive can’t be moved to ${status.toLowerCase()}`);
  if (status === 'PUBLISHED') {
    if (!d._count.stages) throw badRequest('Add at least one recruitment stage before publishing');
    if (d.applicationDeadline && d.applicationDeadline < new Date()) throw badRequest('The application deadline has passed. Move it before publishing.');
  }

  const zone = await orgZone(ctx.organizationId);
  let notifyUserIds: string[] = [];
  if (status === 'PUBLISHED' && !d.publishedAt) {
    const { eligible } = await computeEligibility(ctx, d);
    const users = await prisma.organizationMembership.findMany({ where: { id: { in: eligible.map((e) => e.membershipId) } }, select: { userId: true } });
    notifyUserIds = users.map((u) => u.userId);
  } else if (status === 'CANCELLED') {
    const apps = await prisma.driveApplication.findMany({ where: { driveId: id, status: { in: ACTIVE_APPLICATION } }, select: { membership: { select: { userId: true } } } });
    notifyUserIds = apps.map((a) => a.membership.userId);
  }

  await prisma.$transaction(async (tx) => {
    await tx.placementDrive.update({ where: { id }, data: { status, ...(status === 'PUBLISHED' && !d.publishedAt ? { publishedAt: new Date() } : {}) } });
    await companyActivity(tx, ctx, d.companyId, `Drive ${status.toLowerCase()}: ${d.title}${note ? ` (${note})` : ''}`, id);
    await audit({ action: `drive.${status.toLowerCase()}`, entityType: 'PlacementDrive', entityId: id, organizationId: ctx.organizationId, metadata: { note, notified: notifyUserIds.length }, req }, tx);
    if (notifyUserIds.length) {
      await notify(
        status === 'PUBLISHED'
          ? { userIds: notifyUserIds, organizationId: ctx.organizationId, type: 'drive.published', title: `New opportunity: ${d.title} at ${d.company.name}`, body: d.applicationDeadline ? `Apply by ${formatInZone(d.applicationDeadline, zone)}.` : undefined, link: `/app/org/${ctx.organizationId}/opportunities/${id}` }
          : { userIds: notifyUserIds, organizationId: ctx.organizationId, type: 'drive.cancelled', title: `${d.company.name} – ${d.title} has been cancelled`, body: note ?? undefined, link: `/app/org/${ctx.organizationId}/opportunities/${id}`, severity: 'WARNING' },
        tx,
      );
    }
  });
  return { notified: notifyUserIds.length };
}

export async function deleteDrive(ctx: OrgContext, id: string, req: Request) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, id);
  if (!['DRAFT', 'PROPOSED'].includes(d.status)) throw conflict('Only draft or proposed drives can be deleted. Cancel a published drive instead.');
  await prisma.$transaction(async (tx) => {
    await tx.placementDrive.update({ where: { id }, data: { deletedAt: new Date() } });
    await audit({ action: 'drive.deleted', entityType: 'PlacementDrive', entityId: id, organizationId: ctx.organizationId, metadata: { title: d.title }, req }, tx);
  });
}

// ───────────────────────── Eligibility ─────────────────────────

async function computeEligibility(
  ctx: OrgContext,
  d: { eligibilityRules: unknown; bypassPolicy: boolean; ctcMinLpa: number | null; ctcMaxLpa: number | null; employmentType?: string },
  scope?: Prisma.OrganizationMembershipWhereInput,
) {
  const rules = parseRules(d.eligibilityRules);
  const policy = d.bypassPolicy ? [] : await policyRules(ctx.organizationId);
  // Only the parts of each student's record that these rules read are loaded.
  const kinds = new Set([...rules, ...policy].map((r) => r.type as string));
  const needs = { skills: kinds.has('REQUIRED_SKILLS'), backlogs: kinds.has('MAX_ACTIVE_BACKLOGS') || kinds.has('MAX_TOTAL_BACKLOGS'), offers: ['MAX_OFFERS', 'NO_ACCEPTED_OFFER', 'PACKAGE_UPGRADE', 'ONE_JOB'].some((k) => kinds.has(k)) };
  const [facts, lookup] = await Promise.all([loadStudentFacts(ctx.organizationId, scope ?? {}, needs), nameLookup(ctx.organizationId)]);
  const results = facts.map((f) => ({ membershipId: f.membershipId, ...evaluateEligibility(f, driveFacts(d), rules, policy, lookup) }));
  return { results, eligible: results.filter((r) => r.eligible) };
}

/** The generated eligible (or ineligible) list for a drive, limited to the caller's student scope. */
export async function eligibilityList(ctx: OrgContext, id: string, q: z.infer<typeof eligibilityListQuery>) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, id);
  const scope = membershipScopeWhere(ctx, 'student.profile.read') ?? membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  const where: Prisma.OrganizationMembershipWhereInput = q.q
    ? { AND: [scope, { OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { studentId: { contains: q.q, mode: 'insensitive' } }] }] }
    : scope;
  const { results } = await computeEligibility(ctx, d, where);
  const filtered = q.filter === 'all' ? results : results.filter((r) => r.eligible === (q.filter === 'eligible'));
  const pageRows = filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
  const [members, applied] = await Promise.all([
    prisma.organizationMembership.findMany({
      where: { id: { in: pageRows.map((r) => r.membershipId) } },
      select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } },
    }),
    prisma.driveApplication.findMany({ where: { driveId: id, membershipId: { in: pageRows.map((r) => r.membershipId) } }, select: { membershipId: true, status: true } }),
  ]);
  const mm = new Map(members.map((m) => [m.id, m]));
  const am = new Map(applied.map((a) => [a.membershipId, a.status]));
  // Which rule knocks out the most students: useful when tuning criteria.
  const failures = new Map<string, number>();
  for (const r of results) for (const c of r.checks) if (!c.passed) failures.set(c.label, (failures.get(c.label) ?? 0) + 1);
  return {
    ...paged(
      pageRows.map((r) => {
        const m = mm.get(r.membershipId)!;
        return {
          membershipId: r.membershipId,
          fullName: m.user.fullName,
          studentId: m.studentId,
          department: m.department?.code ?? null,
          batch: m.batch?.name ?? null,
          eligible: r.eligible,
          failed: r.checks.filter((c) => !c.passed).map((c) => ({ label: c.label, reason: c.reason })),
          applicationStatus: am.get(r.membershipId) ?? null,
        };
      }),
      filtered.length,
      q,
    ),
    summary: { students: results.length, eligible: results.filter((r) => r.eligible).length, topBlockers: [...failures.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, count]) => ({ label, count })) },
  };
}

/** Live preview for the rule builder: counts without saving anything. */
export async function eligibilityPreview(ctx: OrgContext, input: z.infer<typeof eligibilityPreviewBody>) {
  assertStaff(ctx);
  await assertRuleRefs(ctx, input.eligibilityRules);
  const scope = membershipScopeWhere(ctx, 'student.profile.read') ?? membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  const { results } = await computeEligibility(ctx, { eligibilityRules: input.eligibilityRules, bypassPolicy: input.bypassPolicy, ctcMinLpa: input.ctcMinLpa ?? null, ctcMaxLpa: input.ctcMaxLpa ?? null, employmentType: input.employmentType }, scope);
  const perRule = new Map<string, { label: string; source: string; failed: number }>();
  for (const r of results) {
    for (const c of r.checks) {
      const k = `${c.source}:${c.label}`;
      const e = perRule.get(k) ?? { label: c.label, source: c.source, failed: 0 };
      if (!c.passed) e.failed++;
      perRule.set(k, e);
    }
  }
  return { students: results.length, eligible: results.filter((r) => r.eligible).length, rules: [...perRule.values()] };
}

// ───────────────────────── Policy ─────────────────────────

export async function getPolicy(ctx: OrgContext) {
  const p = await prisma.placementPolicy.findUnique({ where: { organizationId: ctx.organizationId } });
  return { rules: parseRules(p?.rules), acceptRule: p?.acceptRule ?? 'NONE', upgradeMinPercent: p?.upgradeMinPercent ?? null, upgradeMinCtcLpa: p?.upgradeMinCtcLpa ?? null, offerReplyDays: p?.offerReplyDays ?? null, updatedAt: p?.updatedAt ?? null };
}

export async function setPolicy(ctx: OrgContext, { rules, ...offerPolicy }: z.infer<typeof policyBody>, req: Request) {
  await assertRuleRefs(ctx, rules);
  await prisma.$transaction(async (tx) => {
    await tx.placementPolicy.upsert({
      where: { organizationId: ctx.organizationId },
      create: { organizationId: ctx.organizationId, rules: rules as unknown as Prisma.InputJsonValue, ...offerPolicy, updatedById: ctx.userId },
      update: { rules: rules as unknown as Prisma.InputJsonValue, ...offerPolicy, updatedById: ctx.userId },
    });
    await audit({ action: 'placement.policy_updated', entityType: 'PlacementPolicy', organizationId: ctx.organizationId, metadata: { rules: rules as unknown as Prisma.InputJsonValue, ...offerPolicy }, req }, tx);
  });
  return getPolicy(ctx);
}

// ───────────────────────── Statistics ─────────────────────────

/** The figures and their definitions live in figures.ts. A closed season answers with the numbers frozen on closing. */
export function placementStats(ctx: OrgContext, q: { batchId?: string; seasonId?: string }) {
  assertStaff(ctx);
  return cached(`pstats:${ctx.organizationId}:${ctx.userId}:${q.batchId ?? ''}:${q.seasonId ?? ''}`, 20_000, () => buildPlacementStats(ctx, q));
}

async function buildPlacementStats(ctx: OrgContext, q: { batchId?: string; seasonId?: string }) {
  const scope = membershipScopeWhere(ctx, 'placement.application.read') ?? membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) throw forbidden();
  const season = q.seasonId ? await loadSeason(ctx, q.seasonId) : null;
  const [live, drives] = await Promise.all([
    placementFigures(ctx.organizationId, { AND: [scope, cohortWhere({ batchId: q.batchId, years: season?.graduationYears })] }),
    prisma.placementDrive.groupBy({ by: ['status'], where: { organizationId: ctx.organizationId, deletedAt: null, ...(season ? { seasonId: season.id } : {}) }, _count: true }),
  ]);
  // The frozen figures cover the whole college, so someone who sees one department keeps the live view.
  const orgWide = ctx.permissions.get('placement.application.read')?.organization ?? false;
  const frozen = season?.closedAt && season.finalFigures && !q.batchId && orgWide ? (season.finalFigures as unknown as typeof live) : null;
  const { byBatch: _b, topRecruiters: _r, ctcBands: _c, ...f } = frozen ?? live;
  return {
    ...f,
    frozenAt: frozen ? season!.closedAt : null,
    drives: Object.fromEntries(drives.map((d) => [d.status, d._count])),
    byDepartment: f.byDepartment.map(({ name, ...d }) => ({ department: name, ...d })),
  };
}
