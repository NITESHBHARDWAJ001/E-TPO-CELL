/**
 * The college's side of a student record: marks from the exam office, the student's own plan after college, and pausing
 * someone from applying. Marks loaded here replace what the student typed and can no longer be edited by them.
 */
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { readXlsx } from '../../lib/xlsx.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { can, membershipAttrs, membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import { CAREER_PATHS } from '../placements/eligibility.js';
import { parseCsv } from './import.service.js';
import type { StudentAccess } from './students.service.js';

/** Excel in, the same CSV text the import screens already use out. Nothing is saved. */
export function sheetToCsv(data: Buffer): string {
  let rows: string[][];
  try {
    rows = readXlsx(data);
  } catch (err) {
    throw badRequest(err instanceof Error && !('code' in err) ? err.message : 'This Excel file could not be read. Save it again as .xlsx, or as CSV.');
  }
  if (!rows.length) throw badRequest('The first sheet is empty');
  return rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n');
}

// ───────────────────────── Marks ─────────────────────────

export const marksBody = z.object({ csv: z.string().min(1).max(900_000), dryRun: z.boolean().default(true) });
const MAX_ROWS = 5000;
const HEADERS: Record<string, string> = {
  'student id': 'studentId', student_id: 'studentId', roll: 'studentId', 'roll no': 'studentId', 'roll number': 'studentId', roll_number: 'studentId', enrollment: 'studentId', 'enrollment number': 'studentId', usn: 'studentId',
  email: 'email', 'email address': 'email',
  cgpa: 'cgpa', 'current cgpa': 'cgpa',
  '10th': 'tenthPercent', '10th %': 'tenthPercent', tenth: 'tenthPercent', 'tenth percent': 'tenthPercent', ssc: 'tenthPercent',
  '12th': 'twelfthPercent', '12th %': 'twelfthPercent', twelfth: 'twelfthPercent', 'twelfth percent': 'twelfthPercent', hsc: 'twelfthPercent',
  diploma: 'diplomaPercent', 'diploma %': 'diplomaPercent',
  'active backlogs': 'officialActiveBacklogs', active_backlogs: 'officialActiveBacklogs', backlogs: 'officialActiveBacklogs',
  'total backlogs': 'officialTotalBacklogs', total_backlogs: 'officialTotalBacklogs', 'backlog history': 'officialTotalBacklogs',
  'gap years': 'gapYears', gap_years: 'gapYears', gap: 'gapYears',
};
const FIELDS = { cgpa: ['CGPA', 0, 10, false], tenthPercent: ['10th', 0, 100, false], twelfthPercent: ['12th', 0, 100, false], diplomaPercent: ['Diploma', 0, 100, false], officialActiveBacklogs: ['Active backlogs', 0, 60, true], officialTotalBacklogs: ['Total backlogs', 0, 60, true], gapYears: ['Gap years', 0, 10, true] } as const;
type Field = keyof typeof FIELDS;

export async function importMarks(ctx: OrgContext, input: z.infer<typeof marksBody>, req: Request) {
  const table = parseCsv(input.csv);
  if (table.length < 2) throw badRequest('The sheet needs a header row and at least one student');
  const header = table[0]!.map((h) => HEADERS[h.trim().toLowerCase().replace(/\s+/g, ' ')] ?? null);
  const at = (k: string) => header.indexOf(k);
  if (at('studentId') < 0 && at('email') < 0) throw badRequest('Add a “Roll number” or “Email” column, so each row can be matched to a student');
  const fields = (Object.keys(FIELDS) as Field[]).filter((f) => at(f) >= 0);
  if (!fields.length) throw badRequest('No marks columns found. Use headings such as CGPA, 10th, 12th, Diploma, Active backlogs, Total backlogs, Gap years');
  const body = table.slice(1);
  if (body.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows at a time (this sheet has ${body.length})`);
  const cell = (r: string[], k: string) => (at(k) >= 0 ? (r[at(k)] ?? '').trim() : '');
  const rolls = body.map((r) => cell(r, 'studentId')).filter(Boolean);
  const emails = body.map((r) => cell(r, 'email').toLowerCase()).filter(Boolean);
  const members = await prisma.organizationMembership.findMany({
    where: { organizationId: ctx.organizationId, deletedAt: null, userType: 'STUDENT_ALUMNI', OR: [{ studentId: { in: rolls, mode: 'insensitive' } }, { user: { email: { in: emails } } }] },
    select: { id: true, userId: true, studentId: true, departmentId: true, batchId: true, user: { select: { fullName: true, email: true } }, studentProfile: true },
  });
  const byRoll = new Map(members.filter((m) => m.studentId).map((m) => [m.studentId!.toLowerCase(), m]));
  const byEmail = new Map(members.map((m) => [m.user.email, m]));
  const seen = new Set<string>();

  const rows = body.map((r, i) => {
    const roll = cell(r, 'studentId');
    const email = cell(r, 'email').toLowerCase();
    const messages: string[] = [];
    const m = (roll && byRoll.get(roll.toLowerCase())) || (email && byEmail.get(email)) || null;
    if (!m) messages.push('No student with this roll number or email');
    else if (roll && email && m.user.email !== email) messages.push('The roll number and email belong to different people');
    else if (!can(ctx, 'student.update', { departmentId: m.departmentId, batchId: m.batchId })) messages.push('Outside your department or batch');
    else if (seen.has(m.id)) messages.push('This student is in the sheet twice');
    if (m) seen.add(m.id);
    const values: Partial<Record<Field, number>> = {};
    for (const f of fields) {
      const raw = cell(r, f).replace(/%$/, '').trim();
      if (!raw || raw === '-' || /^(na|n\/a|nil)$/i.test(raw)) continue; // blank keeps what is there
      const n = Number(raw);
      const [label, min, max, whole] = FIELDS[f];
      if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) messages.push(`${label} “${raw.slice(0, 20)}” is not valid`);
      else values[f] = n;
    }
    if (values.officialActiveBacklogs != null && values.officialTotalBacklogs != null && values.officialActiveBacklogs > values.officialTotalBacklogs) messages.push('Active backlogs cannot be more than total backlogs');
    if (!messages.length && !Object.keys(values).length) messages.push('No marks on this row');
    const p = m?.studentProfile;
    const changes = (Object.entries(values) as [Field, number][]).filter(([k, v]) => (p?.[k] ?? null) !== v || (k === 'cgpa' && p?.cgpaScale !== 10)).map(([k, v]) => ({ field: FIELDS[k][0], from: p?.[k] ?? null, to: v }));
    return { row: i + 2, member: m, fullName: m?.user.fullName ?? null, studentId: m?.studentId ?? (roll || null), values, changes, messages, status: messages.length ? 'ERROR' : changes.length ? 'CHANGE' : 'SAME' };
  });
  const summary = { totalRows: rows.length, errors: rows.filter((r) => r.status === 'ERROR').length, changed: rows.filter((r) => r.status === 'CHANGE').length, unchanged: rows.filter((r) => r.status === 'SAME').length };
  const view = rows.map(({ member: _m, values: _v, ...r }) => r);
  if (input.dryRun) return { dryRun: true, ...summary, rows: view };

  const good = rows.filter((r) => r.status !== 'ERROR');
  if (!good.length) throw badRequest('There are no valid rows to save');
  const now = new Date();
  // Small groups, so a large college's file never holds one long transaction.
  for (let i = 0; i < good.length; i += 100) {
    await prisma.$transaction(async (tx) => {
      for (const r of good.slice(i, i + 100)) {
        const m = r.member!;
        const data = { ...r.values, ...(r.values.cgpa != null && { cgpaScale: 10 }), marksLockedAt: now };
        const p = await tx.studentProfile.upsert({ where: { membershipId: m.id }, create: { organizationId: ctx.organizationId, membershipId: m.id, userId: m.userId, ...data }, update: data });
        if (r.changes.length) {
          await tx.profileChangeLog.create({ data: { profileId: p.id, actorUserId: ctx.userId, actorKind: 'STAFF', section: 'academics', action: 'IMPORT', changes: Object.fromEntries(r.changes.map((c) => [c.field, { from: c.from, to: c.to }])) as Prisma.InputJsonValue } });
        }
      }
    }, { timeout: 60_000 });
  }
  const changed = good.filter((r) => r.changes.length).map((r) => r.member!.userId);
  await notify({ userIds: changed, organizationId: ctx.organizationId, type: 'student.marks_updated', title: 'Your marks were updated from the college record', body: 'Check them on your profile. If something is wrong, tell the placement office.', link: `/app/org/${ctx.organizationId}/profile` });
  await audit({ action: 'student.marks_imported', entityType: 'StudentProfile', organizationId: ctx.organizationId, metadata: { rows: good.length, changed: changed.length }, req });
  return { dryRun: false, ...summary, rows: view };
}

export async function setMarksLock(ctx: OrgContext, a: StudentAccess, locked: boolean, req: Request) {
  if (a.self) throw forbidden();
  const p = await prisma.studentProfile.findUnique({ where: { membershipId: a.membershipId }, select: { id: true } });
  if (!p) throw conflict('This student has no profile yet');
  await prisma.studentProfile.update({ where: { id: p.id }, data: { marksLockedAt: locked ? new Date() : null, ...(locked ? {} : { officialActiveBacklogs: null, officialTotalBacklogs: null }) } });
  await audit({ action: locked ? 'student.marks_locked' : 'student.marks_unlocked', entityType: 'StudentProfile', entityId: p.id, organizationId: ctx.organizationId, req });
}

// ───────────────────────── Plan after college ─────────────────────────

export const careerPathBody = z.object({ careerPath: z.enum(['SEEKING', 'HIGHER_STUDIES', 'OWN_BUSINESS', 'GOVT_EXAMS', 'NOT_INTERESTED']), detail: z.string().trim().max(200).nullish() });

export async function setCareerPath(ctx: OrgContext, a: StudentAccess, input: z.infer<typeof careerPathBody>, req: Request) {
  if (input.careerPath !== 'SEEKING') {
    const live = await prisma.driveApplication.count({ where: { membershipId: a.membershipId, status: { in: ['APPLIED', 'IN_PROCESS'] }, drive: { status: { in: ['PUBLISHED', 'CLOSED'] } } } });
    if (live) throw conflict(`${a.self ? 'You are' : 'This student is'} still in ${live} drive${live === 1 ? '' : 's'}. Withdraw from ${live === 1 ? 'it' : 'them'} first.`);
  }
  const data = { careerPath: input.careerPath, careerPathDetail: input.careerPath === 'SEEKING' ? null : (input.detail || null), careerPathAt: new Date() };
  await prisma.$transaction(async (tx) => {
    const p = await tx.studentProfile.upsert({ where: { membershipId: a.membershipId }, create: { organizationId: a.organizationId, membershipId: a.membershipId, userId: a.userId, ...data }, update: data });
    await tx.profileChangeLog.create({ data: { profileId: p.id, actorUserId: ctx.userId, actorKind: a.self ? 'SELF' : 'STAFF', section: 'plan', action: 'UPDATE', changes: { plan: CAREER_PATHS[input.careerPath], detail: data.careerPathDetail } as Prisma.InputJsonValue } });
    if (!a.self) await audit({ action: 'student.career_path_set', entityType: 'StudentProfile', entityId: p.id, organizationId: ctx.organizationId, metadata: { careerPath: input.careerPath }, req }, tx);
  });
}

// ───────────────────────── Pausing applications ─────────────────────────

export const blockBody = z.discriminatedUnion('blocked', [
  z.object({ blocked: z.literal(true), reason: z.string().trim().min(5, 'Give a reason the student can understand').max(300), until: z.coerce.date().nullish() }),
  z.object({ blocked: z.literal(false) }),
]);

export async function setBlock(ctx: OrgContext, membershipId: string, input: z.infer<typeof blockBody>, req: Request) {
  const attrs = await membershipAttrs(ctx.organizationId, membershipId);
  if (attrs.userType !== 'STUDENT_ALUMNI' || !can(ctx, 'placement.drive.manage', attrs)) throw forbidden('This student is outside your scope');
  if (input.blocked && input.until && input.until <= new Date()) throw badRequest('The end date has to be in the future');
  const data = input.blocked ? { placementBlockedAt: new Date(), placementBlockedUntil: input.until ?? null, placementBlockReason: input.reason } : { placementBlockedAt: null, placementBlockedUntil: null, placementBlockReason: null };
  const zone = await orgZone(ctx.organizationId);
  await prisma.$transaction(async (tx) => {
    const p = await tx.studentProfile.upsert({ where: { membershipId }, create: { organizationId: ctx.organizationId, membershipId, userId: attrs.ownerUserId!, ...data }, update: data });
    await notify({
      userIds: [attrs.ownerUserId!], organizationId: ctx.organizationId, type: 'placement.block', severity: input.blocked ? 'WARNING' : 'SUCCESS',
      title: input.blocked ? 'You can’t apply to drives for now' : 'You can apply to drives again',
      body: input.blocked ? `${input.reason}${input.until ? ` (until ${formatInZone(input.until, zone)})` : ''}. Drives you are already in are not affected. Talk to the placement office if this is wrong.` : undefined,
      link: `/app/org/${ctx.organizationId}/opportunities`,
    }, tx);
    await audit({ action: input.blocked ? 'student.placement_blocked' : 'student.placement_unblocked', entityType: 'StudentProfile', entityId: p.id, organizationId: ctx.organizationId, metadata: input.blocked ? { reason: input.reason, until: input.until?.toISOString() ?? null } : {}, req }, tx);
  });
}

// ───────────────────────── Résumé from the profile ─────────────────────────

export async function studentsInScope(ctx: OrgContext, key: string, ids: string[]) {
  const scope = membershipScopeWhere(ctx, key);
  if (!scope) throw forbidden();
  const rows = await prisma.organizationMembership.findMany({ where: { AND: [scope, { id: { in: ids }, userType: 'STUDENT_ALUMNI', status: 'ACTIVE' }] }, select: { id: true, userId: true } });
  if (rows.length !== new Set(ids).size) throw forbidden('Some students are outside your scope');
  return rows;
}
