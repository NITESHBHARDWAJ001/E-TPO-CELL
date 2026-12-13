/**
 * Bulk student import from CSV. Rows become *invitations* (STUDENT role, pre-filled roll number,
 * department and batch) — never accounts with passwords chosen by staff.
 *
 * Bulk-email safeguards:
 *  - dry run first; committing requires an explicit `sendEmails` flag to send anything;
 *  - at most MAX_ROWS rows per import;
 *  - emails are queued as background jobs, spaced EMAIL_SPACING_MS apart, one per invitation (dedupe key);
 *  - addresses already in the organization or already invited are skipped, never re-sent.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { can, type OrgContext } from '../../rbac/context.js';
import { audit } from '../../services/audit.js';
import { jobs } from '../../services/jobs/index.js';
import { sendInvitationEmail } from '../invitations/invitations.service.js';

export const MAX_ROWS = 1000;
export const EMAIL_SPACING_MS = 2000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ROLL_RE = /^[A-Za-z0-9/_.-]{2,40}$/;

/** RFC 4180 CSV: quoted fields, escaped quotes, CRLF/LF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw badRequest('The CSV has an unclosed quote');
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  email: 'email', 'email address': 'email',
  student_id: 'studentId', 'student id': 'studentId', roll: 'studentId', roll_number: 'studentId', 'roll number': 'studentId', enrollment: 'studentId',
  department: 'department', department_code: 'department', dept: 'department',
  batch: 'batch', batch_name: 'batch',
};

export interface ImportRowResult {
  row: number;
  email: string;
  studentId: string | null;
  status: 'VALID' | 'INVITED' | 'SKIPPED' | 'ERROR';
  messages: string[];
}

export async function runImport(ctx: OrgContext, input: { csv: string; fileName?: string; dryRun: boolean; sendEmails: boolean }, req: Request) {
  if (!ctx.permissions.has('student.create')) throw forbidden();
  const table = parseCsv(input.csv);
  if (table.length < 2) throw badRequest('The CSV needs a header row and at least one student');
  const header = table[0]!.map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? null);
  const col = (k: string) => header.indexOf(k);
  if (col('email') < 0) throw badRequest('Missing required column: email');
  const body = table.slice(1);
  if (body.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows per import (this file has ${body.length})`);

  const [departments, batches, studentRole] = await Promise.all([
    prisma.department.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, select: { id: true, code: true } }),
    prisma.batch.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, select: { id: true, name: true, departmentId: true } }),
    prisma.role.findFirstOrThrow({ where: { organizationId: null, key: 'STUDENT' } }),
  ]);
  const deptByCode = new Map(departments.map((d) => [d.code.toLowerCase(), d]));
  const batchByName = new Map(batches.map((b) => [b.name.toLowerCase(), b]));

  const cell = (r: string[], k: string) => (col(k) >= 0 ? (r[col(k)] ?? '').trim() : '');
  const parsed = body.map((r, i) => {
    const email = cell(r, 'email').toLowerCase();
    const studentId = cell(r, 'studentId') || null;
    const deptCode = cell(r, 'department');
    const batchName = cell(r, 'batch');
    const messages: string[] = [];
    if (!EMAIL_RE.test(email) || email.length > 254) messages.push('Invalid email address');
    if (studentId && !ROLL_RE.test(studentId)) messages.push('Student ID may only contain letters, digits and / _ . -');
    const dept = deptCode ? deptByCode.get(deptCode.toLowerCase()) : undefined;
    if (deptCode && !dept) messages.push(`Unknown department code "${deptCode}"`);
    const batch = batchName ? batchByName.get(batchName.toLowerCase()) : undefined;
    if (batchName && !batch) messages.push(`Unknown batch "${batchName}"`);
    if (dept && batch?.departmentId && batch.departmentId !== dept.id) messages.push('Batch belongs to a different department');
    const departmentId = dept?.id ?? batch?.departmentId ?? null;
    const batchId = batch?.id ?? null;
    if (!can(ctx, 'student.create', { departmentId, batchId })) messages.push('Outside your department/batch scope');
    return { row: i + 2, email, studentId, departmentId, batchId, messages };
  });

  // Duplicates inside the file.
  const seenEmail = new Map<string, number>();
  const seenRoll = new Map<string, number>();
  for (const p of parsed) {
    if (p.email) {
      if (seenEmail.has(p.email)) p.messages.push(`Duplicate email (also on row ${seenEmail.get(p.email)})`);
      else seenEmail.set(p.email, p.row);
    }
    if (p.studentId) {
      const k = p.studentId.toLowerCase();
      if (seenRoll.has(k)) p.messages.push(`Duplicate student ID (also on row ${seenRoll.get(k)})`);
      else seenRoll.set(k, p.row);
    }
  }

  // Conflicts with existing data.
  const emails = parsed.filter((p) => !p.messages.length).map((p) => p.email);
  const rolls = parsed.filter((p) => p.studentId).map((p) => p.studentId!);
  const [members, invites, rollTaken] = await Promise.all([
    prisma.organizationMembership.findMany({ where: { organizationId: ctx.organizationId, deletedAt: null, user: { email: { in: emails } } }, select: { user: { select: { email: true } } } }),
    prisma.invitation.findMany({ where: { organizationId: ctx.organizationId, status: 'PENDING', expiresAt: { gt: new Date() }, email: { in: emails } }, select: { email: true } }),
    prisma.organizationMembership.findMany({ where: { organizationId: ctx.organizationId, studentId: { in: rolls, mode: 'insensitive' } }, select: { studentId: true } }),
  ]);
  const memberSet = new Set(members.map((m) => m.user.email));
  const inviteSet = new Set(invites.map((i) => i.email));
  const rollSet = new Set(rollTaken.map((r) => r.studentId!.toLowerCase()));

  const results: ImportRowResult[] = parsed.map((p) => {
    if (p.messages.length) return { row: p.row, email: p.email, studentId: p.studentId, status: 'ERROR', messages: p.messages };
    if (memberSet.has(p.email)) return { row: p.row, email: p.email, studentId: p.studentId, status: 'SKIPPED', messages: ['Already a member of this organization'] };
    if (inviteSet.has(p.email)) return { row: p.row, email: p.email, studentId: p.studentId, status: 'SKIPPED', messages: ['Already has a pending invitation'] };
    if (p.studentId && rollSet.has(p.studentId.toLowerCase())) return { row: p.row, email: p.email, studentId: p.studentId, status: 'ERROR', messages: ['Student ID already belongs to another member'] };
    return { row: p.row, email: p.email, studentId: p.studentId, status: 'VALID', messages: [] };
  });
  const summary = (rs: ImportRowResult[]) => ({
    totalRows: rs.length,
    valid: rs.filter((r) => r.status === 'VALID' || r.status === 'INVITED').length,
    errors: rs.filter((r) => r.status === 'ERROR').length,
    skipped: rs.filter((r) => r.status === 'SKIPPED').length,
  });

  if (input.dryRun) return { dryRun: true, importId: null, ...summary(results), rows: results };

  const toInvite = parsed.filter((p, i) => results[i]!.status === 'VALID');
  if (!toInvite.length) throw badRequest('There are no valid rows to import');

  const imp = await prisma.$transaction(
    async (tx) => {
      const created = await tx.studentImport.create({
        data: { organizationId: ctx.organizationId, createdById: ctx.userId, fileName: input.fileName?.slice(0, 200), totalRows: results.length, validRows: toInvite.length, report: [] },
      });
      const invitationIds: string[] = [];
      for (const p of toInvite) {
        const inv = await tx.invitation.create({
          data: {
            organizationId: ctx.organizationId,
            email: p.email,
            userType: 'STUDENT_ALUMNI',
            roleGrants: [{ roleId: studentRole.id, scopeType: 'OWN', departmentIds: [], batchIds: [] }] as unknown as Prisma.InputJsonValue,
            departmentId: p.departmentId,
            batchId: p.batchId,
            studentId: p.studentId,
            importId: created.id,
            // Placeholder hash; the real token is minted when the email job runs (never stored raw).
            tokenHash: sha256(randomToken(32)),
            invitedById: ctx.userId,
            expiresAt: new Date(Date.now() + 14 * 86_400_000),
          },
        });
        invitationIds.push(inv.id);
        const r = results.find((x) => x.row === p.row)!;
        r.status = 'INVITED';
      }
      const s = summary(results);
      await tx.studentImport.update({
        where: { id: created.id },
        data: { invitedRows: invitationIds.length, skippedRows: s.skipped + s.errors, report: results as unknown as Prisma.InputJsonValue, emailsQueued: input.sendEmails },
      });
      await audit({ action: 'student.import.committed', entityType: 'StudentImport', entityId: created.id, organizationId: ctx.organizationId, metadata: { invited: invitationIds.length, emails: input.sendEmails }, req }, tx);
      return { id: created.id, invitationIds };
    },
    { timeout: 60_000 },
  );

  if (input.sendEmails) {
    const start = Date.now();
    for (const [i, id] of imp.invitationIds.entries()) {
      await jobs.enqueue('invitation.send', { invitationId: id }, { organizationId: ctx.organizationId, dedupeKey: `invitation.send:${id}`, runAt: new Date(start + i * EMAIL_SPACING_MS), maxAttempts: 3 });
    }
  }
  return { dryRun: false, importId: imp.id, emailsQueued: input.sendEmails, ...summary(results), rows: results };
}

/** Job handler: mint a fresh token for a pending invitation and email it. */
export async function sendQueuedInvitation(payload: unknown) {
  const { invitationId } = payload as { invitationId: string };
  const inv = await prisma.invitation.findUnique({ where: { id: invitationId }, include: { organization: { select: { name: true, status: true } }, invitedBy: { select: { fullName: true } } } });
  if (!inv || inv.status !== 'PENDING' || inv.expiresAt < new Date() || inv.organization.status !== 'ACTIVE') return { skipped: true };
  const token = randomToken(32);
  await prisma.invitation.update({ where: { id: inv.id }, data: { tokenHash: sha256(token) } });
  await sendInvitationEmail(inv.email, inv.organization.name, token, inv.invitedBy?.fullName);
  return { sent: true };
}

export async function listImports(ctx: OrgContext) {
  if (!ctx.permissions.has('student.create')) throw forbidden();
  return prisma.studentImport.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, fileName: true, totalRows: true, validRows: true, invitedRows: true, skippedRows: true, emailsQueued: true, createdAt: true },
  });
}

export async function getImport(ctx: OrgContext, id: string) {
  if (!ctx.permissions.has('student.create')) throw forbidden();
  const imp = await prisma.studentImport.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!imp) throw badRequest('Import not found');
  const accepted = await prisma.invitation.count({ where: { importId: id, status: 'ACCEPTED' } });
  return { ...imp, accepted };
}

/** Queue invitation emails for an import committed without emails (same safeguards). */
export async function queueImportEmails(ctx: OrgContext, id: string, req: Request) {
  if (!ctx.permissions.has('student.create')) throw forbidden();
  const imp = await prisma.studentImport.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!imp) throw badRequest('Import not found');
  const pending = await prisma.invitation.findMany({ where: { importId: id, status: 'PENDING', expiresAt: { gt: new Date() } }, select: { id: true } });
  const start = Date.now();
  for (const [i, inv] of pending.entries()) {
    await jobs.enqueue('invitation.send', { invitationId: inv.id }, { organizationId: ctx.organizationId, dedupeKey: `invitation.send:${inv.id}`, runAt: new Date(start + i * EMAIL_SPACING_MS), maxAttempts: 3 });
  }
  await prisma.studentImport.update({ where: { id }, data: { emailsQueued: true } });
  await audit({ action: 'student.import.emails_queued', entityType: 'StudentImport', entityId: id, organizationId: ctx.organizationId, metadata: { count: pending.length }, req });
  return { queued: pending.length };
}
