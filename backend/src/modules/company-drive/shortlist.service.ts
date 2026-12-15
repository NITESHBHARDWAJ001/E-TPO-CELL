/**
 * Company drive add-on, phase 2: shortlisting.
 *
 * Filtering happens on the data the company already receives (released candidates, released fields),
 * so nothing new about a student is exposed here. Applying a shortlist records round outcomes through
 * the existing results logic; students see nothing until the placement office publishes.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import type { RecruiterContext } from '../recruiters/recruiters.service.js';
import { recordResults } from '../placements/applications.service.js';
import { companyDrive, officeUserIds } from './company-drive.service.js';

const MAX_SAVED = 20;
const id = z.string().min(10).max(40);
const percent = z.number().min(0).max(100).nullable().optional();

export const filtersSchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    minCgpa: z.number().min(0).max(10).nullable().optional(),
    minTenth: percent,
    minTwelfth: percent,
    maxActiveBacklogs: z.number().int().min(0).max(100).nullable().optional(),
    departments: z.array(z.string().max(120)).max(50).optional(),
    graduationYears: z.array(z.number().int().min(1990).max(2100)).max(20).optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    skillMatch: z.enum(['ALL', 'ANY']).optional(),
  })
  .strict();

export const criteriaBody = z.object({ name: z.string().trim().min(2).max(60), filters: filtersSchema });

const pick = {
  stageId: id,
  applicationIds: z.array(id).min(1).max(1000),
  /** What happens to everyone else at this round. */
  others: z.enum(['LEAVE', 'FAILED', 'ON_HOLD']).default('LEAVE'),
};
export const previewBody = z.object(pick);
/** Apply repeats the counts from the preview, so a list that changed in between is never acted on. */
export const applyBody = z.object({ ...pick, expected: z.object({ shortlisted: z.number().int().min(0), others: z.number().int().min(0) }) });

async function grantedDrive(rc: RecruiterContext, driveId: string) {
  const d = await companyDrive(rc, driveId);
  if (!d.delegation) throw forbidden('The placement office has not given your company access to run this drive');
  return d;
}

export async function listCriteria(rc: RecruiterContext, driveId: string) {
  await grantedDrive(rc, driveId);
  return { items: await prisma.shortlistCriteria.findMany({ where: { driveId, companyId: rc.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true, filters: true, updatedAt: true } }) };
}

export async function saveCriteria(rc: RecruiterContext, driveId: string, input: z.infer<typeof criteriaBody>) {
  await grantedDrive(rc, driveId);
  const where = { driveId_name: { driveId, name: input.name } };
  if (!(await prisma.shortlistCriteria.findUnique({ where })) && (await prisma.shortlistCriteria.count({ where: { driveId } })) >= MAX_SAVED) {
    throw conflict(`A drive can have at most ${MAX_SAVED} saved filters`);
  }
  const filters = input.filters as Prisma.InputJsonValue;
  const row = await prisma.shortlistCriteria.upsert({
    where,
    create: { organizationId: rc.organizationId, companyId: rc.companyId, driveId, name: input.name, filters, createdByUserId: rc.userId },
    update: { filters },
  });
  return { id: row.id };
}

export async function deleteCriteria(rc: RecruiterContext, driveId: string, criteriaId: string) {
  await grantedDrive(rc, driveId);
  const gone = await prisma.shortlistCriteria.deleteMany({ where: { id: criteriaId, driveId, companyId: rc.companyId } });
  if (!gone.count) throw notFound('Saved filter');
}

async function plan(rc: RecruiterContext, driveId: string, input: z.infer<typeof previewBody>) {
  const d = await grantedDrive(rc, driveId);
  if (!['PUBLISHED', 'CLOSED'].includes(d.status)) throw conflict('Shortlisting is only possible while the drive is running');
  if (!(await prisma.recruitmentStage.findFirst({ where: { id: input.stageId, driveId } }))) throw notFound('Round');
  const here = await prisma.driveApplication.findMany({
    where: { driveId, currentStageId: input.stageId, status: { in: ['APPLIED', 'IN_PROCESS'] }, releasedToRecruiterAt: { not: null } },
    select: { id: true, membership: { select: { user: { select: { fullName: true } } } }, results: { where: { stageId: input.stageId }, select: { outcome: true } } },
    orderBy: { membership: { user: { fullName: 'asc' } } },
  });
  const chosen = new Set(input.applicationIds);
  const shortlisted = here.filter((a) => chosen.has(a.id));
  const others = input.others === 'LEAVE' ? [] : here.filter((a) => !chosen.has(a.id));
  return { shortlisted, others, unknown: chosen.size - shortlisted.length };
}

export async function preview(rc: RecruiterContext, driveId: string, input: z.infer<typeof previewBody>) {
  const p = await plan(rc, driveId, input);
  const changes = [...p.shortlisted.map((a) => [a, 'PASSED'] as const), ...p.others.map((a) => [a, input.others] as const)];
  return {
    shortlisted: p.shortlisted.length,
    others: p.others.length,
    unknown: p.unknown,
    overwritten: changes.filter(([a, outcome]) => a.results[0] && a.results[0].outcome !== 'PENDING' && a.results[0].outcome !== outcome).length,
    names: p.shortlisted.slice(0, 50).map((a) => a.membership.user.fullName),
  };
}

export async function apply(rc: RecruiterContext, driveId: string, input: z.infer<typeof applyBody>, req: Request) {
  const p = await plan(rc, driveId, input);
  if (p.unknown) throw conflict(`${p.unknown} of the chosen candidates are not at this round. Preview again.`);
  if (p.shortlisted.length !== input.expected.shortlisted || p.others.length !== input.expected.others) throw conflict('The candidate list has changed. Preview again.');
  // Where this round had a company test, the score travels with the outcome so the office can see it.
  const taken = await prisma.companyTestAttempt.findMany({ where: { test: { stageId: input.stageId }, status: { not: 'IN_PROGRESS' } }, select: { applicationId: true, score: true } });
  const score = new Map(taken.map((t) => [t.applicationId, t.score]));
  const row = (applicationId: string, outcome: 'PASSED' | 'FAILED' | 'ON_HOLD') => ({ applicationId, outcome, ...(score.get(applicationId) != null && { score: score.get(applicationId) }) });
  const results = [...p.shortlisted.map((a) => row(a.id, 'PASSED')), ...p.others.map((a) => row(a.id, input.others as 'FAILED' | 'ON_HOLD'))];
  await recordResults({ organizationId: rc.organizationId } as OrgContext, driveId, input.stageId, results, { kind: 'RECRUITER', userId: rc.userId }, req);
  await notify({ userIds: await officeUserIds(rc.organizationId), organizationId: rc.organizationId, type: 'drive.shortlist', title: `${rc.companyName} submitted a shortlist`, body: `${p.shortlisted.length} shortlisted. Review and publish the round results.`, link: `/app/org/${rc.organizationId}/drives/${driveId}` });
  await audit({ action: 'company_drive.shortlist_applied', entityType: 'RecruitmentStage', entityId: input.stageId, organizationId: rc.organizationId, actorUserId: rc.userId, metadata: { driveId, shortlisted: p.shortlisted.length, others: p.others.length, othersOutcome: input.others }, req });
  return { shortlisted: p.shortlisted.length, others: p.others.length };
}
