/**
 * Company database and employer CRM.
 *
 * - Duplicate detection: a company's website domain is unique per organization (hard rule);
 *   a matching normalised name is reported as a likely duplicate and needs explicit confirmation.
 * - Editing: `company.update` edits anything; `company.update.assigned` edits only companies the
 *   caller owns. Reassigning the owner needs `company.update`.
 * - Every change that matters to the relationship is written to the activity timeline.
 */
import type { Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, type Tx } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import type { OrgContext } from '../../rbac/context.js';
import { LIVE_OFFER_STATUSES } from '../placements/facts.js';

// ───────────────────────── Normalisation ─────────────────────────

const LEGAL_SUFFIXES = new Set([
  'pvt', 'private', 'ltd', 'limited', 'inc', 'incorporated', 'llc', 'llp', 'plc', 'corp', 'corporation', 'co', 'company', 'gmbh', 'ag', 'sa', 'bv', 'pte', 'opc',
]);

export function normalizeCompanyName(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1]!)) words.pop();
  return words.join(' ');
}

export function domainFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

// ───────────────────────── Schemas ─────────────────────────

const url = z.string().trim().url().max(500).refine((v) => /^https?:\/\//i.test(v), 'Must start with http:// or https://');
const optUrl = url.nullable().optional();
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const strList = (max: number, each = 60) => z.array(z.string().trim().min(1).max(each)).max(max);

export const companyBody = z.object({
  name: z.string().trim().min(2).max(160),
  website: optUrl,
  careersUrl: optUrl,
  linkedinUrl: optUrl,
  industry: optText(80),
  sizeBand: z.enum(['1-50', '51-200', '201-1000', '1001-5000', '5000+']).nullable().optional(),
  headquarters: optText(120),
  description: optText(4000),
  recruitmentChannels: strList(10, 80).optional(),
  tags: strList(20, 40).optional(),
  notes: optText(4000),
  ownerMembershipId: z.string().min(10).max(40).nullable().optional(),
  stageId: z.string().min(10).max(40).nullable().optional(),
});
export const createCompanyBody = companyBody.extend({
  source: z.object({
    kind: z.enum(['MANUAL', 'ALUMNI', 'REFERRAL', 'RECRUITER', 'EVENT', 'WEB', 'IMPORT', 'DISCOVERY']).default('MANUAL'),
    detail: optText(300),
    url: optUrl,
  }).optional(),
  /** Set after the user has seen the likely-duplicate warning and wants to proceed. */
  confirmDuplicate: z.boolean().default(false),
});
export const updateCompanyBody = companyBody.partial();

export const companyListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
  stageId: z.string().max(40).optional(),
  owner: z.string().max(40).optional(), // "me" | membership id | "none"
  industry: z.string().trim().max(80).optional(),
  sort: z.enum(['name', 'updated', 'followUp']).default('name'),
});

export const contactBody = z.object({
  name: z.string().trim().min(2).max(120),
  title: optText(120),
  email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
  phone: optText(30),
  linkedinUrl: optUrl,
  isPrimary: z.boolean().optional(),
  verificationStatus: z.enum(['UNVERIFIED', 'VERIFIED', 'BOUNCED', 'INVALID']).optional(),
  optedOut: z.boolean().optional(),
  notes: optText(2000),
});

export const activityBody = z.object({
  kind: z.enum(['NOTE', 'CALL', 'EMAIL', 'MEETING']),
  summary: z.string().trim().min(2).max(200),
  details: optText(5000),
  contactId: z.string().min(10).max(40).nullable().optional(),
  occurredAt: z.coerce.date().optional(),
});

export const followUpBody = z.object({
  title: z.string().trim().min(2).max(200),
  dueAt: z.coerce.date(),
  assigneeMembershipId: z.string().min(10).max(40).nullable().optional(),
});
export const followUpListQuery = z.object({
  status: z.enum(['OPEN', 'DONE', 'CANCELLED']).default('OPEN'),
  mine: z.enum(['true', 'false']).optional(),
  companyId: z.string().max(40).optional(),
});

export const stagesBody = z.object({
  stages: z
    .array(z.object({ id: z.string().min(10).max(40).optional(), name: z.string().trim().min(2).max(60), outcome: z.enum(['OPEN', 'WON', 'LOST']) }))
    .min(2)
    .max(20),
});

// ───────────────────────── Pipeline stages ─────────────────────────

const DEFAULT_STAGES: { key: string; name: string; outcome: string }[] = [
  { key: 'DISCOVERED', name: 'Discovered', outcome: 'OPEN' },
  { key: 'RESEARCHED', name: 'Researched', outcome: 'OPEN' },
  { key: 'CONTACT_IDENTIFIED', name: 'Contact identified', outcome: 'OPEN' },
  { key: 'OUTREACH_DRAFTED', name: 'Outreach drafted', outcome: 'OPEN' },
  { key: 'EMAIL_SENT', name: 'Email sent', outcome: 'OPEN' },
  { key: 'RESPONSE_RECEIVED', name: 'Response received', outcome: 'OPEN' },
  { key: 'MEETING_SCHEDULED', name: 'Meeting scheduled', outcome: 'OPEN' },
  { key: 'DRIVE_CONFIRMED', name: 'Drive confirmed', outcome: 'WON' },
  { key: 'RELATIONSHIP_MAINTAINED', name: 'Relationship maintained', outcome: 'WON' },
  { key: 'NOT_INTERESTED', name: 'Not interested', outcome: 'LOST' },
];

export async function ensureStages(organizationId: string) {
  const count = await prisma.crmStage.count({ where: { organizationId } });
  if (!count) {
    await prisma.crmStage.createMany({
      data: DEFAULT_STAGES.map((s, i) => ({ organizationId, key: s.key, name: s.name, outcome: s.outcome, position: i })),
      skipDuplicates: true,
    });
  }
  return prisma.crmStage.findMany({ where: { organizationId, archivedAt: null }, orderBy: { position: 'asc' } });
}

export async function listStages(ctx: OrgContext) {
  const stages = await ensureStages(ctx.organizationId);
  const counts = await prisma.company.groupBy({ by: ['stageId'], where: { organizationId: ctx.organizationId, deletedAt: null }, _count: true });
  const byId = new Map(counts.map((c) => [c.stageId, c._count]));
  return stages.map((s) => ({ id: s.id, key: s.key, name: s.name, outcome: s.outcome, position: s.position, companies: byId.get(s.id) ?? 0 }));
}

export async function replaceStages(ctx: OrgContext, input: z.infer<typeof stagesBody>, req: Request) {
  const current = await ensureStages(ctx.organizationId);
  const keepIds = new Set(input.stages.filter((s) => s.id).map((s) => s.id!));
  for (const id of keepIds) if (!current.some((c) => c.id === id)) throw badRequest('Unknown stage in the list');
  const removed = current.filter((c) => !keepIds.has(c.id));
  if (removed.length) {
    const inUse = await prisma.company.count({ where: { organizationId: ctx.organizationId, deletedAt: null, stageId: { in: removed.map((r) => r.id) } } });
    if (inUse) throw conflict(`Move the ${inUse} compan${inUse === 1 ? 'y' : 'ies'} out of ${removed.map((r) => `“${r.name}”`).join(', ')} before removing ${removed.length === 1 ? 'it' : 'them'}`);
  }
  await prisma.$transaction(async (tx) => {
    // Park positions out of the way first so the reorder never collides.
    await tx.crmStage.updateMany({ where: { organizationId: ctx.organizationId }, data: { position: { increment: 1000 } } });
    for (const r of removed) await tx.crmStage.update({ where: { id: r.id }, data: { archivedAt: new Date() } });
    for (const [i, s] of input.stages.entries()) {
      if (s.id) await tx.crmStage.update({ where: { id: s.id }, data: { name: s.name, outcome: s.outcome, position: i, archivedAt: null } });
      else await tx.crmStage.create({ data: { organizationId: ctx.organizationId, key: `CUSTOM_${Date.now().toString(36)}_${i}`, name: s.name, outcome: s.outcome, position: i } });
    }
    await audit({ action: 'crm.stages.updated', entityType: 'CrmStage', organizationId: ctx.organizationId, metadata: { stages: input.stages.map((s) => s.name) }, req }, tx);
  });
  return listStages(ctx);
}

// ───────────────────────── Access helpers ─────────────────────────

async function loadCompany(ctx: OrgContext, id: string) {
  const c = await prisma.company.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
  if (!c) throw notFound('Company');
  return c;
}

export function canEditCompany(ctx: OrgContext, c: { ownerMembershipId: string | null }) {
  return ctx.permissions.has('company.update') || (ctx.permissions.has('company.update.assigned') && c.ownerMembershipId === ctx.membershipId);
}

async function editableCompany(ctx: OrgContext, id: string) {
  const c = await loadCompany(ctx, id);
  if (!canEditCompany(ctx, c)) throw forbidden('You can only edit companies assigned to you');
  return c;
}

async function assertStaffMember(ctx: OrgContext, membershipId: string) {
  const m = await prisma.organizationMembership.findFirst({
    where: { id: membershipId, organizationId: ctx.organizationId, userType: 'ORGANIZATION_STAFF', status: 'ACTIVE', deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!m) throw badRequest('The owner must be an active staff member of this organization');
  return m;
}

async function assertStage(ctx: OrgContext, stageId: string) {
  const s = await prisma.crmStage.findFirst({ where: { id: stageId, organizationId: ctx.organizationId, archivedAt: null } });
  if (!s) throw badRequest('Unknown pipeline stage');
  return s;
}

async function logActivity(
  tx: Tx,
  ctx: OrgContext,
  companyId: string,
  a: { kind: string; summary: string; details?: string | null; contactId?: string | null; metadata?: Prisma.InputJsonValue; occurredAt?: Date },
) {
  await tx.companyActivity.create({
    data: { organizationId: ctx.organizationId, companyId, actorMembershipId: ctx.membershipId, kind: a.kind, summary: a.summary, details: a.details ?? null, contactId: a.contactId ?? null, metadata: a.metadata, occurredAt: a.occurredAt ?? new Date() },
  });
}

// ───────────────────────── Duplicates ─────────────────────────

export async function findDuplicates(ctx: OrgContext, name: string, website?: string | null, excludeId?: string) {
  const normalizedName = normalizeCompanyName(name);
  const domain = domainFromUrl(website);
  const rows = await prisma.company.findMany({
    where: {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      OR: [{ normalizedName }, ...(domain ? [{ domain }] : []), ...(normalizedName.length >= 4 ? [{ normalizedName: { startsWith: normalizedName.split(' ')[0]! } }] : [])],
    },
    select: { id: true, name: true, domain: true, normalizedName: true, stage: { select: { name: true } } },
    take: 10,
  });
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      domain: r.domain,
      stage: r.stage?.name ?? null,
      reason: domain && r.domain === domain ? 'SAME_DOMAIN' : r.normalizedName === normalizedName ? 'SAME_NAME' : 'SIMILAR_NAME',
    }))
    .sort((a, b) => ['SAME_DOMAIN', 'SAME_NAME', 'SIMILAR_NAME'].indexOf(a.reason) - ['SAME_DOMAIN', 'SAME_NAME', 'SIMILAR_NAME'].indexOf(b.reason));
}

// ───────────────────────── Companies ─────────────────────────

export async function listCompanies(ctx: OrgContext, q: z.infer<typeof companyListQuery>) {
  await ensureStages(ctx.organizationId);
  const and: Prisma.CompanyWhereInput[] = [{ organizationId: ctx.organizationId, deletedAt: null }];
  if (q.q) {
    and.push({ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { domain: { contains: q.q.toLowerCase() } }, { industry: { contains: q.q, mode: 'insensitive' } }, { tags: { has: q.q } }] });
  }
  if (q.stageId) and.push({ stageId: q.stageId });
  if (q.industry) and.push({ industry: { equals: q.industry, mode: 'insensitive' } });
  if (q.owner === 'me') and.push({ ownerMembershipId: ctx.membershipId });
  else if (q.owner === 'none') and.push({ ownerMembershipId: null });
  else if (q.owner) and.push({ ownerMembershipId: q.owner });
  const where: Prisma.CompanyWhereInput = { AND: and };
  const orderBy: Prisma.CompanyOrderByWithRelationInput[] =
    q.sort === 'updated' ? [{ updatedAt: 'desc' }] : q.sort === 'followUp' ? [{ nextFollowUpAt: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }] : [{ name: 'asc' }];
  const [rows, total] = await Promise.all([
    prisma.company.findMany({
      where,
      orderBy,
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true, name: true, domain: true, website: true, industry: true, headquarters: true, tags: true, nextFollowUpAt: true, updatedAt: true, ownerMembershipId: true,
        stage: { select: { id: true, name: true, outcome: true } },
        owner: { select: { id: true, user: { select: { fullName: true } } } },
        _count: { select: { contacts: true, drives: { where: { deletedAt: null } } } },
      },
    }),
    prisma.company.count({ where }),
  ]);
  const offerCounts = rows.length
    ? await prisma.offer.groupBy({ by: ['companyId'], where: { organizationId: ctx.organizationId, companyId: { in: rows.map((r) => r.id) }, status: { in: LIVE_OFFER_STATUSES } }, _count: true })
    : [];
  const offers = new Map(offerCounts.map((o) => [o.companyId, o._count]));
  return paged(
    rows.map(({ ownerMembershipId, ...r }) => ({ ...r, offers: offers.get(r.id) ?? 0, canEdit: canEditCompany(ctx, { ownerMembershipId }) })),
    total,
    q,
  );
}

export async function createCompany(ctx: OrgContext, input: z.infer<typeof createCompanyBody>, req: Request) {
  const stages = await ensureStages(ctx.organizationId);
  const normalizedName = normalizeCompanyName(input.name);
  if (!normalizedName) throw badRequest('Enter a company name with letters or numbers');
  const domain = domainFromUrl(input.website);
  const dupes = await findDuplicates(ctx, input.name, input.website);
  const sameDomain = dupes.find((d) => d.reason === 'SAME_DOMAIN');
  if (sameDomain) throw conflict(`${sameDomain.name} already uses ${domain}`, { duplicates: dupes });
  if (!input.confirmDuplicate && dupes.some((d) => d.reason === 'SAME_NAME')) {
    throw conflict('A company with this name already exists. Open it instead, or confirm this is a different company.', { duplicates: dupes });
  }
  if (input.ownerMembershipId) {
    if (!ctx.permissions.has('company.update') && input.ownerMembershipId !== ctx.membershipId) throw forbidden('Only users who can edit any company can assign another owner');
    await assertStaffMember(ctx, input.ownerMembershipId);
  }
  const stageId = input.stageId ? (await assertStage(ctx, input.stageId)).id : stages[0]!.id;
  // Users who may only edit their own companies own what they create, or they couldn't edit it.
  const ownerMembershipId = input.ownerMembershipId ?? (ctx.permissions.has('company.update') ? null : ctx.membershipId);

  const company = await prisma.$transaction(async (tx) => {
    const c = await tx.company.create({
      data: {
        organizationId: ctx.organizationId,
        name: input.name,
        normalizedName,
        domain,
        website: input.website ?? null,
        careersUrl: input.careersUrl ?? null,
        linkedinUrl: input.linkedinUrl ?? null,
        industry: input.industry ?? null,
        sizeBand: input.sizeBand ?? null,
        headquarters: input.headquarters ?? null,
        description: input.description ?? null,
        recruitmentChannels: input.recruitmentChannels ?? [],
        tags: input.tags ?? [],
        notes: input.notes ?? null,
        stageId,
        ownerMembershipId,
        createdById: ctx.userId,
      },
    });
    await tx.companySource.create({ data: { companyId: c.id, kind: input.source?.kind ?? 'MANUAL', detail: input.source?.detail ?? null, url: input.source?.url ?? null, createdById: ctx.userId } });
    await logActivity(tx, ctx, c.id, { kind: 'NOTE', summary: 'Company added', metadata: { duplicatesAcknowledged: input.confirmDuplicate && dupes.length ? dupes.map((d) => d.id) : undefined } });
    await audit({ action: 'company.created', entityType: 'Company', entityId: c.id, organizationId: ctx.organizationId, metadata: { name: c.name, domain }, req }, tx);
    return c;
  });
  return { id: company.id };
}

export async function getCompany(ctx: OrgContext, id: string) {
  const c = await prisma.company.findFirst({
    where: { id, organizationId: ctx.organizationId, deletedAt: null },
    include: {
      stage: { select: { id: true, name: true, outcome: true } },
      owner: { select: { id: true, user: { select: { fullName: true } } } },
      contacts: { orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }] },
      sources: { orderBy: { createdAt: 'asc' } },
      followUps: { where: { status: 'OPEN' }, orderBy: { dueAt: 'asc' }, include: { assignee: { select: { id: true, user: { select: { fullName: true } } } } } },
      drives: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, status: true, employmentType: true, ctcMinLpa: true, ctcMaxLpa: true, applicationDeadline: true, createdAt: true, _count: { select: { applications: true } } },
      },
      recruiters: { where: { status: { not: 'REVOKED' } }, select: { id: true, status: true, title: true, user: { select: { fullName: true, email: true } } } },
    },
  });
  if (!c) throw notFound('Company');

  const offers = await prisma.offer.findMany({
    where: { organizationId: ctx.organizationId, companyId: id, status: { in: LIVE_OFFER_STATUSES } },
    select: { membershipId: true, ctcLpa: true, createdAt: true },
  });
  const byYear = new Map<number, { offers: number; students: Set<string> }>();
  for (const o of offers) {
    const y = o.createdAt.getFullYear();
    const e = byYear.get(y) ?? { offers: 0, students: new Set() };
    e.offers++;
    e.students.add(o.membershipId);
    byYear.set(y, e);
  }
  const ctcs = offers.map((o) => o.ctcLpa).filter((v): v is number => v != null);

  return {
    ...c,
    canEdit: canEditCompany(ctx, c),
    placementHistory: {
      totalOffers: offers.length,
      uniqueStudents: new Set(offers.map((o) => o.membershipId)).size,
      highestCtcLpa: ctcs.length ? Math.max(...ctcs) : null,
      averageCtcLpa: ctcs.length ? Math.round((ctcs.reduce((a, b) => a + b, 0) / ctcs.length) * 100) / 100 : null,
      byYear: [...byYear.entries()].sort((a, b) => b[0] - a[0]).map(([year, e]) => ({ year, offers: e.offers, students: e.students.size })),
    },
    alumniConnections: await alumniConnections(ctx.organizationId, c.normalizedName),
  };
}

/** Alumni (who chose to be listed) currently or previously employed at the company. */
async function alumniConnections(organizationId: string, normalizedName: string) {
  const first = normalizedName.split(' ')[0];
  if (!first || first.length < 2) return [];
  const rows = await prisma.alumniProfile.findMany({
    where: {
      organizationId,
      directoryVisible: true,
      membership: { status: 'ACTIVE', deletedAt: null },
      OR: [{ currentCompany: { contains: first, mode: 'insensitive' } }, { employments: { some: { company: { contains: first, mode: 'insensitive' } } } }],
    },
    select: {
      membershipId: true,
      currentCompany: true,
      currentTitle: true,
      graduationYear: true,
      linkedinUrl: true,
      membership: { select: { user: { select: { fullName: true } }, department: { select: { code: true } } } },
      employments: { select: { company: true, title: true, isCurrent: true } },
    },
    take: 200,
  });
  return rows
    .map((a) => {
      const current = a.currentCompany && normalizeCompanyName(a.currentCompany) === normalizedName;
      const past = a.employments.find((e) => normalizeCompanyName(e.company) === normalizedName);
      if (!current && !past) return null;
      return {
        membershipId: a.membershipId,
        fullName: a.membership.user.fullName,
        department: a.membership.department?.code ?? null,
        graduationYear: a.graduationYear,
        title: current ? a.currentTitle : past?.title ?? null,
        current: Boolean(current || past?.isCurrent),
        linkedinUrl: a.linkedinUrl,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 50);
}

export async function updateCompany(ctx: OrgContext, id: string, input: z.infer<typeof updateCompanyBody>, req: Request) {
  const c = await editableCompany(ctx, id);
  const data: Prisma.CompanyUncheckedUpdateInput = {};
  if (input.name !== undefined && input.name !== c.name) {
    data.name = input.name;
    data.normalizedName = normalizeCompanyName(input.name);
  }
  if (input.website !== undefined) {
    const domain = domainFromUrl(input.website);
    if (domain && domain !== c.domain) {
      const clash = await prisma.company.findFirst({ where: { organizationId: ctx.organizationId, domain, deletedAt: null, NOT: { id } }, select: { name: true } });
      if (clash) throw conflict(`${clash.name} already uses ${domain}`);
    }
    data.website = input.website;
    data.domain = domain;
  }
  for (const k of ['careersUrl', 'linkedinUrl', 'industry', 'sizeBand', 'headquarters', 'description', 'notes', 'recruitmentChannels', 'tags'] as const) {
    if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  }
  let ownerChange: { from: string | null; to: string | null; userId?: string } | null = null;
  if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== c.ownerMembershipId) {
    if (!ctx.permissions.has('company.update')) throw forbidden('Only users who can edit any company can reassign it');
    const owner = input.ownerMembershipId ? await assertStaffMember(ctx, input.ownerMembershipId) : null;
    data.ownerMembershipId = input.ownerMembershipId;
    ownerChange = { from: c.ownerMembershipId, to: input.ownerMembershipId, userId: owner?.userId };
  }
  let stageChange: { from: string | null; to: string } | null = null;
  if (input.stageId !== undefined && input.stageId && input.stageId !== c.stageId) {
    const s = await assertStage(ctx, input.stageId);
    data.stageId = s.id;
    stageChange = { from: c.stageId, to: s.name };
  }
  await prisma.$transaction(async (tx) => {
    await tx.company.update({ where: { id }, data });
    if (stageChange) await logActivity(tx, ctx, id, { kind: 'STAGE_CHANGE', summary: `Moved to ${stageChange.to}` });
    if (ownerChange) {
      await logActivity(tx, ctx, id, { kind: 'NOTE', summary: ownerChange.to ? 'Owner reassigned' : 'Owner removed', metadata: { from: ownerChange.from, to: ownerChange.to } });
      if (ownerChange.userId && ownerChange.userId !== ctx.userId) {
        await notify({ userIds: [ownerChange.userId], organizationId: ctx.organizationId, type: 'company.assigned', title: `${input.name ?? c.name} was assigned to you`, link: `/app/org/${ctx.organizationId}/companies/${id}` }, tx);
      }
    }
    await audit({ action: 'company.updated', entityType: 'Company', entityId: id, organizationId: ctx.organizationId, metadata: { fields: Object.keys(data) }, req }, tx);
  });
}

export async function moveStage(ctx: OrgContext, id: string, stageId: string, note: string | null, req: Request) {
  const c = await editableCompany(ctx, id);
  const s = await assertStage(ctx, stageId);
  if (c.stageId === s.id) return;
  await prisma.$transaction(async (tx) => {
    await tx.company.update({ where: { id }, data: { stageId: s.id } });
    await logActivity(tx, ctx, id, { kind: 'STAGE_CHANGE', summary: `Moved to ${s.name}`, details: note });
    await audit({ action: 'company.stage_changed', entityType: 'Company', entityId: id, organizationId: ctx.organizationId, metadata: { from: c.stageId, to: s.id }, req }, tx);
  });
}

export async function deleteCompany(ctx: OrgContext, id: string, req: Request) {
  if (!ctx.permissions.has('company.update')) throw forbidden();
  const c = await loadCompany(ctx, id);
  const [drives, offers] = await Promise.all([
    prisma.placementDrive.count({ where: { companyId: id, deletedAt: null } }),
    prisma.offer.count({ where: { companyId: id } }),
  ]);
  if (drives || offers) throw conflict('This company has drives or offers on record, so it can’t be removed. Move it to “Not interested” instead.');
  await prisma.$transaction(async (tx) => {
    await tx.company.update({ where: { id }, data: { deletedAt: new Date(), domain: null } });
    await tx.recruiter.updateMany({ where: { companyId: id }, data: { status: 'REVOKED' } });
    await audit({ action: 'company.deleted', entityType: 'Company', entityId: id, organizationId: ctx.organizationId, metadata: { name: c.name }, req }, tx);
  });
}

// ───────────────────────── Contacts ─────────────────────────

export async function addContact(ctx: OrgContext, companyId: string, input: z.infer<typeof contactBody>) {
  await editableCompany(ctx, companyId);
  return prisma.$transaction(async (tx) => {
    if (input.email) {
      const dup = await tx.companyContact.findFirst({ where: { companyId, email: input.email } });
      if (dup) throw conflict(`${dup.name} already has this email address`);
    }
    if (input.isPrimary) await tx.companyContact.updateMany({ where: { companyId }, data: { isPrimary: false } });
    const contact = await tx.companyContact.create({
      data: {
        companyId,
        name: input.name,
        title: input.title ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        linkedinUrl: input.linkedinUrl ?? null,
        isPrimary: input.isPrimary ?? false,
        verificationStatus: input.verificationStatus ?? 'UNVERIFIED',
        verifiedAt: input.verificationStatus === 'VERIFIED' ? new Date() : null,
        optedOutAt: input.optedOut ? new Date() : null,
        notes: input.notes ?? null,
      },
    });
    await logActivity(tx, ctx, companyId, { kind: 'CONTACT', summary: `Added contact ${contact.name}`, contactId: contact.id });
    return contact;
  });
}

export async function updateContact(ctx: OrgContext, companyId: string, contactId: string, input: Partial<z.infer<typeof contactBody>>) {
  await editableCompany(ctx, companyId);
  const existing = await prisma.companyContact.findFirst({ where: { id: contactId, companyId } });
  if (!existing) throw notFound('Contact');
  return prisma.$transaction(async (tx) => {
    if (input.email && input.email !== existing.email) {
      const dup = await tx.companyContact.findFirst({ where: { companyId, email: input.email, NOT: { id: contactId } } });
      if (dup) throw conflict(`${dup.name} already has this email address`);
    }
    if (input.isPrimary) await tx.companyContact.updateMany({ where: { companyId, NOT: { id: contactId } }, data: { isPrimary: false } });
    const { optedOut, ...rest } = input;
    const data: Prisma.CompanyContactUpdateInput = { ...rest };
    if (input.verificationStatus && input.verificationStatus !== existing.verificationStatus) data.verifiedAt = input.verificationStatus === 'VERIFIED' ? new Date() : null;
    if (optedOut !== undefined) data.optedOutAt = optedOut ? existing.optedOutAt ?? new Date() : null;
    const c = await tx.companyContact.update({ where: { id: contactId }, data });
    if (optedOut !== undefined && Boolean(existing.optedOutAt) !== optedOut) {
      await logActivity(tx, ctx, companyId, { kind: 'CONTACT', summary: optedOut ? `${c.name} opted out of contact` : `${c.name} opted back in`, contactId });
    }
    return c;
  });
}

export async function deleteContact(ctx: OrgContext, companyId: string, contactId: string) {
  await editableCompany(ctx, companyId);
  const c = await prisma.companyContact.findFirst({ where: { id: contactId, companyId } });
  if (!c) throw notFound('Contact');
  await prisma.$transaction(async (tx) => {
    await tx.companyContact.delete({ where: { id: contactId } });
    await logActivity(tx, ctx, companyId, { kind: 'CONTACT', summary: `Removed contact ${c.name}` });
  });
}

// ───────────────────────── Activities ─────────────────────────

export async function listActivities(ctx: OrgContext, companyId: string, page: number, pageSize: number) {
  await loadCompany(ctx, companyId);
  const where = { companyId };
  const [rows, total] = await Promise.all([
    prisma.companyActivity.findMany({ where, orderBy: { occurredAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.companyActivity.count({ where }),
  ]);
  const actorIds = [...new Set(rows.map((r) => r.actorMembershipId).filter((x): x is string => !!x))];
  const actors = await prisma.organizationMembership.findMany({ where: { id: { in: actorIds } }, select: { id: true, user: { select: { fullName: true } } } });
  const contactIds = [...new Set(rows.map((r) => r.contactId).filter((x): x is string => !!x))];
  const contacts = await prisma.companyContact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true } });
  const an = new Map(actors.map((a) => [a.id, a.user.fullName]));
  const cn = new Map(contacts.map((c) => [c.id, c.name]));
  return paged(
    rows.map((r) => ({ id: r.id, kind: r.kind, summary: r.summary, details: r.details, occurredAt: r.occurredAt, actorName: r.actorMembershipId ? an.get(r.actorMembershipId) ?? null : null, contactName: r.contactId ? cn.get(r.contactId) ?? null : null })),
    total,
    { page, pageSize },
  );
}

export async function addActivity(ctx: OrgContext, companyId: string, input: z.infer<typeof activityBody>) {
  await editableCompany(ctx, companyId);
  if (input.contactId) {
    const ok = await prisma.companyContact.findFirst({ where: { id: input.contactId, companyId }, select: { id: true } });
    if (!ok) throw badRequest('Unknown contact');
  }
  if (input.occurredAt && input.occurredAt.getTime() > Date.now() + 5 * 60_000) throw badRequest('Log past activity here; use a follow-up for something planned');
  await prisma.$transaction(async (tx) => {
    await logActivity(tx, ctx, companyId, { kind: input.kind, summary: input.summary, details: input.details, contactId: input.contactId, occurredAt: input.occurredAt });
    await tx.company.update({ where: { id: companyId }, data: { updatedAt: new Date() } });
  });
}

// ───────────────────────── Follow-ups ─────────────────────────

async function refreshNextFollowUp(tx: Tx, companyId: string) {
  const next = await tx.followUp.findFirst({ where: { companyId, status: 'OPEN' }, orderBy: { dueAt: 'asc' }, select: { dueAt: true } });
  await tx.company.update({ where: { id: companyId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
}

export async function addFollowUp(ctx: OrgContext, companyId: string, input: z.infer<typeof followUpBody>) {
  const c = await editableCompany(ctx, companyId);
  const assigneeId = input.assigneeMembershipId ?? ctx.membershipId;
  const assignee = await assertStaffMember(ctx, assigneeId);
  return prisma.$transaction(async (tx) => {
    const f = await tx.followUp.create({ data: { organizationId: ctx.organizationId, companyId, title: input.title, dueAt: input.dueAt, assigneeMembershipId: assigneeId, createdById: ctx.userId } });
    await refreshNextFollowUp(tx, companyId);
    await logActivity(tx, ctx, companyId, { kind: 'FOLLOW_UP', summary: `Follow-up planned: ${input.title}`, metadata: { followUpId: f.id, dueAt: input.dueAt.toISOString() } });
    if (assignee.userId !== ctx.userId) {
      await notify({ userIds: [assignee.userId], organizationId: ctx.organizationId, type: 'crm.followup.assigned', title: `Follow-up for ${c.name}: ${input.title}`, link: `/app/org/${ctx.organizationId}/companies/${companyId}` }, tx);
    }
    return f;
  });
}

export async function setFollowUpStatus(ctx: OrgContext, followUpId: string, status: 'DONE' | 'CANCELLED' | 'OPEN') {
  const f = await prisma.followUp.findFirst({ where: { id: followUpId, organizationId: ctx.organizationId } });
  if (!f) throw notFound('Follow-up');
  const c = await loadCompany(ctx, f.companyId);
  if (f.assigneeMembershipId !== ctx.membershipId && !canEditCompany(ctx, c)) throw forbidden();
  await prisma.$transaction(async (tx) => {
    await tx.followUp.update({ where: { id: f.id }, data: { status, completedAt: status === 'DONE' ? new Date() : null } });
    await refreshNextFollowUp(tx, f.companyId);
    if (status === 'DONE') await logActivity(tx, ctx, f.companyId, { kind: 'FOLLOW_UP', summary: `Follow-up done: ${f.title}` });
  });
}

export async function listFollowUps(ctx: OrgContext, q: z.infer<typeof followUpListQuery>) {
  const rows = await prisma.followUp.findMany({
    where: {
      organizationId: ctx.organizationId,
      status: q.status,
      company: { deletedAt: null },
      ...(q.mine === 'true' ? { assigneeMembershipId: ctx.membershipId } : {}),
      ...(q.companyId ? { companyId: q.companyId } : {}),
    },
    orderBy: { dueAt: q.status === 'OPEN' ? 'asc' : 'desc' },
    take: 200,
    include: { company: { select: { id: true, name: true } }, assignee: { select: { id: true, user: { select: { fullName: true } } } } },
  });
  const now = Date.now();
  return rows.map((f) => ({ ...f, overdue: f.status === 'OPEN' && f.dueAt.getTime() < now }));
}

// ───────────────────────── Board ─────────────────────────

export async function pipelineBoard(ctx: OrgContext, owner?: string) {
  const stages = await ensureStages(ctx.organizationId);
  const companies = await prisma.company.findMany({
    where: {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(owner === 'me' ? { ownerMembershipId: ctx.membershipId } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: 1000,
    select: { id: true, name: true, industry: true, stageId: true, nextFollowUpAt: true, ownerMembershipId: true, owner: { select: { user: { select: { fullName: true } } } } },
  });
  return {
    stages: stages.map((s) => ({
      id: s.id,
      name: s.name,
      outcome: s.outcome,
      companies: companies
        .filter((c) => c.stageId === s.id)
        .map(({ ownerMembershipId, owner: o, stageId: _s, ...c }) => ({ ...c, ownerName: o?.user.fullName ?? null, canEdit: canEditCompany(ctx, { ownerMembershipId }) })),
    })),
    unstaged: companies.filter((c) => !c.stageId || !stages.some((s) => s.id === c.stageId)).length,
    truncated: companies.length === 1000,
  };
}
