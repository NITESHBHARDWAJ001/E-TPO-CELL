/** Placement seasons: which graduating years belong together, and the figures frozen when a season ends. */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import type { OrgContext } from '../../rbac/context.js';
import { cohortWhere, placementFigures } from './figures.js';
import type { seasonBody } from './placements.schemas.js';

export async function loadSeason(ctx: OrgContext, id: string) {
  const s = await prisma.placementSeason.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!s) throw notFound('Season');
  return s;
}

export const currentSeason = (organizationId: string) => prisma.placementSeason.findFirst({ where: { organizationId, isCurrent: true } });

export async function listSeasons(ctx: OrgContext) {
  const [items, years] = await Promise.all([
    prisma.placementSeason.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ isCurrent: 'desc' }, { createdAt: 'desc' }], select: { id: true, name: true, graduationYears: true, startsOn: true, endsOn: true, isCurrent: true, closedAt: true, _count: { select: { drives: true } } } }),
    prisma.batch.groupBy({ by: ['graduationYear'], where: { organizationId: ctx.organizationId }, orderBy: { graduationYear: 'desc' } }),
  ]);
  return { items: items.map(({ _count, ...s }) => ({ ...s, drives: _count.drives })), batchYears: years.map((y) => y.graduationYear) };
}

export async function saveSeason(ctx: OrgContext, id: string | null, input: z.infer<typeof seasonBody>, req: Request) {
  const before = id ? await loadSeason(ctx, id) : null;
  if (before?.closedAt) throw conflict('This season is closed. Reopen it before changing it.');
  const first = !id && !(await prisma.placementSeason.count({ where: { organizationId: ctx.organizationId } }));
  const { isCurrent, ...data } = input;
  const current = isCurrent ?? (first ? true : undefined);
  return prisma.$transaction(async (tx) => {
    if (current) await tx.placementSeason.updateMany({ where: { organizationId: ctx.organizationId, isCurrent: true }, data: { isCurrent: false } });
    const values = { ...data, ...(current !== undefined && { isCurrent: current }) };
    const s = id ? await tx.placementSeason.update({ where: { id }, data: values }) : await tx.placementSeason.create({ data: { ...values, organizationId: ctx.organizationId } });
    await audit({ action: id ? 'placement.season_updated' : 'placement.season_created', entityType: 'PlacementSeason', entityId: s.id, organizationId: ctx.organizationId, metadata: { name: s.name, graduationYears: s.graduationYears }, req }, tx);
    return { id: s.id };
  });
}

/** Closing keeps today's figures, so later corrections to student records don't quietly change a published year. */
export async function setSeasonClosed(ctx: OrgContext, id: string, closed: boolean, req: Request) {
  const s = await loadSeason(ctx, id);
  if (Boolean(s.closedAt) === closed) throw conflict(closed ? 'This season is already closed' : 'This season is already open');
  if (closed) {
    const waiting = await prisma.offer.count({ where: { organizationId: ctx.organizationId, status: 'EXTENDED', kind: 'JOB', membership: cohortWhere({ years: s.graduationYears }) } });
    if (waiting) throw badRequest(`${waiting} job offer${waiting === 1 ? ' is' : 's are'} still waiting for an answer. Settle ${waiting === 1 ? 'it' : 'them'} first, so the final figures are right.`);
  }
  const figures = closed ? await placementFigures(ctx.organizationId, cohortWhere({ years: s.graduationYears })) : null;
  await prisma.$transaction(async (tx) => {
    await tx.placementSeason.update({ where: { id }, data: closed ? { closedAt: new Date(), isCurrent: false, finalFigures: figures as unknown as Prisma.InputJsonValue } : { closedAt: null } });
    await audit({ action: closed ? 'placement.season_closed' : 'placement.season_reopened', entityType: 'PlacementSeason', entityId: id, organizationId: ctx.organizationId, metadata: { name: s.name, placed: figures?.uniquePlaced ?? null }, req }, tx);
  });
}

export async function deleteSeason(ctx: OrgContext, id: string, req: Request) {
  const s = await loadSeason(ctx, id);
  if (s.closedAt) throw conflict('A closed season keeps the final figures, so it can’t be deleted');
  await prisma.$transaction(async (tx) => {
    await tx.placementSeason.delete({ where: { id } }); // drives stay, without a season
    await audit({ action: 'placement.season_deleted', entityType: 'PlacementSeason', entityId: id, organizationId: ctx.organizationId, metadata: { name: s.name }, req }, tx);
  });
}
