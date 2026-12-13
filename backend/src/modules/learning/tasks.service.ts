/**
 * Tasks with hierarchical delegation (TPO Head → Faculty → Department coordinator → students),
 * student groups, submissions and reviews (tasks and milestones share the review flow).
 *
 * Who may do what on a task:
 *  - manage (edit, close): creator, or preparation.task.assign organization-wide
 *  - assign students:      creator / delegate / org-wide assigner — always limited to their own scope
 *  - delegate:             creator, or a delegate whose delegation allows re-delegation
 *  - review submissions:   preparation.task.review whose scope covers the student AND
 *                          (creator / delegate / org-wide reviewer)
 */
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged, toSkipTake } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile, storeFile } from '../../services/storage/index.js';
import { loadOrgContext, membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { assertStaff, isStaff, orgWide, resolveTargets, studentInScope } from './common.js';
import { recomputePathProgress } from './paths.service.js';
import type * as s from './learning.schemas.js';

const taskLink = (orgId: string, id: string) => `/app/org/${orgId}/learning/tasks/${id}`;
const myTaskLink = (orgId: string, assigneeId: string) => `/app/org/${orgId}/learning/tasks/mine/${assigneeId}`;

// ───────────────────────── Groups ─────────────────────────

export async function listGroups(ctx: OrgContext) {
  assertStaff(ctx);
  if (!ctx.permissions.has('preparation.task.assign')) throw forbidden();
  const scope = membershipScopeWhere(ctx, 'preparation.task.assign')!;
  const groups = await prisma.studentGroup.findMany({ where: { organizationId: ctx.organizationId, deletedAt: null }, orderBy: { name: 'asc' }, include: { _count: { select: { members: true } } } });
  const visible = await prisma.studentGroupMember.groupBy({ by: ['groupId'], where: { groupId: { in: groups.map((g) => g.id) }, membership: scope }, _count: true });
  return groups.map(({ _count, ...g }) => ({ ...g, memberCount: _count.members, membersInMyScope: visible.find((v) => v.groupId === g.id)?._count ?? 0, canEdit: g.createdById === ctx.membershipId || orgWide(ctx, 'preparation.task.assign') }));
}

async function editableGroup(ctx: OrgContext, id: string) {
  assertStaff(ctx);
  const g = await prisma.studentGroup.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!g) throw notFound('Group');
  if (g.createdById !== ctx.membershipId && !orgWide(ctx, 'preparation.task.assign')) throw forbidden('Only the group’s creator can change it');
  return g;
}

export async function createGroup(ctx: OrgContext, body: z.infer<typeof s.groupBody>) {
  assertStaff(ctx);
  if (!ctx.permissions.has('preparation.task.assign')) throw forbidden();
  return prisma.studentGroup.create({ data: { ...body, organizationId: ctx.organizationId, createdById: ctx.membershipId } });
}
export async function updateGroup(ctx: OrgContext, id: string, body: Partial<z.infer<typeof s.groupBody>>) {
  await editableGroup(ctx, id);
  return prisma.studentGroup.update({ where: { id }, data: body });
}
export async function deleteGroup(ctx: OrgContext, id: string) {
  await editableGroup(ctx, id);
  await prisma.studentGroup.update({ where: { id }, data: { deletedAt: new Date() } });
}
export async function groupMembers(ctx: OrgContext, id: string) {
  assertStaff(ctx);
  const g = await prisma.studentGroup.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!g) throw notFound('Group');
  const scope = membershipScopeWhere(ctx, 'preparation.task.assign');
  if (!scope) throw forbidden();
  const [rows, hidden] = await Promise.all([
    prisma.studentGroupMember.findMany({ where: { groupId: id, membership: scope }, orderBy: { addedAt: 'asc' }, include: { membership: { select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } } } }),
    prisma.studentGroupMember.count({ where: { groupId: id, NOT: { membership: scope } } }),
  ]);
  return { group: g, members: rows.map((r) => ({ membershipId: r.membershipId, fullName: r.membership.user.fullName, studentId: r.membership.studentId, department: r.membership.department?.code ?? null, batch: r.membership.batch?.name ?? null, addedAt: r.addedAt })), outsideMyScope: hidden };
}
export async function addGroupMembers(ctx: OrgContext, id: string, membershipIds: string[]) {
  await editableGroup(ctx, id);
  const { members } = await resolveTargets(ctx, 'preparation.task.assign', 'INDIVIDUAL', membershipIds);
  const r = await prisma.studentGroupMember.createMany({ data: members.map((m) => ({ groupId: id, membershipId: m.id })), skipDuplicates: true });
  return { added: r.count };
}
export async function removeGroupMember(ctx: OrgContext, id: string, membershipId: string) {
  await editableGroup(ctx, id);
  await prisma.studentGroupMember.deleteMany({ where: { groupId: id, membershipId } });
}

// ───────────────────────── Task access ─────────────────────────

type TaskRow = Prisma.TaskGetPayload<{ include: { delegations: true } }>;

async function loadTask(ctx: OrgContext, id: string): Promise<TaskRow> {
  const t = await prisma.task.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { delegations: true } });
  if (!t) throw notFound('Task');
  return t;
}
function roleOn(ctx: OrgContext, t: TaskRow) {
  const creator = t.createdById === ctx.membershipId;
  const delegation = t.delegations.find((d) => d.toMembershipId === ctx.membershipId);
  const assignWide = orgWide(ctx, 'preparation.task.assign');
  const involved = creator || Boolean(delegation) || assignWide;
  return {
    creator,
    delegation,
    canManage: ctx.permissions.has('preparation.task.assign') && (creator || assignWide),
    canAssign: ctx.permissions.has('preparation.task.assign') && involved && t.status === 'ACTIVE',
    canDelegate: ctx.permissions.has('preparation.task.assign') && t.status === 'ACTIVE' && (creator || assignWide || Boolean(delegation?.canRedelegate)),
    canReview: ctx.permissions.has('preparation.task.review') && (creator || Boolean(delegation) || orgWide(ctx, 'preparation.task.review')),
    involved: involved || (ctx.permissions.has('preparation.task.review') && orgWide(ctx, 'preparation.task.review')),
  };
}
async function involvedTask(ctx: OrgContext, id: string) {
  assertStaff(ctx);
  const t = await loadTask(ctx, id);
  const r = roleOn(ctx, t);
  if (!r.involved) throw notFound('Task');
  return { t, r };
}

// ───────────────────────── Tasks (staff) ─────────────────────────

export async function listTasks(ctx: OrgContext, q: z.infer<typeof s.taskListQuery>) {
  assertStaff(ctx);
  if (!ctx.permissions.has('preparation.task.assign') && !ctx.permissions.has('preparation.task.review')) throw forbidden();
  const mine: Prisma.TaskWhereInput[] = [{ createdById: ctx.membershipId }, { delegations: { some: { toMembershipId: ctx.membershipId } } }];
  const wide = orgWide(ctx, 'preparation.task.assign') || orgWide(ctx, 'preparation.task.review');
  const and: Prisma.TaskWhereInput[] = [];
  if (q.view === 'created') and.push({ createdById: ctx.membershipId });
  else if (q.view === 'delegated') and.push({ delegations: { some: { toMembershipId: ctx.membershipId } } });
  else if (!wide) and.push({ OR: mine });
  if (q.status) and.push({ status: q.status });
  if (q.q) and.push({ title: { contains: q.q, mode: 'insensitive' } });
  const where: Prisma.TaskWhereInput = { organizationId: ctx.organizationId, AND: and };
  const [rows, total] = await Promise.all([
    prisma.task.findMany({ where, orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], ...toSkipTake(q), include: { path: { select: { id: true, title: true } }, delegations: { select: { toMembershipId: true } }, _count: { select: { assignees: true } } } }),
    prisma.task.count({ where }),
  ]);
  const counts = await prisma.taskAssignee.groupBy({ by: ['taskId', 'status'], where: { taskId: { in: rows.map((r) => r.id) } }, _count: true });
  const creators = await prisma.organizationMembership.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, user: { select: { fullName: true } } } });
  return paged(
    rows.map(({ _count, delegations, ...t }) => ({
      ...t,
      createdByName: creators.find((c) => c.id === t.createdById)?.user.fullName ?? null,
      mine: t.createdById === ctx.membershipId,
      delegatedToMe: delegations.some((d) => d.toMembershipId === ctx.membershipId),
      assigneeCount: _count.assignees,
      statusCounts: Object.fromEntries(counts.filter((c) => c.taskId === t.id).map((c) => [c.status, c._count])),
    })),
    total,
    q,
  );
}

async function checkTaskRefs(ctx: OrgContext, body: { pathId?: string | null; assessmentId?: string | null; completionMode?: string }) {
  if (body.pathId && !(await prisma.learningPath.findFirst({ where: { id: body.pathId, organizationId: ctx.organizationId, deletedAt: null } }))) throw badRequest('Unknown learning programme');
  if (body.assessmentId) {
    const a = await prisma.assessment.findFirst({ where: { id: body.assessmentId, organizationId: ctx.organizationId, deletedAt: null } });
    if (!a) throw badRequest('Unknown assessment');
  }
}

export async function createTask(ctx: OrgContext, body: z.infer<typeof s.createTaskBody>, req: Request) {
  assertStaff(ctx);
  if (!ctx.permissions.has('preparation.task.assign')) throw forbidden();
  await checkTaskRefs(ctx, body);
  const { targets, ...data } = body;
  const task = await prisma.task.create({
    data: {
      ...data,
      organizationId: ctx.organizationId,
      createdById: ctx.membershipId,
      assessmentId: data.completionMode === 'ASSESSMENT' ? data.assessmentId : null,
      passPercent: data.completionMode === 'ASSESSMENT' ? (data.passPercent ?? null) : null,
    },
  });
  await audit({ action: 'task.created', entityType: 'Task', entityId: task.id, organizationId: ctx.organizationId, metadata: { title: task.title }, req });
  let assigned = 0;
  try {
    for (const t of targets) assigned += (await assignTask(ctx, task.id, t, req)).added;
  } catch (err) {
    // Don't leave a half-created task behind when the requested assignment is refused
    // (targets, assignees and delegations cascade).
    await prisma.task.delete({ where: { id: task.id } });
    throw err;
  }
  return { ...task, assigned };
}

export async function getTask(ctx: OrgContext, id: string) {
  const { t, r } = await involvedTask(ctx, id);
  const [targets, path, assessment, scopeCounts] = await Promise.all([
    prisma.taskTarget.findMany({ where: { taskId: id }, orderBy: { createdAt: 'asc' } }),
    t.pathId ? prisma.learningPath.findUnique({ where: { id: t.pathId }, select: { id: true, title: true } }) : null,
    t.assessmentId ? prisma.assessment.findUnique({ where: { id: t.assessmentId }, select: { id: true, title: true, status: true } }) : null,
    assigneeCounts(ctx, id),
  ]);
  const ids = [t.createdById, ...t.delegations.flatMap((d) => [d.fromMembershipId, d.toMembershipId]), ...targets.map((x) => x.assignedById)];
  const people = await prisma.organizationMembership.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, user: { select: { fullName: true } } } });
  const name = (mid: string) => people.find((p) => p.id === mid)?.user.fullName ?? 'Former member';
  return {
    ...t,
    path,
    assessment,
    createdByName: name(t.createdById),
    delegations: t.delegations.map((d) => ({ ...d, fromName: name(d.fromMembershipId), toName: name(d.toMembershipId) })),
    targets: targets.map((x) => ({ ...x, assignedByName: name(x.assignedById) })),
    statusCounts: scopeCounts,
    permissions: { canManage: r.canManage, canAssign: r.canAssign, canDelegate: r.canDelegate, canReview: r.canReview },
  };
}

/** Assignee status counts limited to students the caller can see. */
async function assigneeCounts(ctx: OrgContext, taskId: string) {
  const scope = membershipScopeWhere(ctx, 'preparation.task.review') ?? membershipScopeWhere(ctx, 'preparation.task.assign');
  if (!scope) return {};
  const c = await prisma.taskAssignee.groupBy({ by: ['status'], where: { taskId, membership: scope }, _count: true });
  return Object.fromEntries(c.map((x) => [x.status, x._count]));
}

export async function updateTask(ctx: OrgContext, id: string, body: z.infer<typeof s.updateTaskBody>) {
  const { r } = await involvedTask(ctx, id);
  if (!r.canManage) throw forbidden('Only the task’s creator can edit it');
  return prisma.task.update({ where: { id }, data: body });
}

export async function setTaskStatus(ctx: OrgContext, id: string, status: 'ACTIVE' | 'CLOSED' | 'CANCELLED', req: Request) {
  const { t, r } = await involvedTask(ctx, id);
  if (!r.canManage) throw forbidden('Only the task’s creator can change its status');
  if (t.status === 'CANCELLED') throw conflict('A cancelled task can’t be reopened');
  const updated = await prisma.task.update({ where: { id }, data: { status } });
  await audit({ action: 'task.status', entityType: 'Task', entityId: id, organizationId: ctx.organizationId, metadata: { from: t.status, to: status }, req });
  if (status === 'CANCELLED') {
    const open = await prisma.taskAssignee.findMany({ where: { taskId: id, status: { in: ['ASSIGNED', 'CHANGES_REQUESTED', 'SUBMITTED'] } }, select: { membership: { select: { userId: true } } } });
    await notify({ userIds: open.map((o) => o.membership.userId), organizationId: ctx.organizationId, type: 'task.cancelled', title: `Task cancelled: ${t.title}` });
  }
  return updated;
}

export async function assignTask(ctx: OrgContext, id: string, target: z.infer<typeof s.targetBody>, req: Request) {
  const { t, r } = await involvedTask(ctx, id);
  if (!r.canAssign) throw forbidden(t.status !== 'ACTIVE' ? 'This task is not active' : undefined);
  const { members, label } = await resolveTargets(ctx, 'preparation.task.assign', target.type, target.refIds);
  const existing = new Set((await prisma.taskAssignee.findMany({ where: { taskId: id, membershipId: { in: members.map((m) => m.id) } }, select: { membershipId: true } })).map((x) => x.membershipId));
  const fresh = members.filter((m) => !existing.has(m.id));
  await prisma.$transaction(async (tx) => {
    await tx.taskAssignee.createMany({ data: fresh.map((m) => ({ taskId: id, membershipId: m.id, assignedById: ctx.membershipId })), skipDuplicates: true });
    await tx.taskTarget.create({ data: { taskId: id, type: target.type, refId: target.refIds.join(','), label: label || target.type, assignedById: ctx.membershipId, matched: members.length } });
    await audit({ action: 'task.assigned', entityType: 'Task', entityId: id, organizationId: ctx.organizationId, metadata: { type: target.type, matched: members.length, added: fresh.length }, req }, tx);
  });
  if (fresh.length) {
    const rows = await prisma.taskAssignee.findMany({ where: { taskId: id, membershipId: { in: fresh.map((f) => f.id) } }, select: { id: true, membership: { select: { userId: true } } } });
    // One notification per student so each links to their own task page.
    await prisma.notification.createMany({
      data: rows.map((x) => ({ userId: x.membership.userId, organizationId: ctx.organizationId, type: 'task.assigned', title: `New task: ${t.title}`, body: t.dueAt ? `Due ${t.dueAt.toISOString().slice(0, 10)}` : undefined, link: myTaskLink(ctx.organizationId, x.id), severity: 'INFO' as const })),
    });
  }
  return { matched: members.length, added: fresh.length, alreadyAssigned: existing.size };
}

export async function delegateTask(ctx: OrgContext, id: string, body: z.infer<typeof s.delegateBody>, req: Request) {
  const { t, r } = await involvedTask(ctx, id);
  if (!r.canDelegate) throw forbidden('You can’t delegate this task further');
  if (body.toMembershipId === ctx.membershipId || body.toMembershipId === t.createdById) throw badRequest('Choose another staff member');
  if (t.delegations.some((d) => d.toMembershipId === body.toMembershipId)) throw conflict('This task is already delegated to them');
  const target = await prisma.organizationMembership.findFirst({ where: { id: body.toMembershipId, organizationId: ctx.organizationId, deletedAt: null, status: 'ACTIVE', userType: 'ORGANIZATION_STAFF' }, select: { userId: true } });
  if (!target) throw badRequest('Delegates must be active staff members');
  // Check the delegate's real, effective permissions (roles + overrides), not just their role list.
  const theirs = await loadOrgContext(target.userId, ctx.organizationId);
  if (!theirs.permissions.has('preparation.task.assign')) throw badRequest('This person can’t assign tasks, so they can’t receive a delegation');
  const d = await prisma.$transaction(async (tx) => {
    const created = await tx.taskDelegation.create({ data: { taskId: id, fromMembershipId: ctx.membershipId, toMembershipId: body.toMembershipId, note: body.note ?? null, canRedelegate: body.canRedelegate } });
    await notify({ userIds: [target.userId], organizationId: ctx.organizationId, type: 'task.delegated', title: `${ctx.organizationName}: a task was delegated to you — ${t.title}`, body: body.note ?? undefined, link: taskLink(ctx.organizationId, id) }, tx);
    await audit({ action: 'task.delegated', entityType: 'Task', entityId: id, organizationId: ctx.organizationId, metadata: { to: body.toMembershipId, canRedelegate: body.canRedelegate }, req }, tx);
    return created;
  });
  return d;
}

export async function revokeDelegation(ctx: OrgContext, id: string, delegationId: string, req: Request) {
  const { t, r } = await involvedTask(ctx, id);
  const d = t.delegations.find((x) => x.id === delegationId);
  if (!d) throw notFound('Delegation');
  if (d.fromMembershipId !== ctx.membershipId && !r.canManage) throw forbidden('Only whoever delegated it, or the task’s creator, can revoke this');
  // Revoking also removes anything they delegated onwards.
  const chain = new Set([d.toMembershipId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const x of t.delegations) if (chain.has(x.fromMembershipId) && !chain.has(x.toMembershipId)) { chain.add(x.toMembershipId); grew = true; }
  }
  await prisma.taskDelegation.deleteMany({ where: { taskId: id, toMembershipId: { in: [...chain] } } });
  await audit({ action: 'task.delegation_revoked', entityType: 'Task', entityId: id, organizationId: ctx.organizationId, metadata: { removed: [...chain] }, req });
}

/** Staff members who could receive a delegation (role grants preparation.task.assign). Re-checked on delegate. */
export async function delegateCandidates(ctx: OrgContext, q?: string) {
  assertStaff(ctx);
  if (!ctx.permissions.has('preparation.task.assign')) throw forbidden();
  const rows = await prisma.organizationMembership.findMany({
    where: {
      organizationId: ctx.organizationId,
      deletedAt: null,
      status: 'ACTIVE',
      userType: 'ORGANIZATION_STAFF',
      id: { not: ctx.membershipId },
      OR: [
        { roles: { some: { revokedAt: null, role: { deletedAt: null, permissions: { some: { permission: { key: 'preparation.task.assign' } } } } } } },
        { overrides: { some: { effect: 'GRANT', permission: { key: 'preparation.task.assign' } } } },
      ],
      ...(q ? { user: { fullName: { contains: q, mode: 'insensitive' } } } : {}),
    },
    take: 30,
    orderBy: { user: { fullName: 'asc' } },
    select: { id: true, user: { select: { fullName: true, email: true } }, department: { select: { code: true } }, roles: { where: { revokedAt: null }, select: { role: { select: { name: true } } } } },
  });
  return rows.map((r) => ({ membershipId: r.id, fullName: r.user.fullName, email: r.user.email, department: r.department?.code ?? null, roles: r.roles.map((x) => x.role.name) }));
}

export async function listAssignees(ctx: OrgContext, id: string, q: z.infer<typeof s.assigneeListQuery>) {
  await involvedTask(ctx, id);
  const scope = membershipScopeWhere(ctx, 'preparation.task.review') ?? membershipScopeWhere(ctx, 'preparation.task.assign');
  if (!scope) throw forbidden();
  const mWhere: Prisma.OrganizationMembershipWhereInput[] = [scope];
  if (q.q) mWhere.push({ OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { studentId: { contains: q.q, mode: 'insensitive' } }] });
  const where: Prisma.TaskAssigneeWhereInput = { taskId: id, membership: { AND: mWhere }, ...(q.status ? { status: q.status } : {}) };
  const [rows, total] = await Promise.all([
    prisma.taskAssignee.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      ...toSkipTake(q),
      include: {
        membership: { select: { id: true, studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
        submissions: { orderBy: { version: 'desc' }, take: 1, include: { file: { select: { id: true, originalName: true } } } },
      },
    }),
    prisma.taskAssignee.count({ where }),
  ]);
  return paged(
    rows.map((a) => ({ id: a.id, membershipId: a.membershipId, fullName: a.membership.user.fullName, studentId: a.membership.studentId, department: a.membership.department?.code ?? null, batch: a.membership.batch?.name ?? null, status: a.status, completedAt: a.completedAt, feedback: a.feedback, assignedAt: a.createdAt, latestSubmission: a.submissions[0] ?? null })),
    total,
    q,
  );
}

export async function excuseAssignee(ctx: OrgContext, id: string, assigneeId: string, excused: boolean) {
  const { r } = await involvedTask(ctx, id);
  if (!r.canAssign && !r.canManage) throw forbidden();
  const a = await prisma.taskAssignee.findFirst({ where: { id: assigneeId, taskId: id } });
  if (!a) throw notFound('Assignee');
  if (!(await studentInScope(ctx, 'preparation.task.assign', a.membershipId))) throw notFound('Assignee');
  if (a.status === 'COMPLETED') throw conflict('This student has already completed the task');
  await prisma.taskAssignee.update({ where: { id: assigneeId }, data: { status: excused ? 'EXCUSED' : 'ASSIGNED' } });
}

// ───────────────────────── Student side ─────────────────────────

export async function myTasks(ctx: OrgContext, status: 'OPEN' | 'DONE') {
  if (isStaff(ctx)) throw forbidden();
  const rows = await prisma.taskAssignee.findMany({
    where: { membershipId: ctx.membershipId, task: { organizationId: ctx.organizationId, status: status === 'OPEN' ? 'ACTIVE' : { in: ['ACTIVE', 'CLOSED'] } }, status: status === 'OPEN' ? { in: ['ASSIGNED', 'CHANGES_REQUESTED', 'SUBMITTED'] } : { in: ['COMPLETED', 'EXCUSED'] } },
    orderBy: status === 'OPEN' ? { task: { dueAt: { sort: 'asc', nulls: 'last' } } } : { updatedAt: 'desc' },
    take: 100,
    include: { task: { select: { id: true, title: true, description: true, dueAt: true, completionMode: true, status: true, path: { select: { id: true, title: true } } } } },
  });
  return rows.map((a) => ({ id: a.id, status: a.status, completedAt: a.completedAt, feedback: a.feedback, task: a.task }));
}

async function myAssignment(ctx: OrgContext, assigneeId: string) {
  const a = await prisma.taskAssignee.findFirst({ where: { id: assigneeId, membershipId: ctx.membershipId, task: { organizationId: ctx.organizationId } }, include: { task: true } });
  if (!a) throw notFound('Task');
  return a;
}

export async function getMyTask(ctx: OrgContext, assigneeId: string) {
  const a = await myAssignment(ctx, assigneeId);
  const [subs, path, assessment, best] = await Promise.all([
    prisma.submission.findMany({ where: { taskAssigneeId: a.id }, orderBy: { version: 'desc' }, include: { file: { select: { id: true, originalName: true, sizeBytes: true } } } }),
    a.task.pathId ? prisma.learningPath.findUnique({ where: { id: a.task.pathId }, select: { id: true, title: true } }) : null,
    a.task.assessmentId ? prisma.assessment.findUnique({ where: { id: a.task.assessmentId }, select: { id: true, title: true, status: true } }) : null,
    a.task.assessmentId ? prisma.assessmentAttempt.findFirst({ where: { assessmentId: a.task.assessmentId, membershipId: ctx.membershipId, status: { not: 'IN_PROGRESS' } }, orderBy: { percent: { sort: 'desc', nulls: 'last' } }, select: { id: true, percent: true, passed: true, pendingReview: true } }) : null,
  ]);
  return {
    id: a.id,
    status: a.status,
    completedAt: a.completedAt,
    feedback: a.feedback,
    task: { id: a.task.id, title: a.task.title, description: a.task.description, instructions: a.task.instructions, dueAt: a.task.dueAt, completionMode: a.task.completionMode, passPercent: a.task.passPercent, resources: a.task.resources, status: a.task.status },
    path,
    assessment,
    bestAttempt: best,
    submissions: subs,
    canSubmit: a.task.status === 'ACTIVE' && a.task.completionMode === 'SUBMISSION' && ['ASSIGNED', 'CHANGES_REQUESTED'].includes(a.status),
    canMarkDone: a.task.status === 'ACTIVE' && a.task.completionMode === 'MARK_DONE' && a.status === 'ASSIGNED',
  };
}

export async function submitTask(ctx: OrgContext, assigneeId: string, body: z.infer<typeof s.submissionBody>) {
  const a = await myAssignment(ctx, assigneeId);
  if (a.task.status !== 'ACTIVE') throw conflict('This task is no longer accepting submissions');
  if (a.task.completionMode !== 'SUBMISSION') throw badRequest('This task doesn’t take submissions');
  if (!['ASSIGNED', 'CHANGES_REQUESTED'].includes(a.status)) throw conflict(a.status === 'SUBMITTED' ? 'Your submission is waiting for review' : 'This task is already closed for you');
  return prisma.$transaction(async (tx) => {
    const last = await tx.submission.aggregate({ where: { taskAssigneeId: a.id }, _max: { version: true } });
    const sub = await tx.submission.create({ data: { organizationId: ctx.organizationId, membershipId: ctx.membershipId, taskAssigneeId: a.id, version: (last._max.version ?? 0) + 1, text: body.text ?? null, linkUrl: body.linkUrl ?? null } });
    await tx.taskAssignee.update({ where: { id: a.id }, data: { status: 'SUBMITTED' } });
    return sub;
  });
}

export async function markTaskDone(ctx: OrgContext, assigneeId: string) {
  const a = await myAssignment(ctx, assigneeId);
  if (a.task.status !== 'ACTIVE') throw conflict('This task is closed');
  if (a.task.completionMode !== 'MARK_DONE') throw badRequest('This task is completed by a review or an assessment, not by marking it done');
  if (a.status !== 'ASSIGNED') throw conflict('Already done');
  await prisma.taskAssignee.update({ where: { id: a.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
}

/** Attach a PDF to the student's latest, still-unreviewed submission. */
export async function uploadSubmissionFile(ctx: OrgContext, submissionId: string, data: Buffer, name: string | undefined) {
  const sub = await prisma.submission.findFirst({ where: { id: submissionId, membershipId: ctx.membershipId, organizationId: ctx.organizationId } });
  if (!sub) throw notFound('Submission');
  if (sub.status !== 'SUBMITTED') throw conflict('This submission has already been reviewed');
  const previous = sub.fileId;
  await prisma.$transaction(async (tx) => {
    const f = await storeFile(tx, { organizationId: ctx.organizationId, ownerUserId: ctx.userId, purpose: 'SUBMISSION', originalName: name, data });
    await tx.submission.update({ where: { id: sub.id }, data: { fileId: f.id } });
  });
  if (previous) await deleteStoredFile(previous);
}

// ───────────────────────── Reviews ─────────────────────────

/** Can the caller review this submission? Used for the review action and for file downloads. */
async function reviewAccess(ctx: OrgContext, sub: { membershipId: string; taskAssigneeId: string | null; milestoneId: string | null }) {
  if (!isStaff(ctx) || !ctx.permissions.has('preparation.task.review')) return false;
  if (!(await studentInScope(ctx, 'preparation.task.review', sub.membershipId))) return false;
  if (sub.taskAssigneeId) {
    const a = await prisma.taskAssignee.findUnique({ where: { id: sub.taskAssigneeId }, select: { taskId: true } });
    if (!a) return false;
    const t = await loadTask(ctx, a.taskId);
    return roleOn(ctx, t).canReview;
  }
  return Boolean(sub.milestoneId); // milestone submissions: any reviewer whose scope covers the student
}

export async function canDownloadSubmissionFile(ctx: OrgContext, fileId: string) {
  const sub = await prisma.submission.findFirst({ where: { fileId, organizationId: ctx.organizationId } });
  if (!sub) return false;
  if (sub.membershipId === ctx.membershipId) return true;
  return reviewAccess(ctx, sub);
}

/** A submission the caller is allowed to review (same visibility rules as the review queue); 404 otherwise. */
export async function loadSubmissionForReview(ctx: OrgContext, id: string) {
  const sub = await prisma.submission.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { taskAssignee: { include: { task: { select: { title: true, instructions: true, description: true } } } }, milestone: { select: { title: true, submissionInstructions: true, completionCriteria: true } } } });
  if (!sub || !(await reviewAccess(ctx, sub))) throw notFound('Submission');
  return sub;
}

export async function reviewQueue(ctx: OrgContext, q: z.infer<typeof s.reviewQueueQuery>) {
  assertStaff(ctx);
  const scope = membershipScopeWhere(ctx, 'preparation.task.review');
  if (!scope) throw forbidden();
  const wide = orgWide(ctx, 'preparation.task.review') || orgWide(ctx, 'preparation.task.assign');
  const taskFilter: Prisma.SubmissionWhereInput = wide
    ? { taskAssigneeId: { not: null } }
    : { taskAssignee: { task: { OR: [{ createdById: ctx.membershipId }, { delegations: { some: { toMembershipId: ctx.membershipId } } }] } } };
  const kindFilter: Prisma.SubmissionWhereInput[] = q.kind === 'TASK' ? [taskFilter] : q.kind === 'MILESTONE' ? [{ milestoneId: { not: null } }] : [taskFilter, { milestoneId: { not: null } }];
  const mWhere: Prisma.OrganizationMembershipWhereInput[] = [scope];
  if (q.q) mWhere.push({ user: { fullName: { contains: q.q, mode: 'insensitive' } } });
  const where: Prisma.SubmissionWhereInput = { organizationId: ctx.organizationId, status: q.status, membership: { AND: mWhere }, OR: kindFilter };
  const [rows, total] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: { createdAt: q.status === 'SUBMITTED' ? 'asc' : 'desc' },
      ...toSkipTake(q),
      include: {
        membership: { select: { studentId: true, user: { select: { fullName: true } }, department: { select: { code: true } } } },
        file: { select: { id: true, originalName: true, sizeBytes: true } },
        taskAssignee: { select: { task: { select: { id: true, title: true, dueAt: true } } } },
        milestone: { select: { id: true, title: true, submissionInstructions: true, completionCriteria: true, path: { select: { id: true, title: true } } } },
      },
    }),
    prisma.submission.count({ where }),
  ]);
  return paged(
    rows.map((r) => ({
      id: r.id,
      kind: r.taskAssigneeId ? 'TASK' : 'MILESTONE',
      version: r.version,
      text: r.text,
      linkUrl: r.linkUrl,
      file: r.file,
      status: r.status,
      feedback: r.feedback,
      score: r.score,
      submittedAt: r.createdAt,
      reviewedAt: r.reviewedAt,
      student: { membershipId: r.membershipId, fullName: r.membership.user.fullName, studentId: r.membership.studentId, department: r.membership.department?.code ?? null },
      task: r.taskAssignee?.task ?? null,
      milestone: r.milestone,
      late: Boolean(r.taskAssignee?.task.dueAt && r.createdAt > r.taskAssignee.task.dueAt),
    })),
    total,
    q,
  );
}

export async function reviewSubmission(ctx: OrgContext, id: string, body: z.infer<typeof s.reviewBody>, req: Request) {
  const sub = await prisma.submission.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { membership: { select: { userId: true } }, taskAssignee: { include: { task: { select: { title: true } } } }, milestone: { select: { title: true, pathId: true } } } });
  if (!sub) throw notFound('Submission');
  if (!(await reviewAccess(ctx, sub))) throw notFound('Submission');
  if (sub.status !== 'SUBMITTED') throw conflict('This submission has already been reviewed');
  const latest = await prisma.submission.findFirst({ where: sub.taskAssigneeId ? { taskAssigneeId: sub.taskAssigneeId } : { milestoneId: sub.milestoneId, membershipId: sub.membershipId }, orderBy: { version: 'desc' }, select: { id: true } });
  if (latest?.id !== sub.id) throw conflict('A newer version of this submission exists');
  if (body.decision === 'CHANGES_REQUESTED' && !body.feedback) throw badRequest('Tell the student what to change');
  const approved = body.decision === 'APPROVED';
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.submission.update({ where: { id }, data: { status: body.decision, feedback: body.feedback ?? null, score: body.score ?? null, reviewedById: ctx.membershipId, reviewedAt: now } });
    if (sub.taskAssigneeId) {
      await tx.taskAssignee.update({ where: { id: sub.taskAssigneeId }, data: { status: approved ? 'COMPLETED' : 'CHANGES_REQUESTED', completedAt: approved ? now : null, feedback: body.feedback ?? null, reviewedById: ctx.membershipId, reviewedAt: now } });
    } else if (sub.milestoneId) {
      await tx.milestoneProgress.upsert({
        where: { milestoneId_membershipId: { milestoneId: sub.milestoneId, membershipId: sub.membershipId } },
        create: { milestoneId: sub.milestoneId, membershipId: sub.membershipId, status: approved ? 'COMPLETED' : 'CHANGES_REQUESTED', completedAt: approved ? now : null, feedback: body.feedback ?? null, reviewedById: ctx.membershipId, reviewedAt: now },
        update: { status: approved ? 'COMPLETED' : 'CHANGES_REQUESTED', completedAt: approved ? now : null, feedback: body.feedback ?? null, reviewedById: ctx.membershipId, reviewedAt: now },
      });
      await recomputePathProgress(tx, sub.milestone!.pathId, sub.membershipId, ctx.organizationId);
    }
    const what = sub.taskAssignee?.task.title ?? sub.milestone?.title ?? 'your submission';
    await notify({
      userIds: [sub.membership.userId],
      organizationId: ctx.organizationId,
      type: 'submission.reviewed',
      title: approved ? `Approved: ${what}` : `Changes requested: ${what}`,
      body: body.feedback ?? undefined,
      link: sub.taskAssigneeId ? myTaskLink(ctx.organizationId, sub.taskAssigneeId) : `/app/org/${ctx.organizationId}/learning/${sub.milestone!.pathId}`,
      severity: approved ? 'SUCCESS' : 'WARNING',
    }, tx);
    await audit({ action: 'submission.reviewed', entityType: 'Submission', entityId: id, organizationId: ctx.organizationId, metadata: { decision: body.decision }, req }, tx);
  });
}

/** Called after an assessment attempt is graded: completes ASSESSMENT-mode tasks the student passed. */
export async function onAssessmentGradedForTasks(tx: Prisma.TransactionClient, a: { assessmentId: string; membershipId: string; percent: number | null; pending: boolean }) {
  if (a.pending || a.percent === null) return;
  const open = await tx.taskAssignee.findMany({ where: { membershipId: a.membershipId, status: { in: ['ASSIGNED', 'CHANGES_REQUESTED'] }, task: { status: 'ACTIVE', completionMode: 'ASSESSMENT', assessmentId: a.assessmentId } }, include: { task: { select: { passPercent: true } } } });
  for (const t of open) {
    if (t.task.passPercent === null || a.percent >= t.task.passPercent) await tx.taskAssignee.update({ where: { id: t.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
  }
}
