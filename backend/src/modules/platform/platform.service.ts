import { env } from '../../config/env.js';
﻿import type { Request } from 'express';
import type { OrganizationStatus, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { paged, toSkipTake, type PaginationQuery } from '../../lib/http.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { sendEmailSafe } from '../../services/email/index.js';
import { ai } from '../../services/ai/index.js';
import { emailProvider } from '../../services/email/index.js';
import { createInvitation, sendInvitationEmail } from '../invitations/invitations.service.js';
import { PROTECTED_ROLE_KEY } from '../../rbac/catalogue.js';
import { orgSettingsSchema } from '../organizations/organizations.schemas.js';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'org';

async function uniqueSlug(base: string) {
  const root = slugify(base);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    if (!(await prisma.organization.findUnique({ where: { slug: candidate } }))) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

export async function platformStats() {
  const [orgByStatus, pendingRequests, infoRequested, users, activeMemberships, last30Orgs, last30Users] = await Promise.all([
    prisma.organization.groupBy({ by: ['status'], where: { deletedAt: null }, _count: true }),
    prisma.organizationRegistrationRequest.count({ where: { status: 'PENDING' } }),
    prisma.organizationRegistrationRequest.count({ where: { status: 'INFO_REQUESTED' } }),
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.organizationMembership.groupBy({ by: ['userType'], where: { status: 'ACTIVE', deletedAt: null }, _count: true }),
    prisma.organization.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 180 * 86_400_000) } },
      select: { createdAt: true },
    }),
    prisma.user.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 180 * 86_400_000) } },
      select: { createdAt: true },
    }),
  ]);
  const count = (s: OrganizationStatus) => orgByStatus.find((o) => o.status === s)?._count ?? 0;

  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    months.push(monthKey(d));
  }
  const growth = months.map((m) => ({
    month: m,
    organizations: last30Orgs.filter((o) => monthKey(o.createdAt) === m).length,
    users: last30Users.filter((u) => monthKey(u.createdAt) === m).length,
  }));

  return {
    organizations: {
      total: count('ACTIVE') + count('SUSPENDED') + count('DEACTIVATED'),
      active: count('ACTIVE'),
      suspended: count('SUSPENDED'),
      deactivated: count('DEACTIVATED'),
      pendingRequests,
      infoRequested,
    },
    users: {
      total: users,
      activeStaffMemberships: activeMemberships.find((m) => m.userType === 'ORGANIZATION_STAFF')?._count ?? 0,
      activeStudentAlumniMemberships: activeMemberships.find((m) => m.userType === 'STUDENT_ALUMNI')?._count ?? 0,
    },
    growth,
    integrations: integrationHealth(),
  };
}

export function integrationHealth() {
  return [
    { key: 'ai', name: `AI provider (${ai.name})`, configured: ai.configured, detail: ai.configured ? 'API key present' : 'Set GROQ_API_KEY (or AI_PROVIDER=grok with GROK_API_KEY) on the server' },
    {
      key: 'email',
      name: 'Outbound email',
      configured: emailProvider.configured && emailProvider.name !== 'console',
      detail: emailProvider.name === 'console' ? 'Console provider (development) â€” emails are logged, not sent' : `Provider: ${emailProvider.name}`,
    },
    { key: 'gmail', name: 'Gmail OAuth (outreach)', configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.INTEGRATION_ENCRYPTION_KEY), detail: 'Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and INTEGRATION_ENCRYPTION_KEY' },
    { key: 'storage', name: 'File storage', configured: true, detail: 'Local disk provider' },
  ];
}

export async function listRequests(q: PaginationQuery & { status?: string }) {
  const where: Prisma.OrganizationRegistrationRequestWhereInput = {
    ...(q.status ? { status: q.status as never } : {}),
    ...(q.q
      ? {
          OR: [
            { institutionName: { contains: q.q, mode: 'insensitive' } },
            { contactEmail: { contains: q.q, mode: 'insensitive' } },
            { city: { contains: q.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.organizationRegistrationRequest.findMany({ where, orderBy: { createdAt: q.order }, ...toSkipTake(q) }),
    prisma.organizationRegistrationRequest.count({ where }),
  ]);
  return paged(items, total, q);
}

export async function getRequest(id: string) {
  const r = await prisma.organizationRegistrationRequest.findUnique({ where: { id }, include: { organization: true } });
  if (!r) throw notFound('Registration request');
  const similar = await prisma.organization.findMany({
    where: { name: { contains: r.institutionName.split(' ').slice(0, 2).join(' '), mode: 'insensitive' } },
    select: { id: true, name: true, city: true, status: true },
    take: 5,
  });
  return { ...r, possibleDuplicates: similar };
}

export async function approveRequest(id: string, adminUserId: string, note: string | undefined, req: Request) {
  const request = await prisma.organizationRegistrationRequest.findUnique({ where: { id } });
  if (!request) throw notFound('Registration request');
  if (!['PENDING', 'INFO_REQUESTED'].includes(request.status)) throw conflict('This request has already been decided');

  const adminRole = await prisma.role.findFirst({ where: { organizationId: null, key: PROTECTED_ROLE_KEY } });
  if (!adminRole) throw badRequest('System roles are not seeded. Run `npm run db:seed`.');
  const slug = await uniqueSlug(request.institutionName);

  const { org, token } = await prisma.$transaction(async (tx) => {
    // Re-check inside the transaction to prevent double approval.
    const fresh = await tx.organizationRegistrationRequest.findUniqueOrThrow({ where: { id } });
    if (!['PENDING', 'INFO_REQUESTED'].includes(fresh.status)) throw conflict('This request has already been decided');

    const settings = orgSettingsSchema.parse({
      verification: { allowedEmailDomains: request.officialEmailDomain ? [request.officialEmailDomain] : [] },
    });
    const org = await tx.organization.create({
      data: {
        name: request.institutionName,
        slug,
        type: request.institutionType,
        website: request.website,
        contactEmail: request.contactEmail,
        contactPhone: request.contactPhone,
        addressLine: request.addressLine,
        city: request.city,
        state: request.state,
        country: request.country,
        postalCode: request.postalCode,
        affiliation: request.affiliation,
        accreditation: request.accreditation,
        status: 'ACTIVE',
        settings,
        approvedAt: new Date(),
        approvedById: adminUserId,
      },
    });
    await tx.organizationRegistrationRequest.update({
      where: { id },
      data: { status: 'APPROVED', reviewNote: note, reviewedById: adminUserId, reviewedAt: new Date(), organizationId: org.id },
    });
    const { token } = await createInvitation(tx, {
      organizationId: org.id,
      email: request.contactEmail,
      userType: 'ORGANIZATION_STAFF',
      roleGrants: [{ roleId: adminRole.id, scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] }],
      invitedById: null,
      ttlDays: 14,
    });
    await audit(
      {
        action: 'organization.approved',
        entityType: 'Organization',
        entityId: org.id,
        organizationId: org.id,
        actorUserId: adminUserId,
        actorType: 'PLATFORM_ADMIN',
        metadata: { requestId: id, note: note ?? null },
        req,
      },
      tx,
    );
    return { org, token };
  });

  await sendInvitationEmail(request.contactEmail, org.name, token, 'The E-TPO platform team');
  return org;
}

export async function rejectRequest(id: string, adminUserId: string, note: string, req: Request) {
  const request = await prisma.organizationRegistrationRequest.findUnique({ where: { id } });
  if (!request) throw notFound('Registration request');
  if (!['PENDING', 'INFO_REQUESTED'].includes(request.status)) throw conflict('This request has already been decided');
  await prisma.organizationRegistrationRequest.update({
    where: { id },
    data: { status: 'REJECTED', reviewNote: note, reviewedById: adminUserId, reviewedAt: new Date() },
  });
  await audit({ action: 'organization_request.rejected', entityType: 'OrganizationRegistrationRequest', entityId: id, actorType: 'PLATFORM_ADMIN', actorUserId: adminUserId, metadata: { note }, req });
  await sendEmailSafe({
    to: request.contactEmail,
    subject: 'Update on your organization registration',
    text: `Hello ${request.contactName},\n\nWe were unable to approve the registration of ${request.institutionName} at this time.\n\nReviewer note: ${note}\n\nYou may submit a new request with updated information.`,
  });
}

export async function requestInfo(id: string, adminUserId: string, note: string, req: Request) {
  const request = await prisma.organizationRegistrationRequest.findUnique({ where: { id } });
  if (!request) throw notFound('Registration request');
  if (request.status !== 'PENDING' && request.status !== 'INFO_REQUESTED') throw conflict('This request has already been decided');
  await prisma.organizationRegistrationRequest.update({
    where: { id },
    data: { status: 'INFO_REQUESTED', reviewNote: note, reviewedById: adminUserId, reviewedAt: new Date() },
  });
  await audit({ action: 'organization_request.info_requested', entityType: 'OrganizationRegistrationRequest', entityId: id, actorType: 'PLATFORM_ADMIN', actorUserId: adminUserId, metadata: { note }, req });
  await sendEmailSafe({
    to: request.contactEmail,
    subject: 'More information needed for your registration',
    text: `Hello ${request.contactName},\n\nTo continue reviewing ${request.institutionName}, we need the following:\n\n${note}\n\nPlease reply to this email with the details. Reference: ${request.id}`,
  });
}

export async function listOrganizations(q: PaginationQuery & { status?: OrganizationStatus }) {
  const where: Prisma.OrganizationWhereInput = {
    deletedAt: null,
    ...(q.status ? { status: q.status } : {}),
    ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { city: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.organization.findMany({
      where,
      orderBy: { createdAt: q.order },
      ...toSkipTake(q),
      include: { _count: { select: { memberships: { where: { status: 'ACTIVE' } } } } },
    }),
    prisma.organization.count({ where }),
  ]);
  return paged(
    rows.map(({ _count, settings: _s, ...o }) => ({ ...o, activeMembers: _count.memberships })),
    total,
    q,
  );
}

export async function getOrganization(id: string) {
  const org = await prisma.organization.findUnique({ where: { id }, include: { registrationRequest: true } });
  if (!org || org.deletedAt) throw notFound('Organization');
  const [members, departments, pendingInvites, admins] = await Promise.all([
    prisma.organizationMembership.groupBy({ by: ['userType', 'status'], where: { organizationId: id, deletedAt: null }, _count: true }),
    prisma.department.count({ where: { organizationId: id } }),
    prisma.invitation.count({ where: { organizationId: id, status: 'PENDING' } }),
    prisma.membershipRole.findMany({
      where: { revokedAt: null, role: { key: PROTECTED_ROLE_KEY, organizationId: null }, membership: { organizationId: id } },
      select: { membership: { select: { id: true, status: true, user: { select: { fullName: true, email: true } } } } },
    }),
  ]);
  const recentActivity = await prisma.auditLog.findMany({
    where: { organizationId: id },
    orderBy: { createdAt: 'desc' },
    take: 15,
    select: { id: true, action: true, entityType: true, createdAt: true, actor: { select: { fullName: true } } },
  });
  return {
    ...org,
    stats: { members, departments, pendingInvites },
    admins: admins.map((a) => a.membership),
    recentActivity,
  };
}

export async function setOrganizationStatus(id: string, status: OrganizationStatus, reason: string, adminUserId: string, req: Request) {
  const org = await prisma.organization.findUnique({ where: { id } });
  if (!org || org.deletedAt) throw notFound('Organization');
  if (org.status === status) return org;
  const updated = await prisma.organization.update({ where: { id }, data: { status, statusReason: reason } });
  await audit({
    action: `organization.status_changed`,
    entityType: 'Organization',
    entityId: id,
    organizationId: id,
    actorUserId: adminUserId,
    actorType: 'PLATFORM_ADMIN',
    metadata: { from: org.status, to: status, reason },
    req,
  });
  const admins = await prisma.membershipRole.findMany({
    where: { revokedAt: null, role: { key: PROTECTED_ROLE_KEY }, membership: { organizationId: id, status: 'ACTIVE' } },
    select: { membership: { select: { userId: true } } },
  });
  await notify({
    userIds: admins.map((a) => a.membership.userId),
    organizationId: id,
    type: 'organization.status_changed',
    title: `${org.name} is now ${status.toLowerCase()}`,
    body: reason,
    severity: status === 'ACTIVE' ? 'SUCCESS' : 'CRITICAL',
  });
  return updated;
}

/** Re-issue the initial admin invitation (e.g. the first one expired). */
export async function resendAdminInvitation(orgId: string, email: string, adminUserId: string, req: Request) {
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!org || org.deletedAt) throw notFound('Organization');
  const adminRole = await prisma.role.findFirstOrThrow({ where: { organizationId: null, key: PROTECTED_ROLE_KEY } });
  const { token } = await prisma.$transaction((tx) =>
    createInvitation(tx, {
      organizationId: orgId,
      email,
      userType: 'ORGANIZATION_STAFF',
      roleGrants: [{ roleId: adminRole.id, scopeType: 'ORGANIZATION', departmentIds: [], batchIds: [] }],
      invitedById: null,
      ttlDays: 14,
    }),
  );
  await audit({ action: 'organization.admin_invited', entityType: 'Organization', entityId: orgId, organizationId: orgId, actorUserId: adminUserId, actorType: 'PLATFORM_ADMIN', metadata: { email }, req });
  await sendInvitationEmail(email, org.name, token, 'The E-TPO platform team');
}

export async function listUsers(q: PaginationQuery) {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(q.q ? { OR: [{ email: { contains: q.q, mode: 'insensitive' } }, { fullName: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: q.order },
      ...toSkipTake(q),
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        totpEnabledAt: true,
        createdAt: true,
        platformAdmin: { select: { id: true } },
        memberships: { select: { status: true, userType: true, organization: { select: { id: true, name: true } } } },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return paged(items, total, q);
}

export async function setUserStatus(userId: string, status: 'ACTIVE' | 'DISABLED', adminUserId: string, req: Request) {
  if (userId === adminUserId) throw badRequest('You cannot change your own account status');
  const target = await prisma.user.findUnique({ where: { id: userId }, include: { platformAdmin: true } });
  if (!target) throw notFound('User');
  if (target.platformAdmin) throw badRequest('Platform administrator accounts are managed through the bootstrap CLI');
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { status, lockedUntil: null, failedLogins: 0 } }),
    ...(status === 'DISABLED'
      ? [prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'disabled_by_platform' } })]
      : []),
  ]);
  await audit({ action: 'user.status_changed', entityType: 'User', entityId: userId, actorUserId: adminUserId, actorType: 'PLATFORM_ADMIN', metadata: { status }, req });
}

export async function listAuditLogs(q: PaginationQuery & { organizationId?: string; action?: string }) {
  const where: Prisma.AuditLogWhereInput = {
    ...(q.organizationId ? { organizationId: q.organizationId } : {}),
    ...(q.action ? { action: { startsWith: q.action } } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(q),
      include: { actor: { select: { fullName: true, email: true } }, organization: { select: { name: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return paged(items, total, q);
}

export async function listErrors(q: PaginationQuery & { status: 'open' | 'resolved' }) {
  const where: Prisma.ErrorEventWhereInput = { resolvedAt: q.status === 'open' ? null : { not: null }, ...(q.q ? { OR: [{ message: { contains: q.q, mode: 'insensitive' } }, { route: { contains: q.q, mode: 'insensitive' } }] } : {}) };
  const [items, total] = await Promise.all([
    prisma.errorEvent.findMany({ where, orderBy: { lastAt: 'desc' }, ...toSkipTake(q), omit: { fingerprint: true } }),
    prisma.errorEvent.count({ where }),
  ]);
  return paged(items, total, q);
}

/** Marks a problem as dealt with. It opens again by itself if it comes back. */
export async function resolveError(id: string, userId: string, req: Request) {
  const done = await prisma.errorEvent.updateMany({ where: { id, resolvedAt: null }, data: { resolvedAt: new Date() } });
  if (!done.count) throw notFound('Open error');
  await audit({ action: 'platform.error_resolved', entityType: 'ErrorEvent', entityId: id, actorUserId: userId, req });
}
