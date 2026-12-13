import type { Request } from 'express';
import type { Prisma, RoleAuditAction } from '@prisma/client';
import { prisma, type Tx } from '../lib/prisma.js';
import { clientIp } from '../lib/http.js';

export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  organizationId?: string | null;
  actorUserId?: string | null;
  actorType?: 'USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
  metadata?: Prisma.InputJsonValue;
  req?: Request;
}

export async function audit(input: AuditInput, tx: Tx = prisma) {
  await tx.auditLog.create({
    data: {
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      organizationId: input.organizationId ?? null,
      actorUserId: input.actorUserId ?? input.req?.auth?.userId ?? null,
      actorType: input.actorType ?? 'USER',
      metadata: input.metadata,
      ipAddress: input.req ? clientIp(input.req) : null,
      userAgent: input.req?.headers['user-agent']?.slice(0, 300) ?? null,
    },
  });
}

export async function roleAudit(
  tx: Tx,
  data: {
    organizationId: string;
    actorUserId: string | null;
    action: RoleAuditAction;
    targetMembershipId?: string | null;
    roleId?: string | null;
    roleKey?: string | null;
    permissionKey?: string | null;
    before?: Prisma.InputJsonValue;
    after?: Prisma.InputJsonValue;
  },
) {
  await tx.roleAssignmentAuditLog.create({ data });
}
