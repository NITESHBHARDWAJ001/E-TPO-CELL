/**
 * Company drive add-on, phase 7: one company recruiting at several colleges.
 *
 * There is no new account to trust. Each college has already invited this person, so the link between
 * colleges is simply their own recruiter accounts. Every read and write goes through one of those
 * accounts and the same rules as inside that college; no student data crosses from one college to
 * another, and colleges do not see each other. A "group" only remembers which drives the company
 * considers one campaign.
 */
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import { listMyRecruiterAccounts, loadRecruiterContext, proposeDrive, proposeDriveBody, type RecruiterContext } from '../recruiters/recruiters.service.js';
import { companyConsole, companyDrive, isEnabled } from './company-drive.service.js';
import { companySave, testBody } from './test.service.js';

const id = z.string().min(10).max(40);
export const createBody = z.object({ recruiterIds: z.array(id).min(2).max(20), drive: proposeDriveBody });
export const groupBody = z.object({ title: z.string().trim().min(2).max(160), recruiterId: id, driveId: id });
export const memberBody = z.object({ recruiterId: id, driveId: id });
export const copyBody = z.object({ driveId: id, stageId: id, replace: z.boolean().default(false) });

/** The person's active recruiter accounts at colleges that have the add-on on. */
async function accounts(userId: string) {
  const out: (RecruiterContext & { companyKey: string })[] = [];
  for (const a of await listMyRecruiterAccounts(userId)) {
    if (!(await isEnabled(a.organization.id))) continue;
    const rc = await loadRecruiterContext(userId, a.id);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: rc.companyId }, select: { normalizedName: true } });
    out.push({ ...rc, companyKey: company.normalizedName });
  }
  if (!out.length) throw notFound('Company drive add-on');
  return out;
}
type Account = Awaited<ReturnType<typeof accounts>>[number];

const pick = (all: Account[], recruiterId: string) => {
  const found = all.find((a) => a.recruiterId === recruiterId);
  if (!found) throw notFound('Recruiter account');
  return found;
};

function sameCompany(list: Account[]) {
  if (new Set(list.map((a) => a.companyKey)).size > 1) throw badRequest('These colleges know you under different companies');
}

async function ownGroup(userId: string, groupId: string) {
  const g = await prisma.companyDriveGroup.findFirst({ where: { id: groupId, userId }, include: { members: true } });
  if (!g) throw notFound('Group');
  return g;
}

export async function overview(userId: string) {
  const all = await accounts(userId);
  const drives = [];
  for (const a of all) {
    const c = await companyConsole(a);
    for (const d of c.drives) drives.push({ ...d, recruiterId: a.recruiterId, organizationName: a.organizationName, companyName: a.companyName });
  }
  const tests = await prisma.companyTest.findMany({
    where: { driveId: { in: drives.map((d) => d.id) }, companyId: { in: all.map((a) => a.companyId) } },
    select: { driveId: true, stageId: true, status: true, opensAt: true, closesAt: true, _count: { select: { attempts: true } } },
  });
  const withTests = drives.map((d) => ({
    ...d,
    stages: d.stages.map((s) => {
      const t = tests.find((x) => x.stageId === s.id);
      return { ...s, test: t ? { status: t.status, opensAt: t.opensAt, closesAt: t.closesAt, taken: t._count.attempts } : null };
    }),
  }));
  const groups = await prisma.companyDriveGroup.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: { members: { orderBy: { createdAt: 'asc' } } } });
  const grouped = new Set(groups.flatMap((g) => g.members.map((m) => m.driveId)));
  return {
    colleges: all.map((a) => ({ recruiterId: a.recruiterId, organizationName: a.organizationName, companyName: a.companyName })),
    // A drive the person can no longer reach (access removed, or add-on off) is left out.
    groups: groups.map((g) => ({ id: g.id, title: g.title, drives: g.members.flatMap((m) => withTests.filter((d) => d.id === m.driveId)) })),
    others: withTests.filter((d) => !grouped.has(d.id)),
  };
}

/** Write the drive once; each college gets its own proposal to review, edit and publish. */
export async function createAcross(userId: string, input: z.infer<typeof createBody>, req: Request) {
  const all = await accounts(userId);
  const chosen = [...new Set(input.recruiterIds)].map((r) => pick(all, r));
  if (chosen.length < 2) throw badRequest('Choose at least two colleges');
  sameCompany(chosen);
  const group = await prisma.companyDriveGroup.create({ data: { userId, title: input.drive.title } });
  const created = [];
  for (const rc of chosen) {
    const d = await proposeDrive(rc, input.drive, req);
    await prisma.companyDriveGroupMember.create({ data: { groupId: group.id, organizationId: rc.organizationId, recruiterId: rc.recruiterId, driveId: d.id } });
    created.push({ recruiterId: rc.recruiterId, driveId: d.id });
  }
  return { id: group.id, drives: created };
}

async function addMember(userId: string, groupId: string, rc: Account, driveId: string) {
  await companyDrive(rc, driveId); // must be a drive this account can see
  if (await prisma.companyDriveGroupMember.findFirst({ where: { driveId, group: { userId } } })) throw conflict('This drive is already in a group');
  await prisma.companyDriveGroupMember.create({ data: { groupId, organizationId: rc.organizationId, recruiterId: rc.recruiterId, driveId } });
}

export async function createGroup(userId: string, input: z.infer<typeof groupBody>) {
  const rc = pick(await accounts(userId), input.recruiterId);
  await companyDrive(rc, input.driveId);
  if (await prisma.companyDriveGroupMember.findFirst({ where: { driveId: input.driveId, group: { userId } } })) throw conflict('This drive is already in a group');
  const g = await prisma.companyDriveGroup.create({ data: { userId, title: input.title, members: { create: { organizationId: rc.organizationId, recruiterId: rc.recruiterId, driveId: input.driveId } } } });
  return { id: g.id };
}

export async function addToGroup(userId: string, groupId: string, input: z.infer<typeof memberBody>) {
  const all = await accounts(userId);
  const rc = pick(all, input.recruiterId);
  const g = await ownGroup(userId, groupId);
  sameCompany([rc, ...all.filter((a) => g.members.some((m) => m.recruiterId === a.recruiterId))]);
  await addMember(userId, g.id, rc, input.driveId);
  return { ok: true };
}

/** Ungroups only. The drive itself is untouched. */
export async function removeFromGroup(userId: string, groupId: string, driveId: string) {
  await accounts(userId);
  const g = await ownGroup(userId, groupId);
  await prisma.companyDriveGroupMember.deleteMany({ where: { groupId: g.id, driveId } });
  if (!(await prisma.companyDriveGroupMember.count({ where: { groupId: g.id } }))) await prisma.companyDriveGroup.delete({ where: { id: g.id } });
  return { ok: true };
}

interface StoredQuestion {
  type: 'MCQ_SINGLE' | 'MCQ_MULTI' | 'NUMERIC' | 'SHORT_TEXT';
  prompt: string;
  options: { id: string; text: string }[];
  answer: { optionIds?: string[]; value?: number; accepted?: string[] };
  marks: number;
  negativeMarks: number;
}

/**
 * Copy one round's test to the round of the same name in the group's other drives. Copies are drafts:
 * each college approves its own before students see it. Saving goes through the ordinary test logic.
 */
export async function copyTest(userId: string, groupId: string, input: z.infer<typeof copyBody>) {
  const all = await accounts(userId);
  const g = await ownGroup(userId, groupId);
  const source = g.members.find((m) => m.driveId === input.driveId);
  if (!source) throw notFound('Drive');
  const from = pick(all, source.recruiterId);
  const d = await companyDrive(from, source.driveId);
  if (!d.delegation) throw badRequest('That college has not given you access to run this drive');
  const stage = await prisma.recruitmentStage.findFirst({ where: { id: input.stageId, driveId: d.id } });
  const test = stage && (await prisma.companyTest.findFirst({ where: { stageId: stage.id, companyId: from.companyId } }));
  if (!stage || !test) throw notFound('Test');

  const questions = (test.questions as unknown as StoredQuestion[]).map((q) => ({
    type: q.type,
    prompt: q.prompt,
    options: q.options.map((o) => ({ text: o.text, correct: Boolean(q.answer.optionIds?.includes(o.id)) })),
    value: q.answer.value ?? null,
    accepted: q.answer.accepted ?? [],
    marks: q.marks,
    negativeMarks: q.negativeMarks,
  }));
  const body = testBody.parse({ title: test.title, instructions: test.instructions, durationMinutes: test.durationMinutes, level: test.level, opensAt: test.opensAt, closesAt: test.closesAt, questions });

  const results: { organizationName: string; copied: boolean; reason?: string }[] = [];
  for (const m of g.members.filter((x) => x.driveId !== source.driveId)) {
    const to = all.find((a) => a.recruiterId === m.recruiterId);
    if (!to) continue;
    const skip = (reason: string) => results.push({ organizationName: to.organizationName, copied: false, reason });
    const target = await prisma.recruitmentStage.findFirst({ where: { driveId: m.driveId, name: { equals: stage.name, mode: 'insensitive' } } });
    if (!target) { skip(`No round called “${stage.name}”`); continue; }
    if (!input.replace && (await prisma.companyTest.count({ where: { stageId: target.id } }))) { skip('That round already has a test'); continue; }
    try {
      await companySave(to, m.driveId, target.id, body);
      results.push({ organizationName: to.organizationName, copied: true });
    } catch (e) {
      // One college refusing (no access, test already taken) must not stop the others.
      if (!(e instanceof AppError)) throw e;
      skip(e.message);
    }
  }
  await audit({ action: 'company_drive.test_copied', entityType: 'CompanyTest', entityId: test.id, organizationId: from.organizationId, actorUserId: userId, metadata: { colleges: results.filter((r) => r.copied).length } });
  return { results };
}
