/**
 * Learning programmes: paths/courses → modules → items, milestones, enrolment and progress.
 * Content is managed by holders of preparation.program.create. Students see published programmes
 * whose audience (departments / batches) includes them.
 */
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged, toSkipTake } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile, storeFile } from '../../services/storage/index.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { assertStaff, audienceWhere, inAudience, isStaff, orgWide, pct, resolveTargets } from './common.js';
import type * as s from './learning.schemas.js';

const pathLink = (orgId: string, id: string) => `/app/org/${orgId}/learning/${id}`;

// ───────────────────────── Access helpers ─────────────────────────

async function loadPath(ctx: OrgContext, id: string) {
  const p = await prisma.learningPath.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!p) throw notFound('Learning programme');
  return p;
}

/** Editors: the creator, or anyone holding preparation.program.create organization-wide. */
function canEdit(ctx: OrgContext, p: { createdById: string }) {
  if (!ctx.permissions.has('preparation.program.create')) return false;
  return p.createdById === ctx.membershipId || orgWide(ctx, 'preparation.program.create');
}
async function editablePath(ctx: OrgContext, id: string) {
  const p = await loadPath(ctx, id);
  if (!canEdit(ctx, p)) throw forbidden('Only the creator or an organization-wide programme manager can edit this programme');
  return p;
}

/** Path visible to the caller: staff with read see published (and drafts they can edit); students see published + audience. */
async function visiblePath(ctx: OrgContext, id: string) {
  const p = await loadPath(ctx, id);
  if (isStaff(ctx)) {
    if (p.status !== 'PUBLISHED' && !canEdit(ctx, p) && !ctx.permissions.has('preparation.program.create')) throw notFound('Learning programme');
    return p;
  }
  const enrolled = await prisma.pathEnrollment.findUnique({ where: { pathId_membershipId: { pathId: id, membershipId: ctx.membershipId } } });
  if (p.status === 'PUBLISHED' && (inAudience(p, ctx) || enrolled)) return p;
  if (p.status === 'ARCHIVED' && enrolled) return p; // keep history readable
  throw notFound('Learning programme');
}

// ───────────────────────── Paths ─────────────────────────

export async function listPaths(ctx: OrgContext, q: z.infer<typeof s.pathListQuery>) {
  const where: Prisma.LearningPathWhereInput = { organizationId: ctx.organizationId, deletedAt: null };
  const and: Prisma.LearningPathWhereInput[] = [];
  if (isStaff(ctx)) {
    if (!ctx.permissions.has('preparation.program.create')) and.push({ status: 'PUBLISHED' });
    if (q.status) and.push({ status: q.status });
  } else {
    if (q.enrolled === 'true') and.push({ enrollments: { some: { membershipId: ctx.membershipId } } });
    else and.push({ OR: [{ status: 'PUBLISHED', ...audienceWhere(ctx) }, { enrollments: { some: { membershipId: ctx.membershipId } } }] });
    and.push({ status: { in: ['PUBLISHED', 'ARCHIVED'] } });
  }
  if (q.category) and.push({ category: q.category });
  if (q.q) and.push({ OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { summary: { contains: q.q, mode: 'insensitive' } }] });
  where.AND = and;
  const [rows, total] = await Promise.all([
    prisma.learningPath.findMany({
      where,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      ...toSkipTake(q),
      include: {
        _count: { select: { enrollments: true, milestones: true, modules: true } },
        modules: { select: { _count: { select: { items: true } } } },
        enrollments: { where: { membershipId: ctx.membershipId }, select: { enrolledAt: true, completedAt: true } },
      },
    }),
    prisma.learningPath.count({ where }),
  ]);
  // Learner progress for the caller's own enrolments.
  const enrolledIds = rows.filter((r) => r.enrollments.length).map((r) => r.id);
  const done = enrolledIds.length
    ? await prisma.itemProgress.groupBy({ by: ['itemId'], where: { membershipId: ctx.membershipId, item: { module: { pathId: { in: enrolledIds } } } } })
    : [];
  const doneByPath = new Map<string, number>();
  if (done.length) {
    const items = await prisma.learningItem.findMany({ where: { id: { in: done.map((d) => d.itemId) } }, select: { module: { select: { pathId: true } } } });
    for (const i of items) doneByPath.set(i.module.pathId, (doneByPath.get(i.module.pathId) ?? 0) + 1);
  }
  return paged(
    rows.map(({ modules, enrollments, _count, ...p }) => {
      const itemCount = modules.reduce((n, m) => n + m._count.items, 0);
      return {
        ...p,
        moduleCount: _count.modules,
        itemCount,
        milestoneCount: _count.milestones,
        enrolledCount: isStaff(ctx) ? _count.enrollments : undefined,
        canEdit: isStaff(ctx) && canEdit(ctx, p),
        myEnrollment: enrollments[0] ? { ...enrollments[0], progress: pct(doneByPath.get(p.id) ?? 0, itemCount) } : null,
      };
    }),
    total,
    q,
  );
}

export async function createPath(ctx: OrgContext, body: z.infer<typeof s.createPathBody>, req: Request) {
  assertStaff(ctx);
  await checkAudienceIds(ctx, body.departmentIds, body.batchIds);
  const p = await prisma.learningPath.create({ data: { ...body, organizationId: ctx.organizationId, createdById: ctx.membershipId } });
  await audit({ action: 'learning.path_created', entityType: 'LearningPath', entityId: p.id, organizationId: ctx.organizationId, metadata: { title: p.title }, req });
  return p;
}

async function checkAudienceIds(ctx: OrgContext, departmentIds?: string[], batchIds?: string[]) {
  if (departmentIds?.length && (await prisma.department.count({ where: { id: { in: departmentIds }, organizationId: ctx.organizationId } })) !== new Set(departmentIds).size) throw badRequest('Unknown department');
  if (batchIds?.length && (await prisma.batch.count({ where: { id: { in: batchIds }, organizationId: ctx.organizationId } })) !== new Set(batchIds).size) throw badRequest('Unknown batch');
}

export async function updatePath(ctx: OrgContext, id: string, body: z.infer<typeof s.updatePathBody>) {
  await editablePath(ctx, id);
  await checkAudienceIds(ctx, body.departmentIds, body.batchIds);
  return prisma.learningPath.update({ where: { id }, data: body });
}

export async function setPathStatus(ctx: OrgContext, id: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED', req: Request) {
  const p = await editablePath(ctx, id);
  if (status === 'PUBLISHED') {
    const items = await prisma.learningItem.count({ where: { module: { pathId: id } } });
    if (!items) throw conflict('Add at least one learning item before publishing');
  }
  if (status === 'DRAFT' && p.status !== 'DRAFT' && (await prisma.pathEnrollment.count({ where: { pathId: id } }))) {
    throw conflict('Students are enrolled; archive the programme instead of moving it back to draft');
  }
  const updated = await prisma.learningPath.update({ where: { id }, data: { status, publishedAt: status === 'PUBLISHED' ? (p.publishedAt ?? new Date()) : p.publishedAt } });
  await audit({ action: 'learning.path_status', entityType: 'LearningPath', entityId: id, organizationId: ctx.organizationId, metadata: { from: p.status, to: status }, req });
  return updated;
}

export async function deletePath(ctx: OrgContext, id: string, req: Request) {
  await editablePath(ctx, id);
  if (await prisma.pathEnrollment.count({ where: { pathId: id } })) throw conflict('Students are enrolled; archive the programme instead');
  await prisma.learningPath.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit({ action: 'learning.path_deleted', entityType: 'LearningPath', entityId: id, organizationId: ctx.organizationId, req });
}

/** Full programme view. Students additionally get their own progress and milestone states. */
export async function getPath(ctx: OrgContext, id: string) {
  const p = await visiblePath(ctx, id);
  const [modules, milestones, enrollment, enrolledCount] = await Promise.all([
    prisma.learningModule.findMany({
      where: { pathId: id },
      orderBy: { position: 'asc' },
      include: {
        items: {
          orderBy: { position: 'asc' },
          include: { file: { select: { id: true, originalName: true, sizeBytes: true } }, assessment: { select: { id: true, title: true, status: true, durationMinutes: true } } },
        },
      },
    }),
    prisma.milestone.findMany({ where: { pathId: id }, orderBy: [{ position: 'asc' }] }),
    prisma.pathEnrollment.findUnique({ where: { pathId_membershipId: { pathId: id, membershipId: ctx.membershipId } } }),
    prisma.pathEnrollment.count({ where: { pathId: id } }),
  ]);
  const itemIds = modules.flatMap((m) => m.items.map((i) => i.id));
  let completed = new Set<string>();
  let milestoneState: Record<string, unknown> = {};
  if (enrollment) {
    const prog = await prisma.itemProgress.findMany({ where: { membershipId: ctx.membershipId, itemId: { in: itemIds } }, select: { itemId: true } });
    completed = new Set(prog.map((x) => x.itemId));
    milestoneState = await milestoneStates(ctx.membershipId, milestones, completed);
  }
  const editable = isStaff(ctx) && canEdit(ctx, p);
  return {
    ...p,
    canEdit: editable,
    canEnrollOthers: isStaff(ctx) && ctx.permissions.has('preparation.task.assign') && p.status === 'PUBLISHED',
    canViewProgress: isStaff(ctx) && (ctx.permissions.has('preparation.task.assign') || ctx.permissions.has('preparation.task.review') || ctx.permissions.has('student.profile.read')),
    enrolledCount: isStaff(ctx) ? enrolledCount : undefined,
    modules: modules.map((m) => ({
      ...m,
      items: m.items.map((i) => ({
        ...i,
        // students only see published linked assessments
        assessment: i.assessment && (isStaff(ctx) || i.assessment.status === 'PUBLISHED') ? i.assessment : null,
        completed: completed.has(i.id),
      })),
    })),
    milestones: milestones.map((m) => ({ ...m, mine: milestoneState[m.id] ?? null })),
    enrollment: enrollment ? { ...enrollment, progress: pct(completed.size, itemIds.length), completedItems: completed.size, totalItems: itemIds.length } : null,
  };
}

type MilestoneRow = { id: string; requiredItemIds: string[]; submissionRequired: boolean };
async function milestoneStates(membershipId: string, milestones: MilestoneRow[], completed: Set<string>) {
  if (!milestones.length) return {};
  const [progress, subs] = await Promise.all([
    prisma.milestoneProgress.findMany({ where: { membershipId, milestoneId: { in: milestones.map((m) => m.id) } } }),
    prisma.submission.findMany({ where: { membershipId, milestoneId: { in: milestones.map((m) => m.id) } }, orderBy: { version: 'desc' }, include: { file: { select: { id: true, originalName: true } } } }),
  ]);
  const out: Record<string, unknown> = {};
  for (const m of milestones) {
    const pr = progress.find((x) => x.milestoneId === m.id);
    const requiredDone = m.requiredItemIds.filter((i) => completed.has(i)).length;
    out[m.id] = {
      status: pr?.status ?? (requiredDone ? 'IN_PROGRESS' : 'NOT_STARTED'),
      completedAt: pr?.completedAt ?? null,
      feedback: pr?.feedback ?? null,
      requiredDone,
      requiredTotal: m.requiredItemIds.length,
      submissions: subs.filter((x) => x.milestoneId === m.id),
    };
  }
  return out;
}

// ───────────────────────── Modules & items ─────────────────────────

export async function addModule(ctx: OrgContext, pathId: string, body: z.infer<typeof s.moduleBody>) {
  await editablePath(ctx, pathId);
  const last = await prisma.learningModule.aggregate({ where: { pathId }, _max: { position: true } });
  return prisma.learningModule.create({ data: { ...body, pathId, position: (last._max.position ?? -1) + 1 } });
}
async function moduleOf(pathId: string, moduleId: string) {
  const m = await prisma.learningModule.findFirst({ where: { id: moduleId, pathId } });
  if (!m) throw notFound('Module');
  return m;
}
export async function updateModule(ctx: OrgContext, pathId: string, moduleId: string, body: Partial<z.infer<typeof s.moduleBody>>) {
  await editablePath(ctx, pathId);
  await moduleOf(pathId, moduleId);
  return prisma.learningModule.update({ where: { id: moduleId }, data: body });
}
export async function deleteModule(ctx: OrgContext, pathId: string, moduleId: string) {
  await editablePath(ctx, pathId);
  await moduleOf(pathId, moduleId);
  const files = await prisma.learningItem.findMany({ where: { moduleId, fileId: { not: null } }, select: { id: true, fileId: true } });
  await removeFromMilestones(pathId, (await prisma.learningItem.findMany({ where: { moduleId }, select: { id: true } })).map((i) => i.id));
  await prisma.learningModule.delete({ where: { id: moduleId } });
  for (const f of files) await deleteStoredFile(f.fileId!);
}
export async function reorderModules(ctx: OrgContext, pathId: string, ids: string[]) {
  await editablePath(ctx, pathId);
  const existing = await prisma.learningModule.findMany({ where: { pathId }, select: { id: true } });
  if (existing.length !== ids.length || !existing.every((e) => ids.includes(e.id))) throw badRequest('Send every module id exactly once');
  await prisma.$transaction(ids.map((id, position) => prisma.learningModule.update({ where: { id }, data: { position } })));
}

async function checkAssessmentLink(ctx: OrgContext, assessmentId: string | null | undefined) {
  if (!assessmentId) return;
  const a = await prisma.assessment.findFirst({ where: { id: assessmentId, organizationId: ctx.organizationId, deletedAt: null } });
  if (!a) throw badRequest('Unknown assessment');
}

export async function addItem(ctx: OrgContext, pathId: string, moduleId: string, body: z.infer<typeof s.itemBody>) {
  await editablePath(ctx, pathId);
  await moduleOf(pathId, moduleId);
  await checkAssessmentLink(ctx, body.kind === 'ASSESSMENT' ? body.assessmentId : null);
  const last = await prisma.learningItem.aggregate({ where: { moduleId }, _max: { position: true } });
  return prisma.learningItem.create({
    data: {
      moduleId,
      kind: body.kind,
      title: body.title,
      body: body.body ?? null,
      url: body.kind === 'VIDEO' || body.kind === 'LINK' ? body.url : null,
      assessmentId: body.kind === 'ASSESSMENT' ? body.assessmentId : null,
      durationMinutes: body.durationMinutes ?? null,
      position: (last._max.position ?? -1) + 1,
    },
  });
}
async function itemOf(pathId: string, itemId: string) {
  const i = await prisma.learningItem.findFirst({ where: { id: itemId, module: { pathId } } });
  if (!i) throw notFound('Item');
  return i;
}
export async function updateItem(ctx: OrgContext, pathId: string, itemId: string, body: z.infer<typeof s.updateItemBody>) {
  await editablePath(ctx, pathId);
  const i = await itemOf(pathId, itemId);
  if ((i.kind === 'VIDEO' || i.kind === 'LINK') && body.url === null) throw badRequest('A link is required');
  if (i.kind === 'ASSESSMENT') await checkAssessmentLink(ctx, body.assessmentId);
  return prisma.learningItem.update({
    where: { id: itemId },
    data: {
      title: body.title,
      body: body.body,
      url: i.kind === 'VIDEO' || i.kind === 'LINK' ? body.url : undefined,
      assessmentId: i.kind === 'ASSESSMENT' ? (body.assessmentId ?? undefined) : undefined,
      durationMinutes: body.durationMinutes,
    },
  });
}
async function removeFromMilestones(pathId: string, itemIds: string[]) {
  if (!itemIds.length) return;
  const ms = await prisma.milestone.findMany({ where: { pathId, requiredItemIds: { hasSome: itemIds } } });
  for (const m of ms) await prisma.milestone.update({ where: { id: m.id }, data: { requiredItemIds: m.requiredItemIds.filter((x) => !itemIds.includes(x)) } });
}
export async function deleteItem(ctx: OrgContext, pathId: string, itemId: string) {
  await editablePath(ctx, pathId);
  const i = await itemOf(pathId, itemId);
  await removeFromMilestones(pathId, [itemId]);
  await prisma.learningItem.delete({ where: { id: itemId } });
  if (i.fileId) await deleteStoredFile(i.fileId);
}
export async function reorderItems(ctx: OrgContext, pathId: string, moduleId: string, ids: string[]) {
  await editablePath(ctx, pathId);
  await moduleOf(pathId, moduleId);
  const existing = await prisma.learningItem.findMany({ where: { moduleId }, select: { id: true } });
  if (existing.length !== ids.length || !existing.every((e) => ids.includes(e.id))) throw badRequest('Send every item id exactly once');
  await prisma.$transaction(ids.map((id, position) => prisma.learningItem.update({ where: { id }, data: { position } })));
}
export async function uploadItemFile(ctx: OrgContext, pathId: string, itemId: string, data: Buffer, name: string | undefined) {
  await editablePath(ctx, pathId);
  const i = await itemOf(pathId, itemId);
  if (i.kind !== 'PDF') throw badRequest('Only PDF items take a file');
  await prisma.$transaction(async (tx) => {
    const f = await storeFile(tx, { organizationId: ctx.organizationId, ownerUserId: ctx.userId, purpose: 'LEARNING_RESOURCE', originalName: name, data });
    await tx.learningItem.update({ where: { id: itemId }, data: { fileId: f.id } });
  });
  if (i.fileId) await deleteStoredFile(i.fileId);
}

// ───────────────────────── Milestones ─────────────────────────

async function checkRequiredItems(pathId: string, ids: string[] | undefined) {
  if (!ids?.length) return;
  const n = await prisma.learningItem.count({ where: { id: { in: ids }, module: { pathId } } });
  if (n !== new Set(ids).size) throw badRequest('Required activities must be items of this programme');
}
export async function addMilestone(ctx: OrgContext, pathId: string, body: z.infer<typeof s.milestoneBody>) {
  await editablePath(ctx, pathId);
  await checkRequiredItems(pathId, body.requiredItemIds);
  if (!body.submissionRequired && !body.requiredItemIds.length) throw badRequest('A milestone needs required activities, a submission, or both');
  const last = await prisma.milestone.aggregate({ where: { pathId }, _max: { position: true } });
  return prisma.milestone.create({ data: { ...body, pathId, position: (last._max.position ?? -1) + 1 } });
}
export async function updateMilestone(ctx: OrgContext, pathId: string, id: string, body: z.infer<typeof s.updateMilestoneBody>) {
  await editablePath(ctx, pathId);
  const m = await prisma.milestone.findFirst({ where: { id, pathId } });
  if (!m) throw notFound('Milestone');
  await checkRequiredItems(pathId, body.requiredItemIds);
  const next = { submissionRequired: body.submissionRequired ?? m.submissionRequired, requiredItemIds: body.requiredItemIds ?? m.requiredItemIds };
  if (!next.submissionRequired && !next.requiredItemIds.length) throw badRequest('A milestone needs required activities, a submission, or both');
  return prisma.milestone.update({ where: { id }, data: body });
}
export async function deleteMilestone(ctx: OrgContext, pathId: string, id: string) {
  await editablePath(ctx, pathId);
  const m = await prisma.milestone.findFirst({ where: { id, pathId } });
  if (!m) throw notFound('Milestone');
  const files = await prisma.submission.findMany({ where: { milestoneId: id, fileId: { not: null } }, select: { fileId: true } });
  await prisma.milestone.delete({ where: { id } });
  for (const f of files) await deleteStoredFile(f.fileId!);
}

// ───────────────────────── Enrolment ─────────────────────────

export async function selfEnroll(ctx: OrgContext, pathId: string) {
  if (isStaff(ctx)) throw forbidden('Staff enrol students from the programme page');
  const p = await visiblePath(ctx, pathId);
  if (p.status !== 'PUBLISHED') throw conflict('This programme is not open for enrolment');
  if (!p.allowSelfEnroll) throw forbidden('Your placement office enrols students in this programme');
  await prisma.pathEnrollment.upsert({ where: { pathId_membershipId: { pathId, membershipId: ctx.membershipId } }, create: { pathId, membershipId: ctx.membershipId, source: 'SELF' }, update: {} });
}

export async function leavePath(ctx: OrgContext, pathId: string) {
  const e = await prisma.pathEnrollment.findUnique({ where: { pathId_membershipId: { pathId, membershipId: ctx.membershipId } } });
  if (!e) throw notFound('Enrolment');
  if (e.source === 'ASSIGNED') throw forbidden('You were enrolled by your placement office and can’t leave this programme');
  await prisma.pathEnrollment.delete({ where: { id: e.id } });
}

export async function enrollStudents(ctx: OrgContext, pathId: string, body: z.infer<typeof s.enrollBody>, req: Request) {
  assertStaff(ctx);
  const p = await loadPath(ctx, pathId);
  if (p.status !== 'PUBLISHED') throw conflict('Publish the programme before enrolling students');
  const { members } = await resolveTargets(ctx, 'preparation.task.assign', body.type, body.refIds);
  const existing = new Set((await prisma.pathEnrollment.findMany({ where: { pathId, membershipId: { in: members.map((m) => m.id) } }, select: { membershipId: true } })).map((e) => e.membershipId));
  const fresh = members.filter((m) => !existing.has(m.id));
  await prisma.$transaction(async (tx) => {
    // Assigned enrolment can't be left by the student; upgrade existing self-enrolments too.
    await tx.pathEnrollment.updateMany({ where: { pathId, membershipId: { in: [...existing] } }, data: { source: 'ASSIGNED', enrolledById: ctx.membershipId } });
    await tx.pathEnrollment.createMany({ data: fresh.map((m) => ({ pathId, membershipId: m.id, source: 'ASSIGNED', enrolledById: ctx.membershipId })), skipDuplicates: true });
    await notify({ userIds: fresh.map((m) => m.userId), organizationId: ctx.organizationId, type: 'learning.enrolled', title: `You’ve been enrolled in “${p.title}”`, link: pathLink(ctx.organizationId, pathId) }, tx);
    await audit({ action: 'learning.enrolled', entityType: 'LearningPath', entityId: pathId, organizationId: ctx.organizationId, metadata: { type: body.type, added: fresh.length, matched: members.length }, req }, tx);
  });
  return { matched: members.length, added: fresh.length };
}

/** Per-student progress for students in the caller's scope. */
export async function pathProgress(ctx: OrgContext, pathId: string, q: { page: number; pageSize: number; q?: string }) {
  assertStaff(ctx);
  await loadPath(ctx, pathId);
  const scope = membershipScopeWhere(ctx, 'preparation.task.assign') ?? membershipScopeWhere(ctx, 'preparation.task.review') ?? membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) throw forbidden();
  const mWhere: Prisma.OrganizationMembershipWhereInput[] = [scope];
  if (q.q) mWhere.push({ OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { studentId: { contains: q.q, mode: 'insensitive' } }] });
  const where: Prisma.PathEnrollmentWhereInput = { pathId, membership: { AND: mWhere } };
  const [rows, total, totalItems, milestones] = await Promise.all([
    prisma.pathEnrollment.findMany({ where, orderBy: { enrolledAt: 'asc' }, ...toSkipTake(q), include: { membership: { select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } } } }),
    prisma.pathEnrollment.count({ where }),
    prisma.learningItem.count({ where: { module: { pathId } } }),
    prisma.milestone.count({ where: { pathId } }),
  ]);
  const ids = rows.map((r) => r.membershipId);
  const [itemDone, msDone, lastActivity] = await Promise.all([
    prisma.itemProgress.groupBy({ by: ['membershipId'], where: { membershipId: { in: ids }, item: { module: { pathId } } }, _count: true }),
    prisma.milestoneProgress.groupBy({ by: ['membershipId'], where: { membershipId: { in: ids }, status: 'COMPLETED', milestone: { pathId } }, _count: true }),
    prisma.itemProgress.groupBy({ by: ['membershipId'], where: { membershipId: { in: ids }, item: { module: { pathId } } }, _max: { completedAt: true } }),
  ]);
  return {
    ...paged(
      rows.map((r) => {
        const done = itemDone.find((x) => x.membershipId === r.membershipId)?._count ?? 0;
        return {
          membershipId: r.membershipId,
          fullName: r.membership.user.fullName,
          studentId: r.membership.studentId,
          department: r.membership.department?.code ?? null,
          batch: r.membership.batch?.name ?? null,
          source: r.source,
          enrolledAt: r.enrolledAt,
          completedAt: r.completedAt,
          itemsDone: done,
          progress: pct(done, totalItems),
          milestonesDone: msDone.find((x) => x.membershipId === r.membershipId)?._count ?? 0,
          lastActivityAt: lastActivity.find((x) => x.membershipId === r.membershipId)?._max.completedAt ?? null,
        };
      }),
      total,
      q,
    ),
    totalItems,
    totalMilestones: milestones,
  };
}

// ───────────────────────── Progress ─────────────────────────

async function enrolledPath(ctx: OrgContext, pathId: string) {
  const e = await prisma.pathEnrollment.findUnique({ where: { pathId_membershipId: { pathId, membershipId: ctx.membershipId } }, include: { path: true } });
  if (!e || e.path.deletedAt || e.path.organizationId !== ctx.organizationId) throw notFound('Enrolment');
  if (e.path.status !== 'PUBLISHED') throw conflict('This programme is no longer active');
  return e;
}

export async function setItemComplete(ctx: OrgContext, pathId: string, itemId: string, done: boolean) {
  await enrolledPath(ctx, pathId);
  const item = await itemOf(pathId, itemId);
  if (item.kind === 'ASSESSMENT') throw badRequest('Assessment items complete automatically when you submit the assessment');
  await prisma.$transaction(async (tx) => {
    if (done) await tx.itemProgress.upsert({ where: { itemId_membershipId: { itemId, membershipId: ctx.membershipId } }, create: { itemId, membershipId: ctx.membershipId }, update: {} });
    else await tx.itemProgress.deleteMany({ where: { itemId, membershipId: ctx.membershipId } });
    await recomputePathProgress(tx, pathId, ctx.membershipId, ctx.organizationId);
  });
}

/**
 * Re-evaluate milestones that only need activities, and the enrolment's completion. Milestones
 * with a submission complete only when a reviewer approves the submission.
 */
export async function recomputePathProgress(tx: Tx, pathId: string, membershipId: string, organizationId: string) {
  const [items, done, milestones, progress] = await Promise.all([
    tx.learningItem.findMany({ where: { module: { pathId } }, select: { id: true } }),
    tx.itemProgress.findMany({ where: { membershipId, item: { module: { pathId } } }, select: { itemId: true } }),
    tx.milestone.findMany({ where: { pathId } }),
    tx.milestoneProgress.findMany({ where: { membershipId, milestone: { pathId } } }),
  ]);
  const doneSet = new Set(done.map((d) => d.itemId));
  let allMilestones = true;
  const newlyCompleted: string[] = [];
  for (const m of milestones) {
    const pr = progress.find((p) => p.milestoneId === m.id);
    const itemsOk = m.requiredItemIds.every((i) => doneSet.has(i));
    if (!m.submissionRequired) {
      if (itemsOk && pr?.status !== 'COMPLETED') {
        await tx.milestoneProgress.upsert({ where: { milestoneId_membershipId: { milestoneId: m.id, membershipId } }, create: { milestoneId: m.id, membershipId, status: 'COMPLETED', completedAt: new Date() }, update: { status: 'COMPLETED', completedAt: new Date() } });
        newlyCompleted.push(m.title);
      } else if (!itemsOk && pr?.status === 'COMPLETED') {
        await tx.milestoneProgress.update({ where: { id: pr.id }, data: { status: 'IN_PROGRESS', completedAt: null } });
      }
      if (!itemsOk) allMilestones = false;
    } else if (pr?.status !== 'COMPLETED') allMilestones = false;
  }
  const complete = items.length > 0 && items.every((i) => doneSet.has(i.id)) && allMilestones;
  await tx.pathEnrollment.updateMany({ where: { pathId, membershipId, completedAt: complete ? null : { not: null } }, data: { completedAt: complete ? new Date() : null } });
  if (newlyCompleted.length) {
    const m = await tx.organizationMembership.findUnique({ where: { id: membershipId }, select: { userId: true } });
    if (m) await notify({ userIds: [m.userId], organizationId, type: 'learning.milestone', title: `Milestone completed: ${newlyCompleted[0]}${newlyCompleted.length > 1 ? ` (+${newlyCompleted.length - 1})` : ''}`, link: pathLink(organizationId, pathId) }, tx);
  }
}

/** Called when an assessment attempt is graded: completes ASSESSMENT items linked to it. */
export async function onAssessmentGraded(tx: Tx, a: { organizationId: string; assessmentId: string; membershipId: string; passed: boolean | null }) {
  if (a.passed === false) return;
  const items = await tx.learningItem.findMany({
    where: { assessmentId: a.assessmentId, module: { path: { organizationId: a.organizationId, enrollments: { some: { membershipId: a.membershipId } } } } },
    select: { id: true, module: { select: { pathId: true } } },
  });
  for (const i of items) {
    await tx.itemProgress.upsert({ where: { itemId_membershipId: { itemId: i.id, membershipId: a.membershipId } }, create: { itemId: i.id, membershipId: a.membershipId }, update: {} });
  }
  for (const pathId of new Set(items.map((i) => i.module.pathId))) await recomputePathProgress(tx, pathId, a.membershipId, a.organizationId);
}

// ───────────────────────── Milestone submissions ─────────────────────────

export async function submitMilestone(ctx: OrgContext, pathId: string, milestoneId: string, body: z.infer<typeof s.submissionBody>) {
  await enrolledPath(ctx, pathId);
  const m = await prisma.milestone.findFirst({ where: { id: milestoneId, pathId } });
  if (!m) throw notFound('Milestone');
  if (!m.submissionRequired) throw badRequest('This milestone completes automatically when its activities are done');
  const done = await prisma.itemProgress.count({ where: { membershipId: ctx.membershipId, itemId: { in: m.requiredItemIds } } });
  if (done < m.requiredItemIds.length) throw conflict('Complete the required activities before submitting');
  const pr = await prisma.milestoneProgress.findUnique({ where: { milestoneId_membershipId: { milestoneId, membershipId: ctx.membershipId } } });
  if (pr?.status === 'COMPLETED') throw conflict('This milestone is already completed');
  if (pr?.status === 'SUBMITTED') throw conflict('Your submission is waiting for review');
  return prisma.$transaction(async (tx) => {
    const last = await tx.submission.aggregate({ where: { milestoneId, membershipId: ctx.membershipId }, _max: { version: true } });
    const sub = await tx.submission.create({ data: { organizationId: ctx.organizationId, membershipId: ctx.membershipId, milestoneId, version: (last._max.version ?? 0) + 1, text: body.text ?? null, linkUrl: body.linkUrl ?? null } });
    await tx.milestoneProgress.upsert({ where: { milestoneId_membershipId: { milestoneId, membershipId: ctx.membershipId } }, create: { milestoneId, membershipId: ctx.membershipId, status: 'SUBMITTED' }, update: { status: 'SUBMITTED' } });
    return sub;
  });
}

// ───────────────────────── Student dashboard ─────────────────────────

export async function myDashboard(ctx: OrgContext) {
  if (isStaff(ctx)) throw forbidden();
  const now = new Date();
  const [enrollments, tasks, attempts, recentItems, completedMilestones, openAssessments] = await Promise.all([
    prisma.pathEnrollment.findMany({ where: { membershipId: ctx.membershipId, path: { deletedAt: null } }, orderBy: { enrolledAt: 'desc' }, include: { path: { select: { id: true, title: true, kind: true, category: true, status: true, milestones: { where: { dueAt: { not: null } }, select: { id: true, title: true, dueAt: true } }, modules: { select: { _count: { select: { items: true } } } } } } } }),
    prisma.taskAssignee.findMany({ where: { membershipId: ctx.membershipId, status: { in: ['ASSIGNED', 'CHANGES_REQUESTED', 'SUBMITTED'] }, task: { status: 'ACTIVE' } }, orderBy: { task: { dueAt: { sort: 'asc', nulls: 'last' } } }, take: 20, include: { task: { select: { id: true, title: true, dueAt: true, completionMode: true } } } }),
    prisma.assessmentAttempt.findMany({ where: { membershipId: ctx.membershipId, status: { not: 'IN_PROGRESS' } }, orderBy: { submittedAt: 'desc' }, take: 10, include: { assessment: { select: { id: true, title: true, resultVisibility: true, availableUntil: true, status: true } } } }),
    prisma.itemProgress.findMany({ where: { membershipId: ctx.membershipId }, orderBy: { completedAt: 'desc' }, take: 10, include: { item: { select: { title: true, kind: true, module: { select: { path: { select: { id: true, title: true } } } } } } } }),
    prisma.milestoneProgress.findMany({ where: { membershipId: ctx.membershipId, status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, take: 10, include: { milestone: { select: { title: true, path: { select: { id: true, title: true } } } } } }),
    prisma.assessment.findMany({ where: { organizationId: ctx.organizationId, deletedAt: null, status: 'PUBLISHED', availableUntil: { gt: now }, ...audienceWhere(ctx), attempts: { none: { membershipId: ctx.membershipId } } }, orderBy: { availableUntil: 'asc' }, take: 10, select: { id: true, title: true, availableUntil: true } }),
  ]);
  const pathIds = enrollments.map((e) => e.pathId);
  const [done, msProgress] = await Promise.all([
    prisma.itemProgress.findMany({ where: { membershipId: ctx.membershipId, item: { module: { pathId: { in: pathIds } } } }, select: { item: { select: { module: { select: { pathId: true } } } } } }),
    prisma.milestoneProgress.findMany({ where: { membershipId: ctx.membershipId, milestone: { pathId: { in: pathIds } } }, select: { milestoneId: true, status: true } }),
  ]);
  const doneBy = new Map<string, number>();
  for (const d of done) doneBy.set(d.item.module.pathId, (doneBy.get(d.item.module.pathId) ?? 0) + 1);
  const completedMs = new Set(msProgress.filter((m) => m.status === 'COMPLETED').map((m) => m.milestoneId));

  const deadlines = [
    ...tasks.filter((t) => t.task.dueAt && t.status !== 'SUBMITTED').map((t) => ({ kind: 'TASK' as const, id: t.id, title: t.task.title, dueAt: t.task.dueAt!, link: `/learning/tasks/mine/${t.id}` })),
    ...enrollments.filter((e) => e.path.status === 'PUBLISHED').flatMap((e) => e.path.milestones.filter((m) => !completedMs.has(m.id)).map((m) => ({ kind: 'MILESTONE' as const, id: m.id, title: `${m.title} · ${e.path.title}`, dueAt: m.dueAt!, link: `/learning/${e.pathId}` }))),
    ...openAssessments.map((a) => ({ kind: 'ASSESSMENT' as const, id: a.id, title: a.title, dueAt: a.availableUntil!, link: `/assessments/${a.id}` })),
  ]
    .filter((d) => d.dueAt >= new Date(now.getTime() - 7 * 86_400_000))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .slice(0, 12);

  const visibleScore = (a: (typeof attempts)[number]) =>
    a.assessment.resultVisibility === 'IMMEDIATE' || (a.assessment.resultVisibility === 'AFTER_CLOSE' && (a.assessment.status === 'CLOSED' || (a.assessment.availableUntil && a.assessment.availableUntil < now)));

  const history = [
    ...recentItems.map((r) => ({ at: r.completedAt, kind: 'ITEM', title: r.item.title, context: r.item.module.path.title, link: `/learning/${r.item.module.path.id}` })),
    ...completedMilestones.map((m) => ({ at: m.completedAt!, kind: 'MILESTONE', title: m.milestone.title, context: m.milestone.path.title, link: `/learning/${m.milestone.path.id}` })),
    ...attempts.map((a) => ({ at: a.submittedAt!, kind: 'ASSESSMENT', title: a.assessment.title, context: visibleScore(a) && a.percent !== null ? `${Math.round(a.percent)}%` : 'Submitted', link: `/assessments/${a.assessment.id}/attempts/${a.id}` })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 15);

  return {
    enrollments: enrollments.map((e) => {
      const total = e.path.modules.reduce((n, m) => n + m._count.items, 0);
      return { pathId: e.pathId, title: e.path.title, kind: e.path.kind, category: e.path.category, status: e.path.status, source: e.source, completedAt: e.completedAt, progress: pct(doneBy.get(e.pathId) ?? 0, total), itemsDone: doneBy.get(e.pathId) ?? 0, totalItems: total, milestonesTotal: e.path.milestones.length };
    }),
    activeTasks: tasks.map((t) => ({ id: t.id, taskId: t.task.id, title: t.task.title, dueAt: t.task.dueAt, status: t.status, completionMode: t.task.completionMode })),
    deadlines,
    completedMilestones: completedMilestones.map((m) => ({ title: m.milestone.title, pathId: m.milestone.path.id, pathTitle: m.milestone.path.title, completedAt: m.completedAt })),
    scores: attempts.map((a) => ({ attemptId: a.id, assessmentId: a.assessment.id, title: a.assessment.title, submittedAt: a.submittedAt, status: a.status, percent: visibleScore(a) ? a.percent : null, passed: visibleScore(a) ? a.passed : null, pendingReview: a.pendingReview > 0 })),
    history,
  };
}

/** Download permission for learning-resource PDFs. */
export async function canDownloadLearningFile(ctx: OrgContext, fileId: string) {
  const item = await prisma.learningItem.findFirst({ where: { fileId, module: { path: { organizationId: ctx.organizationId, deletedAt: null } } }, select: { module: { select: { pathId: true } } } });
  if (!item) return false;
  try {
    await visiblePath(ctx, item.module.pathId);
    return true;
  } catch {
    return false;
  }
}

/** Staff overview of the skill-development area. */
export async function staffOverview(ctx: OrgContext) {
  assertStaff(ctx);
  const scope = membershipScopeWhere(ctx, 'preparation.task.review') ?? membershipScopeWhere(ctx, 'preparation.task.assign') ?? membershipScopeWhere(ctx, 'student.profile.read');
  const inScope: Prisma.OrganizationMembershipWhereInput = scope ?? { id: '__none__' };
  const now = new Date();
  const [paths, enrolled, pendingReviews, activeTasks, overdue] = await Promise.all([
    prisma.learningPath.groupBy({ by: ['status'], where: { organizationId: ctx.organizationId, deletedAt: null }, _count: true }),
    prisma.pathEnrollment.count({ where: { membership: inScope, path: { organizationId: ctx.organizationId, deletedAt: null } } }),
    prisma.submission.count({ where: { organizationId: ctx.organizationId, status: 'SUBMITTED', membership: inScope } }),
    prisma.task.count({ where: { organizationId: ctx.organizationId, status: 'ACTIVE' } }),
    prisma.taskAssignee.count({ where: { membership: inScope, status: { in: ['ASSIGNED', 'CHANGES_REQUESTED'] }, task: { organizationId: ctx.organizationId, status: 'ACTIVE', dueAt: { lt: now } } } }),
  ]);
  return {
    paths: Object.fromEntries(paths.map((p) => [p.status, p._count])),
    enrolledStudents: enrolled,
    pendingReviews,
    activeTasks,
    overdueAssignments: overdue,
    canReview: ctx.permissions.has('preparation.task.review'),
    canAssign: ctx.permissions.has('preparation.task.assign'),
    canCreate: ctx.permissions.has('preparation.program.create'),
  };
}

