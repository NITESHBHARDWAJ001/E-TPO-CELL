import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import type { OrgContext } from '../../rbac/context.js';

export const departmentBody = z.object({
  code: z.string().trim().toUpperCase().min(2).max(12).regex(/^[A-Z0-9&-]+$/, 'Use letters, numbers, & or -'),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const batchBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    programme: z.string().trim().min(2).max(60).default('B.Tech'),
    departmentId: z.string().min(10).max(40).optional().nullable(),
    startYear: z.coerce.number().int().min(1990).max(2100),
    graduationYear: z.coerce.number().int().min(1990).max(2110),
    isActive: z.boolean().optional(),
  })
  .refine((b) => b.graduationYear > b.startYear, { message: 'Graduation year must be after the start year', path: ['graduationYear'] });

export const sessionBody = z
  .object({
    name: z.string().trim().min(4).max(30),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    isCurrent: z.boolean().default(false),
  })
  .refine((s) => s.endDate > s.startDate, { message: 'End date must be after start date', path: ['endDate'] });

// ── Departments ──
export async function listDepartments(ctx: OrgContext) {
  const rows = await prisma.department.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: { code: 'asc' },
    include: { _count: { select: { members: { where: { status: 'ACTIVE' } }, batches: true } } },
  });
  return rows.map(({ _count, ...d }) => ({ ...d, activeMembers: _count.members, batches: _count.batches }));
}

export async function createDepartment(ctx: OrgContext, input: z.infer<typeof departmentBody>, req: Request) {
  const d = await prisma.department.create({ data: { ...input, organizationId: ctx.organizationId } });
  await audit({ action: 'department.created', entityType: 'Department', entityId: d.id, organizationId: ctx.organizationId, metadata: { code: d.code }, req });
  return d;
}

export async function updateDepartment(ctx: OrgContext, id: string, input: Partial<z.infer<typeof departmentBody>>, req: Request) {
  const d = await prisma.department.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!d) throw notFound('Department');
  const u = await prisma.department.update({ where: { id }, data: input });
  await audit({ action: 'department.updated', entityType: 'Department', entityId: id, organizationId: ctx.organizationId, req });
  return u;
}

export async function deleteDepartment(ctx: OrgContext, id: string, req: Request) {
  const d = await prisma.department.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { members: true, batches: true } } } });
  if (!d) throw notFound('Department');
  if (d._count.members || d._count.batches) throw conflict('This department has members or batches. Mark it inactive instead.');
  const scoped = await prisma.membershipRole.count({ where: { revokedAt: null, departmentIds: { has: id } } });
  if (scoped) throw conflict(`${scoped} role assignment(s) are scoped to this department. Change them first.`);
  await prisma.department.delete({ where: { id } });
  await audit({ action: 'department.deleted', entityType: 'Department', entityId: id, organizationId: ctx.organizationId, metadata: { code: d.code }, req });
}

// ── Batches ──
async function assertDept(ctx: OrgContext, departmentId?: string | null) {
  if (departmentId && !(await prisma.department.findFirst({ where: { id: departmentId, organizationId: ctx.organizationId } }))) {
    throw badRequest('Unknown department');
  }
}

export async function listBatches(ctx: OrgContext) {
  const rows = await prisma.batch.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: [{ graduationYear: 'desc' }, { name: 'asc' }],
    include: { department: { select: { id: true, code: true, name: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
  });
  return rows.map(({ _count, ...b }) => ({ ...b, activeMembers: _count.members }));
}

export async function createBatch(ctx: OrgContext, input: z.infer<typeof batchBody>, req: Request) {
  await assertDept(ctx, input.departmentId);
  const b = await prisma.batch.create({ data: { ...input, organizationId: ctx.organizationId } });
  await audit({ action: 'batch.created', entityType: 'Batch', entityId: b.id, organizationId: ctx.organizationId, req });
  return b;
}

export async function updateBatch(ctx: OrgContext, id: string, input: Partial<z.infer<typeof batchBody>>, req: Request) {
  const b = await prisma.batch.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!b) throw notFound('Batch');
  await assertDept(ctx, input.departmentId);
  const u = await prisma.batch.update({ where: { id }, data: input });
  await audit({ action: 'batch.updated', entityType: 'Batch', entityId: id, organizationId: ctx.organizationId, req });
  return u;
}

export async function deleteBatch(ctx: OrgContext, id: string, req: Request) {
  const b = await prisma.batch.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { _count: { select: { members: true } } } });
  if (!b) throw notFound('Batch');
  if (b._count.members) throw conflict('This batch has members. Mark it inactive instead.');
  const scoped = await prisma.membershipRole.count({ where: { revokedAt: null, batchIds: { has: id } } });
  if (scoped) throw conflict(`${scoped} role assignment(s) are scoped to this batch. Change them first.`);
  await prisma.batch.delete({ where: { id } });
  await audit({ action: 'batch.deleted', entityType: 'Batch', entityId: id, organizationId: ctx.organizationId, req });
}

// ── Academic sessions ──
export const listSessions = (ctx: OrgContext) =>
  prisma.academicSession.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { startDate: 'desc' } });

export async function createSession(ctx: OrgContext, input: z.infer<typeof sessionBody>, req: Request) {
  const s = await prisma.$transaction(async (tx) => {
    if (input.isCurrent) await tx.academicSession.updateMany({ where: { organizationId: ctx.organizationId }, data: { isCurrent: false } });
    return tx.academicSession.create({ data: { ...input, organizationId: ctx.organizationId } });
  });
  await audit({ action: 'academic_session.created', entityType: 'AcademicSession', entityId: s.id, organizationId: ctx.organizationId, req });
  return s;
}

export async function setCurrentSession(ctx: OrgContext, id: string, req: Request) {
  const s = await prisma.academicSession.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!s) throw notFound('Academic session');
  await prisma.$transaction([
    prisma.academicSession.updateMany({ where: { organizationId: ctx.organizationId }, data: { isCurrent: false } }),
    prisma.academicSession.update({ where: { id }, data: { isCurrent: true } }),
  ]);
  await audit({ action: 'academic_session.set_current', entityType: 'AcademicSession', entityId: id, organizationId: ctx.organizationId, req });
}

export async function deleteSession(ctx: OrgContext, id: string, req: Request) {
  const s = await prisma.academicSession.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!s) throw notFound('Academic session');
  await prisma.academicSession.delete({ where: { id } });
  await audit({ action: 'academic_session.deleted', entityType: 'AcademicSession', entityId: id, organizationId: ctx.organizationId, req });
}
