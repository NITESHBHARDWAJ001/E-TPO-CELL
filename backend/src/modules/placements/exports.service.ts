/** Lists the office hands to a company or an inspector. Every download is audited, and limited to the caller's students. */
import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { writeXlsx, type Cell, type Sheet } from '../../lib/xlsx.js';
import { zipParts } from '../../lib/zip.js';
import { audit } from '../../services/audit.js';
import { storage } from '../../services/storage/index.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { csvCell } from '../analytics/export.js';
import { ACTIVE_APPLICATION, assertStaff, loadDrive } from './drives.service.js';
import { CAREER_PATHS } from './eligibility.js';
import { activeBacklogs, PLACED_STATUSES } from './facts.js';
import { cohortWhere, median, placementFigures } from './figures.js';
import { currentSeason, loadSeason } from './seasons.service.js';

const appSelect = {
  id: true, status: true, createdAt: true, resumeId: true,
  currentStage: { select: { name: true } },
  results: { select: { stageId: true, outcome: true, score: true } },
  membership: { select: { studentId: true, user: { select: { fullName: true, email: true, phone: true } }, department: { select: { code: true } }, batch: { select: { name: true, graduationYear: true } }, studentProfile: { select: { phone: true, gender: true, cgpa: true, cgpaScale: true, tenthPercent: true, twelfthPercent: true, diplomaPercent: true, gapYears: true, officialActiveBacklogs: true, marksLockedAt: true, linkedinUrl: true, githubUrl: true, backlogs: { select: { cleared: true } }, skills: { select: { name: true } } } } } },
} satisfies Prisma.DriveApplicationSelect;
type Row = Prisma.DriveApplicationGetPayload<{ select: typeof appSelect }>;
const human = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export const COLUMNS: Record<string, { label: string; get: (a: Row) => Cell }> = {
  name: { label: 'Name', get: (a) => a.membership.user.fullName },
  studentId: { label: 'Roll number', get: (a) => a.membership.studentId },
  department: { label: 'Department', get: (a) => a.membership.department?.code },
  batch: { label: 'Batch', get: (a) => a.membership.batch?.name },
  graduationYear: { label: 'Graduating', get: (a) => a.membership.batch?.graduationYear },
  email: { label: 'Email', get: (a) => a.membership.user.email },
  phone: { label: 'Phone', get: (a) => a.membership.studentProfile?.phone ?? a.membership.user.phone },
  gender: { label: 'Gender', get: (a) => (a.membership.studentProfile?.gender ? human(a.membership.studentProfile.gender) : null) },
  cgpa: { label: 'CGPA', get: (a) => a.membership.studentProfile?.cgpa },
  tenth: { label: '10th %', get: (a) => a.membership.studentProfile?.tenthPercent },
  twelfth: { label: '12th %', get: (a) => a.membership.studentProfile?.twelfthPercent },
  diploma: { label: 'Diploma %', get: (a) => a.membership.studentProfile?.diplomaPercent },
  backlogs: { label: 'Active backlogs', get: (a) => activeBacklogs(a.membership.studentProfile) },
  gap: { label: 'Gap years', get: (a) => a.membership.studentProfile?.gapYears },
  marksSource: { label: 'Marks from', get: (a) => (a.membership.studentProfile?.marksLockedAt ? 'College record' : 'Typed by student') },
  skills: { label: 'Skills', get: (a) => a.membership.studentProfile?.skills.map((s) => s.name).join(', ') },
  linkedin: { label: 'LinkedIn', get: (a) => a.membership.studentProfile?.linkedinUrl },
  github: { label: 'GitHub', get: (a) => a.membership.studentProfile?.githubUrl },
  status: { label: 'Status', get: (a) => human(a.status) },
  round: { label: 'Current round', get: (a) => (ACTIVE_APPLICATION.includes(a.status) ? a.currentStage?.name : null) },
  appliedOn: { label: 'Applied on', get: (a) => a.createdAt.toISOString().slice(0, 10) },
};

export const applicantExportQuery = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  columns: z.string().max(400).optional().transform((v) => (v ? v.split(',') : ['name', 'studentId', 'department', 'cgpa', 'status', 'round'])).refine((v) => v.every((c) => c in COLUMNS), 'Unknown column'),
  scores: z.enum(['true', 'false']).default('false'),
  status: z.enum(['ACTIVE', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'ALL']).default('ACTIVE'),
  stageId: z.string().max(40).optional(),
});

function pick(ctx: OrgContext, driveId: string, q: { status: string; stageId?: string }): Prisma.DriveApplicationWhereInput {
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  return { AND: [{ driveId, membership: scope }, q.status === 'ALL' ? {} : { status: q.status === 'ACTIVE' ? { in: ACTIVE_APPLICATION } : q.status }, q.stageId ? { currentStageId: q.stageId } : {}] };
}

const fileName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'export';
function attach(res: Response, type: string, name: string) {
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function exportApplicants(ctx: OrgContext, driveId: string, q: z.infer<typeof applicantExportQuery>, req: Request, res: Response) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  const [company, stages, rows] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: d.companyId }, select: { name: true } }),
    prisma.recruitmentStage.findMany({ where: { driveId }, orderBy: { position: 'asc' }, select: { id: true, name: true } }),
    prisma.driveApplication.findMany({ where: pick(ctx, driveId, q), select: appSelect, orderBy: { membership: { user: { fullName: 'asc' } } }, take: 20_000 }),
  ]);
  const cols = q.columns.map((c) => COLUMNS[c]!);
  const scores = q.scores === 'true' ? stages : [];
  const sheet: Sheet = {
    name: 'Applicants',
    columns: [...cols.map((c) => c.label), ...scores.flatMap((s) => [`${s.name}: result`, `${s.name}: score`])],
    rows: rows.map((a) => [...cols.map((c) => c.get(a)), ...scores.flatMap((s) => { const r = a.results.find((x) => x.stageId === s.id); return [r ? human(r.outcome) : null, r?.score]; })]),
  };
  await audit({ action: 'drive.applicants_exported', entityType: 'PlacementDrive', entityId: driveId, organizationId: ctx.organizationId, metadata: { rows: rows.length, columns: q.columns, format: q.format }, req });
  const name = fileName(`${company.name} ${d.title} applicants`);
  if (q.format === 'csv') {
    attach(res, 'text/csv; charset=utf-8', `${name}.csv`);
    return res.send(`\ufeff${[sheet.columns, ...sheet.rows].map((r) => r.map((c) => csvCell(c ?? null)).join(',')).join('\r\n')}\r\n`);
  }
  attach(res, XLSX, `${name}.xlsx`);
  return res.send(writeXlsx([sheet]));
}

export const resumeZipQuery = z.object({ status: z.enum(['ACTIVE', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'ALL']).default('ACTIVE'), stageId: z.string().max(40).optional() });
const MAX_RESUMES = 1000;

/** One ZIP of the résumés students applied with, sent file by file so a big drive never sits in memory. */
export async function exportResumes(ctx: OrgContext, driveId: string, q: z.infer<typeof resumeZipQuery>, req: Request, res: Response) {
  assertStaff(ctx);
  const d = await loadDrive(ctx, driveId);
  const apps = await prisma.driveApplication.findMany({ where: { AND: [pick(ctx, driveId, q), { resumeId: { not: null } }] }, select: { resumeId: true, membership: { select: { studentId: true, user: { select: { fullName: true } } } } }, orderBy: { membership: { user: { fullName: 'asc' } } }, take: MAX_RESUMES + 1 });
  if (!apps.length) throw notFound('Résumés for these applicants');
  if (apps.length > MAX_RESUMES) throw badRequest(`That is more than ${MAX_RESUMES} résumés. Choose one round at a time.`);
  const files = new Map((await prisma.resume.findMany({ where: { id: { in: apps.map((a) => a.resumeId!) } }, select: { id: true, file: { select: { storageKey: true } } } })).map((r) => [r.id, r.file.storageKey]));
  const company = await prisma.company.findUniqueOrThrow({ where: { id: d.companyId }, select: { name: true } });
  await audit({ action: 'drive.resumes_exported', entityType: 'PlacementDrive', entityId: driveId, organizationId: ctx.organizationId, metadata: { files: apps.length }, req });
  attach(res, 'application/zip', `${fileName(`${company.name} ${d.title} resumes`)}.zip`);

  const zip = zipParts();
  const used = new Set<string>();
  const missing: string[] = [];
  const send = (b: Buffer) => (res.write(b) ? Promise.resolve() : new Promise<void>((ok) => { const done = () => { res.off('drain', done); res.off('close', done); ok(); }; res.once('drain', done); res.once('close', done); }));
  for (const a of apps) {
    if (res.destroyed) return;
    const who = fileName([a.membership.studentId, a.membership.user.fullName].filter(Boolean).join(' '));
    const key = files.get(a.resumeId!);
    try {
      if (!key) throw new Error('deleted');
      const chunks: Buffer[] = [];
      for await (const c of await storage.open(key)) chunks.push(c as Buffer);
      let name = `${who}.pdf`;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${who} (${n}).pdf`;
      used.add(name.toLowerCase());
      await send(zip.add(name, Buffer.concat(chunks)));
    } catch { missing.push(who); }
  }
  if (missing.length) await send(zip.add('MISSING.txt', Buffer.from(`These résumés could not be read:\r\n${missing.join('\r\n')}\r\n`)));
  res.end(zip.end());
}

// ───────────────────────── Yearly report ─────────────────────────

export const reportQuery = z.object({ seasonId: z.string().max(40).optional() });

/** Workbook with the tables colleges normally rebuild by hand for accreditation and rankings. */
export async function seasonReport(ctx: OrgContext, seasonId: string | undefined, req: Request, res: Response) {
  assertStaff(ctx);
  const scope = membershipScopeWhere(ctx, 'placement.application.read');
  if (!scope) throw forbidden();
  const season = seasonId ? await loadSeason(ctx, seasonId) : await currentSeason(ctx.organizationId);
  if (!season) throw badRequest('Create a placement season first, so the report knows which graduating years to cover');
  const where: Prisma.OrganizationMembershipWhereInput = { AND: [scope, cohortWhere({ years: season.graduationYears })] };
  const person = { studentId: true, user: { select: { fullName: true } }, department: { select: { name: true, code: true } }, batch: { select: { programme: true, graduationYear: true } } } as const;
  const [org, f, offers, studies, perYear] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { name: true } }),
    placementFigures(ctx.organizationId, where),
    prisma.offer.findMany({ where: { organizationId: ctx.organizationId, membership: where, status: { in: PLACED_STATUSES } }, orderBy: [{ membership: { user: { fullName: 'asc' } } }, { ctcLpa: 'desc' }], select: { title: true, kind: true, ctcLpa: true, stipendMonthly: true, status: true, isOffCampus: true, joiningDate: true, offerLetterFileId: true, company: { select: { name: true, industry: true } }, membershipId: true, membership: { select: person } } }),
    prisma.studentProfile.findMany({ where: { careerPath: { not: 'SEEKING' }, membership: where }, select: { careerPath: true, careerPathDetail: true, membership: { select: person } } }),
    Promise.all(season.graduationYears.map(async (y) => ({ y, f: await placementFigures(ctx.organizationId, { AND: [scope, cohortWhere({ years: [y] })] }) }))),
  ]);
  const jobs = offers.filter((o) => o.kind === 'JOB');
  const best = new Map<string, (typeof jobs)[number]>();
  for (const o of jobs) if (!best.has(o.membershipId) || (o.ctcLpa ?? 0) > (best.get(o.membershipId)!.ctcLpa ?? 0)) best.set(o.membershipId, o);
  const who = (m: { studentId: string | null; user: { fullName: string }; department: { name: string } | null; batch: { programme: string; graduationYear: number } | null }): Cell[] => [m.batch?.graduationYear, m.user.fullName, m.studentId, [m.batch?.programme, m.department?.name].filter(Boolean).join(', ')];
  const pay = (list: { ctcLpa: number | null }[]) => median(list.map((o) => o.ctcLpa).filter((v): v is number => v != null).sort((a, b) => a - b));
  const sheets: Sheet[] = [
    { name: 'Summary', columns: ['Measure', 'Value'], rows: [
      ['College', org.name], ['Season', season.name], ['Graduating years', season.graduationYears.join(', ')], ['Prepared on', new Date().toISOString().slice(0, 10)],
      ['Students', f.students], ['Looking for a job', f.looking], ['Students with a job offer', f.offeredStudents], ['Students placed (accepted or joined)', f.uniquePlaced], ['Students joined', f.joined], ['Placement rate, % of those looking', f.placementRate],
      ['Job offers made', f.totalOffers], ['Median pay of placed students (LPA)', f.medianCtcLpa], ['Average pay (LPA)', f.averageCtcLpa], ['Highest pay (LPA)', f.highestCtcLpa], ['Students with an internship', f.internshipStudents],
      ...Object.entries(f.otherPlans).map(([k, n]): Cell[] => [CAREER_PATHS[k] ?? k, n]),
      ['Note', 'Placed counts accepted and joined job offers, once per student. Check the current accreditation or ranking template before copying figures.'],
    ] },
    { name: 'Placed students', columns: ['Year', 'Student', 'Roll number', 'Programme', 'Employer', 'Role', 'Pay (LPA)', 'On or off campus', 'Joined', 'Offer letter on file'], rows: [...best.values()].map((o) => [...who(o.membership), o.company.name, o.title, o.ctcLpa, o.isOffCampus ? 'Off campus' : 'On campus', o.status === 'JOINED' ? 'Yes' : 'No', o.offerLetterFileId ? 'Yes' : 'No']) },
    { name: 'Higher studies and others', columns: ['Year', 'Student', 'Roll number', 'Programme', 'Plan', 'Institution or details'], rows: studies.map((s) => [...who(s.membership), CAREER_PATHS[s.careerPath] ?? s.careerPath, s.careerPathDetail]) },
    { name: 'Internships', columns: ['Year', 'Student', 'Roll number', 'Programme', 'Organisation', 'Role', 'Stipend per month'], rows: offers.filter((o) => o.kind !== 'JOB').map((o) => [...who(o.membership), o.company.name, o.title, o.stipendMonthly]) },
    { name: 'By year', columns: ['Graduating year', 'Students', 'Placed', 'Median pay (LPA)', 'Higher studies', 'Not looking for other reasons'], rows: perYear.map(({ y, f: x }) => [y, x.students, x.uniquePlaced, x.medianCtcLpa, x.otherPlans.HIGHER_STUDIES ?? 0, x.students - x.looking - (x.otherPlans.HIGHER_STUDIES ?? 0)]) },
    { name: 'By department', columns: ['Department', 'Students', 'Looking', 'With an offer', 'Placed', 'Rate (%)', 'Job offers', 'Internships'], rows: f.byDepartment.map((d) => [d.name, d.students, d.looking, d.offered, d.placed, d.rate, d.offers, d.internships]) },
    { name: 'By company', columns: ['Company', 'Job offers', 'Students placed', 'Median pay (LPA)'], rows: f.topRecruiters.map((c) => [c.name, c.offers, c.students, pay(jobs.filter((o) => o.company.name === c.name))]) },
  ];
  await audit({ action: 'placement.report_exported', entityType: 'PlacementSeason', entityId: season.id, organizationId: ctx.organizationId, metadata: { placed: best.size }, req });
  attach(res, XLSX, `${fileName(`${season.name} placement report`)}.xlsx`);
  res.send(writeXlsx(sheets));
}

// ───────────────────────── Calendar file ─────────────────────────

/** The student's upcoming interviews, tests and deadlines as an .ics file any calendar app opens. */
export async function myCalendar(ctx: OrgContext) {
  const now = new Date(Date.now() - 86_400_000);
  const apps = await prisma.driveApplication.findMany({
    where: { membershipId: ctx.membershipId, status: { in: [...ACTIVE_APPLICATION, 'SELECTED'] }, drive: { status: { in: ['PUBLISHED', 'CLOSED'] }, deletedAt: null } },
    select: { currentStageId: true, drive: { select: { id: true, title: true, driveDate: true, venue: true, company: { select: { name: true } }, stages: { select: { id: true, name: true, scheduledAt: true, venue: true } } } }, interviews: { where: { status: 'SCHEDULED', scheduledAt: { gte: now } }, select: { id: true, stageId: true, scheduledAt: true, durationMinutes: true, location: true, meetingUrl: true, stage: { select: { name: true } } } } },
  });
  const events: { uid: string; at: Date; minutes: number; title: string; place?: string | null }[] = [];
  for (const a of apps) {
    for (const i of a.interviews) events.push({ uid: i.id, at: i.scheduledAt, minutes: i.durationMinutes, title: `${i.stage.name}: ${a.drive.company.name}`, place: i.meetingUrl ?? i.location });
    const s = a.drive.stages.find((x) => x.id === a.currentStageId);
    if (s?.scheduledAt && s.scheduledAt >= now && !a.interviews.some((i) => i.stageId === s.id)) events.push({ uid: s.id, at: s.scheduledAt, minutes: 60, title: `${s.name}: ${a.drive.company.name}`, place: s.venue });
    if (a.drive.driveDate && a.drive.driveDate >= now) events.push({ uid: `drive-${a.drive.id}`, at: a.drive.driveDate, minutes: 60, title: `${a.drive.company.name} drive: ${a.drive.title}`, place: a.drive.venue });
  }
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  // Lines longer than 75 bytes have to be folded.
  const fold = (l: string) => { const out: string[] = []; let cur = ''; for (const ch of l) { if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = ' '; } cur += ch; } out.push(cur); return out.join('\r\n'); };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//E-TPO//Placements//EN', 'CALSCALE:GREGORIAN', ...events.sort((a, b) => a.at.getTime() - b.at.getTime()).flatMap((e) => ['BEGIN:VEVENT', `UID:${e.uid}@etpo`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(e.at)}`, `DTEND:${stamp(new Date(e.at.getTime() + e.minutes * 60_000))}`, `SUMMARY:${esc(e.title)}`, ...(e.place ? [`LOCATION:${esc(e.place)}`] : []), 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'];
  return { count: events.length, ics: `${lines.map(fold).join('\r\n')}\r\n` };
}
