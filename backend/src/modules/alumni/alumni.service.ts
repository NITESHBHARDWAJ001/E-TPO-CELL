import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { OrgContext } from '../../rbac/context.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const optUrl = optStr(300).refine((v) => v == null || /^https?:\/\/\S+$/i.test(v), 'Enter a full URL starting with http:// or https://');
const dateStr = z.string().trim().min(1).transform((v, c) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) { c.addIssue({ code: 'custom', message: 'Invalid date' }); return z.NEVER; }
  return d;
});
const optDate = z.union([z.string().trim(), z.null()]).optional().transform((v, c) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) { c.addIssue({ code: 'custom', message: 'Invalid date' }); return z.NEVER; }
  return d;
});

// ───────────────────────── Alumni profile ─────────────────────────

export const alumniProfileBody = z
  .object({
    currentCompany: optStr(160),
    currentTitle: optStr(120),
    industry: optStr(80),
    location: optStr(120),
    linkedinUrl: optUrl,
    bio: optStr(2000),
    openToMentor: z.boolean(),
    openToReferrals: z.boolean(),
    mentorshipTopics: z.array(z.string().trim().min(2).max(40)).max(10),
    directoryVisible: z.boolean(),
  })
  .partial();

export const employmentBody = z.object({
  company: z.string().trim().min(2).max(160),
  title: z.string().trim().min(2).max(120),
  location: optStr(120),
  startDate: dateStr,
  endDate: optDate,
  isCurrent: z.boolean().default(false),
});

function requireAlumnus(ctx: OrgContext) {
  if (!ctx.permissions.has('alumni.profile.update.own')) throw forbidden('This is available to alumni');
}

export async function getMyAlumniProfile(ctx: OrgContext) {
  requireAlumnus(ctx);
  const p = await prisma.alumniProfile.findUnique({ where: { membershipId: ctx.membershipId }, include: { employments: { orderBy: { startDate: 'desc' } } } });
  if (!p) throw notFound('Alumni profile');
  return p;
}

export async function updateMyAlumniProfile(ctx: OrgContext, body: z.infer<typeof alumniProfileBody>) {
  requireAlumnus(ctx);
  const p = await prisma.alumniProfile.findUnique({ where: { membershipId: ctx.membershipId } });
  if (!p) throw notFound('Alumni profile');
  if (body.mentorshipTopics) body.mentorshipTopics = [...new Set(body.mentorshipTopics)];
  // Saving is also saying "this is right".
  return prisma.alumniProfile.update({ where: { id: p.id }, data: { ...body, confirmedAt: new Date() } });
}

export async function confirmMyDetails(ctx: OrgContext) {
  requireAlumnus(ctx);
  const done = await prisma.alumniProfile.updateMany({ where: { membershipId: ctx.membershipId }, data: { confirmedAt: new Date() } });
  if (!done.count) throw notFound('Alumni profile');
}

const FRESH_DAYS = 180;
const staleWhere = (organizationId: string): Prisma.AlumniProfileWhereInput => ({
  organizationId, membership: { status: 'ACTIVE', deletedAt: null, roles: { some: { revokedAt: null, role: { key: 'ALUMNI' } } } },
});

/** How much of the graduate data can be trusted, by graduating year. Staff only. */
export async function detailsHealth(ctx: OrgContext) {
  if (ctx.userType !== 'ORGANIZATION_STAFF') throw forbidden();
  const rows = await prisma.alumniProfile.findMany({ where: staleWhere(ctx.organizationId), select: { graduationYear: true, currentCompany: true, confirmedAt: true, openToMentor: true, openToReferrals: true } });
  const since = Date.now() - FRESH_DAYS * 86_400_000;
  const years = new Map<number | null, { year: number | null; total: number; confirmed: number; withCompany: number }>();
  for (const r of rows) {
    const y = years.get(r.graduationYear) ?? { year: r.graduationYear, total: 0, confirmed: 0, withCompany: 0 };
    y.total++;
    if (r.confirmedAt && r.confirmedAt.getTime() > since) y.confirmed++;
    if (r.currentCompany) y.withCompany++;
    years.set(r.graduationYear, y);
  }
  return { total: rows.length, confirmed: [...years.values()].reduce((n, y) => n + y.confirmed, 0), mentors: rows.filter((r) => r.openToMentor).length, referrers: rows.filter((r) => r.openToReferrals).length, freshDays: FRESH_DAYS, years: [...years.values()].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)) };
}

/** In-app request to check their details, to those who have not done so lately and were not asked in the last 30 days. */
export async function askToConfirm(ctx: OrgContext, graduationYear: number | null, req: Request) {
  if (ctx.userType !== 'ORGANIZATION_STAFF') throw forbidden();
  const rows = await prisma.alumniProfile.findMany({ where: { AND: [staleWhere(ctx.organizationId), graduationYear ? { graduationYear } : {}, { OR: [{ confirmedAt: null }, { confirmedAt: { lt: new Date(Date.now() - FRESH_DAYS * 86_400_000) } }] }] }, select: { userId: true } });
  const asked = new Set((await prisma.notification.findMany({ where: { organizationId: ctx.organizationId, type: 'alumni.confirm', createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { userId: true } })).map((n) => n.userId));
  const to = rows.map((r) => r.userId).filter((u) => !asked.has(u));
  await notify({ userIds: to, organizationId: ctx.organizationId, type: 'alumni.confirm', title: 'Are your work details still right?', body: 'One tap to confirm, or update them if you have moved.', link: `/app/org/${ctx.organizationId}/alumni/me` });
  await audit({ action: 'alumni.confirmation_requested', entityType: 'AlumniProfile', organizationId: ctx.organizationId, metadata: { count: to.length, graduationYear }, req });
  return { sent: to.length, recentlyAsked: rows.length - to.length };
}

export async function addEmployment(ctx: OrgContext, body: z.infer<typeof employmentBody>) {
  requireAlumnus(ctx);
  const p = await prisma.alumniProfile.findUnique({ where: { membershipId: ctx.membershipId } });
  if (!p) throw notFound('Alumni profile');
  if (body.endDate && body.endDate < body.startDate) throw badRequest('End date cannot be before the start date');
  if ((await prisma.alumniEmployment.count({ where: { alumniProfileId: p.id } })) >= 20) throw badRequest('At most 20 positions');
  return prisma.$transaction(async (tx) => {
    const e = await tx.alumniEmployment.create({ data: { ...body, endDate: body.isCurrent ? null : body.endDate, alumniProfileId: p.id } });
    // Keep the headline fields in sync with the current position.
    if (body.isCurrent) await tx.alumniProfile.update({ where: { id: p.id }, data: { currentCompany: body.company, currentTitle: body.title } });
    return e;
  });
}

export async function deleteEmployment(ctx: OrgContext, id: string) {
  requireAlumnus(ctx);
  const e = await prisma.alumniEmployment.findFirst({ where: { id, alumniProfile: { membershipId: ctx.membershipId } } });
  if (!e) throw notFound('Position');
  await prisma.alumniEmployment.delete({ where: { id } });
}

// ───────────────────────── Directory ─────────────────────────

export const directoryQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
  q: z.string().trim().max(120).optional(),
  graduationYear: z.coerce.number().int().min(1950).max(2100).optional(),
  departmentId: z.string().max(40).optional(),
  mentorsOnly: z.enum(['true', 'false']).optional(),
  referralsOnly: z.enum(['true', 'false']).optional(),
});

/** Directory shows only alumni who opted in, with active memberships. No emails or phone numbers. */
export async function directory(ctx: OrgContext, q: z.infer<typeof directoryQuery>) {
  if (!ctx.permissions.has('alumni.read')) throw forbidden();
  const where: Prisma.AlumniProfileWhereInput = {
    organizationId: ctx.organizationId,
    directoryVisible: true,
    membership: { status: 'ACTIVE', deletedAt: null, roles: { some: { revokedAt: null, role: { key: 'ALUMNI', organizationId: null } } }, ...(q.departmentId ? { departmentId: q.departmentId } : {}) },
    ...(q.graduationYear ? { graduationYear: q.graduationYear } : {}),
    ...(q.mentorsOnly === 'true' ? { openToMentor: true } : {}),
    ...(q.referralsOnly === 'true' ? { openToReferrals: true } : {}),
    ...(q.q
      ? {
          OR: [
            { membership: { user: { fullName: { contains: q.q, mode: 'insensitive' } } } },
            { currentCompany: { contains: q.q, mode: 'insensitive' } },
            { currentTitle: { contains: q.q, mode: 'insensitive' } },
            { industry: { contains: q.q, mode: 'insensitive' } },
            { mentorshipTopics: { has: q.q } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.alumniProfile.findMany({
      where,
      orderBy: [{ graduationYear: 'desc' }, { updatedAt: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        membershipId: true,
        graduationYear: true,
        currentCompany: true,
        currentTitle: true,
        industry: true,
        location: true,
        linkedinUrl: true,
        bio: true,
        openToMentor: true,
        openToReferrals: true,
        mentorshipTopics: true,
        membership: { select: { user: { select: { fullName: true } }, department: { select: { code: true, name: true } } } },
      },
    }),
    prisma.alumniProfile.count({ where }),
  ]);
  return {
    items: rows.map(({ membership, ...r }) => ({ ...r, fullName: membership.user.fullName, department: membership.department, isSelf: r.membershipId === ctx.membershipId })),
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
  };
}

// ───────────────────────── Mentorship ─────────────────────────

export const mentorshipBody = z.object({
  mentorMembershipId: z.string().min(10).max(40),
  topic: z.string().trim().min(3).max(120),
  message: z.string().trim().min(20, 'Tell the mentor a bit about what you need (20+ characters)').max(2000),
});
export const respondBody = z.object({ action: z.enum(['ACCEPT', 'DECLINE', 'COMPLETE']), note: optStr(1000) });

const MAX_PENDING_MENTORSHIP = 3;

export async function requestMentorship(ctx: OrgContext, body: z.infer<typeof mentorshipBody>, req: Request) {
  if (!ctx.permissions.has('mentorship.request')) throw forbidden();
  if (body.mentorMembershipId === ctx.membershipId) throw badRequest('You cannot request mentorship from yourself');
  const mentor = await prisma.alumniProfile.findFirst({
    where: { organizationId: ctx.organizationId, membershipId: body.mentorMembershipId, openToMentor: true, directoryVisible: true, membership: { status: 'ACTIVE', deletedAt: null } },
    select: { membershipId: true, userId: true },
  });
  if (!mentor) throw notFound('Mentor');
  const [pending, duplicate] = await Promise.all([
    prisma.mentorshipRequest.count({ where: { menteeMembershipId: ctx.membershipId, status: 'PENDING' } }),
    prisma.mentorshipRequest.findFirst({ where: { menteeMembershipId: ctx.membershipId, mentorMembershipId: mentor.membershipId, status: { in: ['PENDING', 'ACCEPTED'] } } }),
  ]);
  if (duplicate) throw conflict('You already have an open request with this mentor');
  if (pending >= MAX_PENDING_MENTORSHIP) throw badRequest(`You can have at most ${MAX_PENDING_MENTORSHIP} pending requests. Wait for a reply or cancel one.`);
  return prisma.$transaction(async (tx) => {
    const r = await tx.mentorshipRequest.create({ data: { organizationId: ctx.organizationId, mentorMembershipId: mentor.membershipId, menteeMembershipId: ctx.membershipId, topic: body.topic, message: body.message } });
    const me = await tx.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
    await notify({ userIds: [mentor.userId], organizationId: ctx.organizationId, type: 'mentorship.requested', title: `${me.fullName} asked you for mentorship`, body: body.topic, link: `/app/org/${ctx.organizationId}/alumni/mentorship` }, tx);
    await audit({ action: 'mentorship.requested', entityType: 'MentorshipRequest', entityId: r.id, organizationId: ctx.organizationId, req }, tx);
    return r;
  });
}

export async function listMentorships(ctx: OrgContext) {
  const select = {
    id: true, topic: true, message: true, status: true, responseNote: true, createdAt: true, respondedAt: true, closedAt: true,
    mentor: { select: { id: true, user: { select: { fullName: true } }, alumniProfile: { select: { currentCompany: true, currentTitle: true, linkedinUrl: true } } } },
    mentee: { select: { id: true, user: { select: { fullName: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
  } satisfies Prisma.MentorshipRequestSelect;
  const [asMentee, asMentor] = await Promise.all([
    prisma.mentorshipRequest.findMany({ where: { organizationId: ctx.organizationId, menteeMembershipId: ctx.membershipId }, orderBy: { createdAt: 'desc' }, select: select, take: 100 }),
    ctx.permissions.has('alumni.mentor')
      ? prisma.mentorshipRequest.findMany({ where: { organizationId: ctx.organizationId, mentorMembershipId: ctx.membershipId }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], select: select, take: 100 })
      : Promise.resolve([]),
  ]);
  // Contact details are revealed only inside an accepted mentorship.
  const withContact = async (rows: typeof asMentee, counterpart: 'mentor' | 'mentee') => {
    const accepted = rows.filter((r) => r.status === 'ACCEPTED').map((r) => r[counterpart].id);
    const emails = accepted.length
      ? await prisma.organizationMembership.findMany({ where: { id: { in: accepted } }, select: { id: true, user: { select: { email: true } } } })
      : [];
    const byId = new Map(emails.map((e) => [e.id, e.user.email]));
    return rows.map((r) => ({ ...r, counterpartEmail: byId.get(r[counterpart].id) ?? null }));
  };
  return { asMentee: await withContact(asMentee, 'mentor'), asMentor: await withContact(asMentor, 'mentee') };
}

export async function respondMentorship(ctx: OrgContext, id: string, body: z.infer<typeof respondBody>, req: Request) {
  if (!ctx.permissions.has('alumni.mentor')) throw forbidden();
  const r = await prisma.mentorshipRequest.findFirst({ where: { id, organizationId: ctx.organizationId, mentorMembershipId: ctx.membershipId }, include: { mentee: { select: { userId: true } } } });
  if (!r) throw notFound('Request');
  const transitions: Record<string, { from: string; to: 'ACCEPTED' | 'DECLINED' | 'COMPLETED' }> = {
    ACCEPT: { from: 'PENDING', to: 'ACCEPTED' },
    DECLINE: { from: 'PENDING', to: 'DECLINED' },
    COMPLETE: { from: 'ACCEPTED', to: 'COMPLETED' },
  };
  const t = transitions[body.action]!;
  if (r.status !== t.from) throw conflict(`This request is ${r.status.toLowerCase()}`);
  return prisma.$transaction(async (tx) => {
    const updated = await tx.mentorshipRequest.update({
      where: { id },
      data: { status: t.to, responseNote: body.note ?? r.responseNote, respondedAt: r.respondedAt ?? new Date(), closedAt: t.to === 'ACCEPTED' ? null : new Date() },
    });
    await notify({ userIds: [r.mentee.userId], organizationId: ctx.organizationId, type: `mentorship.${t.to.toLowerCase()}`, title: `Your mentorship request was ${t.to.toLowerCase()}`, body: body.note ?? undefined, link: `/app/org/${ctx.organizationId}/alumni/mentorship`, severity: t.to === 'DECLINED' ? 'WARNING' : 'SUCCESS' }, tx);
    await audit({ action: `mentorship.${t.to.toLowerCase()}`, entityType: 'MentorshipRequest', entityId: id, organizationId: ctx.organizationId, req }, tx);
    return updated;
  });
}

export async function cancelMentorship(ctx: OrgContext, id: string) {
  const r = await prisma.mentorshipRequest.findFirst({ where: { id, organizationId: ctx.organizationId, menteeMembershipId: ctx.membershipId } });
  if (!r) throw notFound('Request');
  if (r.status !== 'PENDING' && r.status !== 'ACCEPTED') throw conflict('This request is already closed');
  return prisma.mentorshipRequest.update({ where: { id }, data: { status: 'CANCELLED', closedAt: new Date() } });
}

// ───────────────────────── Referrals ─────────────────────────

export const referralBody = z.object({
  company: z.string().trim().min(2).max(160),
  title: z.string().trim().min(2).max(160),
  location: optStr(120),
  description: z.string().trim().min(20).max(4000),
  jobUrl: optUrl,
  closesAt: optDate,
});
export const referralRequestBody = z.object({ note: z.string().trim().min(20).max(2000), resumeId: z.string().min(10).max(40).nullish() });
export const referralDecisionBody = z.object({ status: z.enum(['REFERRED', 'DECLINED']), note: optStr(1000) });

export async function listReferrals(ctx: OrgContext, mine: boolean) {
  if (!ctx.permissions.has('alumni.read')) throw forbidden();
  const now = new Date();
  const rows = await prisma.referralOpportunity.findMany({
    where: mine
      ? { organizationId: ctx.organizationId, postedByMembershipId: ctx.membershipId }
      : { organizationId: ctx.organizationId, status: 'OPEN', OR: [{ closesAt: null }, { closesAt: { gt: now } }], postedBy: { status: 'ACTIVE' } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      postedBy: { select: { id: true, user: { select: { fullName: true } }, alumniProfile: { select: { currentTitle: true, currentCompany: true } } } },
      _count: { select: { requests: true } },
      requests: { where: { requesterMembershipId: ctx.membershipId }, select: { id: true, status: true } },
    },
  });
  return rows.map(({ requests, ...r }) => ({ ...r, myRequest: requests[0] ?? null, isMine: r.postedByMembershipId === ctx.membershipId }));
}

export async function postReferral(ctx: OrgContext, body: z.infer<typeof referralBody>, req: Request) {
  if (!ctx.permissions.has('alumni.referral.post')) throw forbidden();
  if (body.closesAt && body.closesAt < new Date()) throw badRequest('Closing date must be in the future');
  const open = await prisma.referralOpportunity.count({ where: { postedByMembershipId: ctx.membershipId, status: 'OPEN' } });
  if (open >= 20) throw badRequest('Close some of your open referrals before posting more');
  const r = await prisma.referralOpportunity.create({ data: { ...body, organizationId: ctx.organizationId, postedByMembershipId: ctx.membershipId } });
  await audit({ action: 'referral.posted', entityType: 'ReferralOpportunity', entityId: r.id, organizationId: ctx.organizationId, req });
  return r;
}

export async function closeReferral(ctx: OrgContext, id: string) {
  const r = await prisma.referralOpportunity.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!r) throw notFound('Referral');
  if (r.postedByMembershipId !== ctx.membershipId && !ctx.permissions.has('alumni.manage')) throw forbidden();
  return prisma.referralOpportunity.update({ where: { id }, data: { status: 'CLOSED' } });
}

export async function requestReferral(ctx: OrgContext, id: string, body: z.infer<typeof referralRequestBody>, req: Request) {
  if (!ctx.permissions.has('alumni.referral.request')) throw forbidden();
  const r = await prisma.referralOpportunity.findFirst({ where: { id, organizationId: ctx.organizationId, status: 'OPEN' }, include: { postedBy: { select: { userId: true } } } });
  if (!r || (r.closesAt && r.closesAt < new Date())) throw notFound('Referral');
  if (r.postedByMembershipId === ctx.membershipId) throw badRequest('You posted this referral');
  if (body.resumeId) {
    const own = await prisma.resume.findFirst({ where: { id: body.resumeId, profile: { membershipId: ctx.membershipId } } });
    if (!own) throw badRequest('Choose one of your own résumés');
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.referralRequest.create({ data: { opportunityId: id, requesterMembershipId: ctx.membershipId, note: body.note, resumeId: body.resumeId ?? null } });
      const me = await tx.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
      await notify({ userIds: [r.postedBy.userId], organizationId: ctx.organizationId, type: 'referral.requested', title: `${me.fullName} requested a referral`, body: `${r.title} at ${r.company}`, link: `/app/org/${ctx.organizationId}/alumni/referrals/${id}` }, tx);
      await audit({ action: 'referral.requested', entityType: 'ReferralRequest', entityId: created.id, organizationId: ctx.organizationId, req }, tx);
      return created;
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict('You already requested this referral');
    throw e;
  }
}

export async function getReferral(ctx: OrgContext, id: string) {
  if (!ctx.permissions.has('alumni.read')) throw forbidden();
  const r = await prisma.referralOpportunity.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { postedBy: { select: { id: true, user: { select: { fullName: true } }, alumniProfile: { select: { currentTitle: true, currentCompany: true } } } } },
  });
  if (!r) throw notFound('Referral');
  const isMine = r.postedByMembershipId === ctx.membershipId;
  // Only the poster sees the requests (and résumés attached to them).
  const requests = isMine
    ? await prisma.referralRequest.findMany({
        where: { opportunityId: id },
        orderBy: { createdAt: 'asc' },
        include: {
          requester: { select: { id: true, user: { select: { fullName: true, email: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } },
        },
      })
    : [];
  const resumeIds = requests.map((q) => q.resumeId).filter(Boolean) as string[];
  const resumes = resumeIds.length ? await prisma.resume.findMany({ where: { id: { in: resumeIds } }, select: { id: true, fileId: true, version: true } }) : [];
  const resumeById = new Map(resumes.map((x) => [x.id, x]));
  const myRequest = isMine ? null : await prisma.referralRequest.findFirst({ where: { opportunityId: id, requesterMembershipId: ctx.membershipId } });
  return { ...r, isMine, myRequest, requests: requests.map((q) => ({ ...q, resume: q.resumeId ? (resumeById.get(q.resumeId) ?? null) : null })) };
}

export async function decideReferralRequest(ctx: OrgContext, opportunityId: string, requestId: string, body: z.infer<typeof referralDecisionBody>, req: Request) {
  const q = await prisma.referralRequest.findFirst({
    where: { id: requestId, opportunityId, opportunity: { organizationId: ctx.organizationId, postedByMembershipId: ctx.membershipId } },
    include: { requester: { select: { userId: true } }, opportunity: { select: { title: true, company: true } } },
  });
  if (!q) throw notFound('Request');
  if (q.status !== 'PENDING') throw conflict('This request was already handled');
  return prisma.$transaction(async (tx) => {
    const u = await tx.referralRequest.update({ where: { id: requestId }, data: { status: body.status, responseNote: body.note } });
    await notify({ userIds: [q.requester.userId], organizationId: ctx.organizationId, type: `referral.${body.status.toLowerCase()}`, title: body.status === 'REFERRED' ? `You were referred for ${q.opportunity.title} at ${q.opportunity.company}` : `Referral request for ${q.opportunity.title} was declined`, body: body.note ?? undefined, link: `/app/org/${ctx.organizationId}/alumni/referrals/${opportunityId}`, severity: body.status === 'REFERRED' ? 'SUCCESS' : 'INFO' }, tx);
    await audit({ action: `referral.${body.status.toLowerCase()}`, entityType: 'ReferralRequest', entityId: requestId, organizationId: ctx.organizationId, req }, tx);
    return u;
  });
}

export async function withdrawReferralRequest(ctx: OrgContext, opportunityId: string) {
  const q = await prisma.referralRequest.findFirst({ where: { opportunityId, requesterMembershipId: ctx.membershipId, opportunity: { organizationId: ctx.organizationId } } });
  if (!q) throw notFound('Request');
  if (q.status !== 'PENDING') throw conflict('This request was already handled');
  return prisma.referralRequest.update({ where: { id: q.id }, data: { status: 'WITHDRAWN' } });
}

// ───────────────────────── Events ─────────────────────────

export const eventBody = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  kind: z.enum(['TALK', 'WEBINAR', 'WORKSHOP', 'MEETUP', 'REUNION', 'OTHER']).default('TALK'),
  startsAt: dateStr,
  endsAt: optDate,
  location: optStr(200),
  onlineUrl: optUrl,
  capacity: z.coerce.number().int().min(1).max(100000).nullish(),
  audience: z.enum(['ALL', 'STUDENTS', 'ALUMNI']).default('ALL'),
});

function checkEventDates(b: { startsAt?: Date; endsAt?: Date | null }) {
  if (b.startsAt && b.endsAt && b.endsAt < b.startsAt) throw badRequest('The event cannot end before it starts');
}

export async function listEvents(ctx: OrgContext, includeDrafts: boolean) {
  const manage = ctx.permissions.has('alumni.manage');
  if (!manage && !ctx.permissions.has('alumni.read') && !ctx.permissions.has('alumni.event.register')) throw forbidden();
  const events = await prisma.alumniEvent.findMany({
    where: { organizationId: ctx.organizationId, ...(manage && includeDrafts ? {} : { status: 'PUBLISHED' }) },
    orderBy: { startsAt: 'asc' },
    take: 200,
    include: {
      _count: { select: { registrations: { where: { status: 'REGISTERED' } } } },
      registrations: { where: { membershipId: ctx.membershipId }, select: { status: true } },
    },
  });
  return events.map(({ registrations, _count, ...e }) => {
    const mine = registrations[0]?.status ?? null;
    // The join link is private: hiding it in the UI is not enough, so it is not sent unless the caller may use it.
    const mayJoin = manage || mine === 'REGISTERED';
    return { ...e, onlineUrl: mayJoin ? e.onlineUrl : null, registered: _count.registrations, myRegistration: mine };
  });
}

export async function createEvent(ctx: OrgContext, body: z.infer<typeof eventBody>, req: Request) {
  if (!ctx.permissions.has('alumni.manage')) throw forbidden();
  checkEventDates(body);
  const e = await prisma.alumniEvent.create({ data: { ...body, organizationId: ctx.organizationId, createdByMembershipId: ctx.membershipId } });
  await audit({ action: 'alumni.event.created', entityType: 'AlumniEvent', entityId: e.id, organizationId: ctx.organizationId, req });
  return e;
}

export async function updateEvent(ctx: OrgContext, id: string, body: Partial<z.infer<typeof eventBody>> & { status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' }, req: Request) {
  if (!ctx.permissions.has('alumni.manage')) throw forbidden();
  const e = await prisma.alumniEvent.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!e) throw notFound('Event');
  if (e.status === 'CANCELLED') throw conflict('Cancelled events cannot be changed');
  checkEventDates({ startsAt: body.startsAt ?? e.startsAt, endsAt: body.endsAt === undefined ? e.endsAt : body.endsAt });
  return prisma.$transaction(async (tx) => {
    const u = await tx.alumniEvent.update({ where: { id }, data: body });
    if (body.status && body.status !== e.status) {
      await audit({ action: `alumni.event.${body.status.toLowerCase()}`, entityType: 'AlumniEvent', entityId: id, organizationId: ctx.organizationId, req }, tx);
      if (body.status === 'CANCELLED') {
        const regs = await tx.eventRegistration.findMany({ where: { eventId: id, status: 'REGISTERED' }, select: { membership: { select: { userId: true } } } });
        await notify({ userIds: regs.map((r) => r.membership.userId), organizationId: ctx.organizationId, type: 'alumni.event.cancelled', title: `Cancelled: ${e.title}`, link: `/app/org/${ctx.organizationId}/alumni/events`, severity: 'WARNING' }, tx);
      }
    }
    return u;
  });
}

export async function registerForEvent(ctx: OrgContext, id: string, register: boolean) {
  if (!ctx.permissions.has('alumni.event.register')) throw forbidden();
  return prisma.$transaction(async (tx) => {
    // Lock the event row so concurrent registrations can't exceed capacity.
    await tx.$queryRaw`SELECT id FROM "AlumniEvent" WHERE id = ${id} FOR UPDATE`;
    const e = await tx.alumniEvent.findFirst({ where: { id, organizationId: ctx.organizationId, status: 'PUBLISHED' } });
    if (!e) throw notFound('Event');
    if (e.startsAt < new Date()) throw conflict('This event has already started');
    if (!register) {
      await tx.eventRegistration.updateMany({ where: { eventId: id, membershipId: ctx.membershipId }, data: { status: 'CANCELLED' } });
      return { status: 'CANCELLED' };
    }
    if (e.audience !== 'ALL') {
      const roleKeys = ctx.roleKeys;
      const ok = e.audience === 'STUDENTS' ? roleKeys.includes('STUDENT') : roleKeys.includes('ALUMNI');
      if (!ok) throw forbidden(`This event is for ${e.audience.toLowerCase()} only`);
    }
    if (e.capacity != null) {
      const n = await tx.eventRegistration.count({ where: { eventId: id, status: 'REGISTERED', NOT: { membershipId: ctx.membershipId } } });
      if (n >= e.capacity) throw conflict('This event is full');
    }
    await tx.eventRegistration.upsert({
      where: { eventId_membershipId: { eventId: id, membershipId: ctx.membershipId } },
      create: { eventId: id, membershipId: ctx.membershipId },
      update: { status: 'REGISTERED' },
    });
    return { status: 'REGISTERED' };
  });
}

export async function eventRegistrations(ctx: OrgContext, id: string) {
  if (!ctx.permissions.has('alumni.manage')) throw forbidden();
  const e = await prisma.alumniEvent.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!e) throw notFound('Event');
  return prisma.eventRegistration.findMany({
    where: { eventId: id, status: 'REGISTERED' },
    orderBy: { createdAt: 'asc' },
    select: { id: true, createdAt: true, membership: { select: { id: true, user: { select: { fullName: true, email: true } }, department: { select: { code: true } }, batch: { select: { name: true } } } } },
  });
}
