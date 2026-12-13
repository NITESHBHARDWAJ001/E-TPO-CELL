import type { MembershipUserType, Prisma, ScopeType } from '@prisma/client';
import { prisma, type Tx } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { audit, roleAudit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { appLink, sendEmailSafe } from '../../services/email/index.js';

export interface RoleGrant {
  roleId: string;
  scopeType: ScopeType;
  departmentIds: string[];
  batchIds: string[];
}

export async function createInvitation(
  tx: Tx,
  input: {
    organizationId: string;
    email: string;
    userType: MembershipUserType;
    roleGrants: RoleGrant[];
    departmentId?: string | null;
    batchId?: string | null;
    invitedById: string | null;
    ttlDays?: number;
  },
) {
  // Revoke any earlier pending invitation for the same email in this org.
  await tx.invitation.updateMany({
    where: { organizationId: input.organizationId, email: input.email, status: 'PENDING' },
    data: { status: 'REVOKED' },
  });
  const token = randomToken(32);
  const invitation = await tx.invitation.create({
    data: {
      organizationId: input.organizationId,
      email: input.email,
      userType: input.userType,
      roleGrants: input.roleGrants as unknown as Prisma.InputJsonValue,
      departmentId: input.departmentId ?? null,
      batchId: input.batchId ?? null,
      tokenHash: sha256(token),
      invitedById: input.invitedById,
      expiresAt: new Date(Date.now() + (input.ttlDays ?? 7) * 86_400_000),
    },
  });
  return { invitation, token };
}

export async function sendInvitationEmail(email: string, orgName: string, token: string, inviterName?: string) {
  await sendEmailSafe({
    to: email,
    subject: `You're invited to join ${orgName} on E-TPO`,
    text: `Hello,\n\n${inviterName ? `${inviterName} has invited you` : 'You have been invited'} to join ${orgName} on the E-TPO platform.\n\nAccept the invitation (sign in or create an account with this email address):\n${appLink(`/invitations/${token}`)}\n\nThis invitation expires in 7 days.`,
  });
}

async function findValid(token: string) {
  const inv = await prisma.invitation.findUnique({
    where: { tokenHash: sha256(token) },
    include: { organization: { select: { id: true, name: true, status: true } } },
  });
  if (!inv) throw notFound('Invitation');
  if (inv.status !== 'PENDING') throw badRequest('This invitation is no longer valid');
  if (inv.expiresAt < new Date()) {
    await prisma.invitation.update({ where: { id: inv.id }, data: { status: 'EXPIRED' } });
    throw badRequest('This invitation has expired');
  }
  if (inv.organization.status !== 'ACTIVE') throw badRequest('This organization is not currently active');
  return inv;
}

export async function previewInvitation(token: string) {
  const inv = await findValid(token);
  const roleIds = (inv.roleGrants as unknown as RoleGrant[]).map((g) => g.roleId);
  const roles = await prisma.role.findMany({ where: { id: { in: roleIds } }, select: { name: true } });
  // Mask the email — the token holder may not be the invitee.
  const [local, domain] = inv.email.split('@');
  return {
    organization: { id: inv.organization.id, name: inv.organization.name },
    emailHint: `${local!.slice(0, 2)}***@${domain}`,
    userType: inv.userType,
    roles: roles.map((r) => r.name),
    expiresAt: inv.expiresAt,
  };
}

/**
 * Accept an invitation. The signed-in user's email must equal the invited email, which
 * binds the invitation to inbox ownership (the link was delivered there).
 */
export async function acceptInvitation(token: string, userId: string, req: import('express').Request) {
  const inv = await findValid(token);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.email !== inv.email) {
    throw forbidden('This invitation was sent to a different email address. Sign in with that address to accept it.');
  }
  const grants = inv.roleGrants as unknown as RoleGrant[];

  const membership = await prisma.$transaction(async (tx) => {
    const roles = await tx.role.findMany({
      where: {
        id: { in: grants.map((g) => g.roleId) },
        deletedAt: null,
        OR: [{ organizationId: null }, { organizationId: inv.organizationId }],
      },
    });
    for (const r of roles) {
      if (r.userType !== inv.userType) throw badRequest(`Role ${r.name} does not apply to this membership type`);
    }

    if (inv.studentId) {
      const taken = await tx.organizationMembership.findFirst({
        where: { organizationId: inv.organizationId, studentId: { equals: inv.studentId, mode: 'insensitive' }, NOT: { userId } },
        select: { id: true },
      });
      if (taken) throw badRequest('The student ID on this invitation already belongs to another member. Ask your placement office to correct it.');
    }
    const existing = await tx.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: inv.organizationId, userId } },
    });
    if (existing && existing.status === 'ACTIVE' && existing.userType !== inv.userType) {
      throw badRequest('You already belong to this organization with a different membership type');
    }
    const m = existing
      ? await tx.organizationMembership.update({
          where: { id: existing.id },
          data: {
            status: 'ACTIVE',
            userType: inv.userType,
            departmentId: inv.departmentId ?? existing.departmentId,
            batchId: inv.batchId ?? existing.batchId,
            studentId: inv.studentId ?? existing.studentId,
            verificationMethod: 'INVITATION',
            verifiedAt: new Date(),
            verifiedById: inv.invitedById,
            deletedAt: null,
          },
        })
      : await tx.organizationMembership.create({
          data: {
            organizationId: inv.organizationId,
            userId,
            userType: inv.userType,
            status: 'ACTIVE',
            departmentId: inv.departmentId,
            batchId: inv.batchId,
            studentId: inv.studentId,
            verificationMethod: 'INVITATION',
            verifiedAt: new Date(),
            verifiedById: inv.invitedById,
          },
        });

    for (const g of grants) {
      const role = roles.find((r) => r.id === g.roleId);
      if (!role) continue;
      const active = await tx.membershipRole.findFirst({ where: { membershipId: m.id, roleId: role.id, revokedAt: null } });
      if (active) continue;
      await tx.membershipRole.create({
        data: {
          membershipId: m.id,
          roleId: role.id,
          scopeType: g.scopeType,
          departmentIds: g.departmentIds,
          batchIds: g.batchIds,
          assignedById: inv.invitedById,
        },
      });
      await roleAudit(tx, {
        organizationId: inv.organizationId,
        actorUserId: inv.invitedById,
        action: 'ROLE_ASSIGNED',
        targetMembershipId: m.id,
        roleId: role.id,
        roleKey: role.key,
        after: { scopeType: g.scopeType, departmentIds: g.departmentIds, batchIds: g.batchIds, via: 'invitation' },
      });
    }

    await tx.invitation.update({
      where: { id: inv.id },
      data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedUserId: userId },
    });
    // Accepting a link sent to the inbox proves email ownership.
    if (!user.emailVerifiedAt) await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await audit(
      { action: 'invitation.accepted', entityType: 'Invitation', entityId: inv.id, organizationId: inv.organizationId, actorUserId: userId, req },
      tx,
    );
    if (inv.invitedById) {
      await notify(
        {
          userIds: [inv.invitedById],
          organizationId: inv.organizationId,
          type: 'membership.invitation_accepted',
          title: `${user.fullName} accepted your invitation`,
          link: `/app/org/${inv.organizationId}/members/${m.id}`,
          severity: 'SUCCESS',
        },
        tx,
      );
    }
    return m;
  });

  return { membershipId: membership.id, organizationId: inv.organizationId };
}
