/** CSV and PDF rendering of the analytics report. Aggregates only; no student-level rows are ever exported. */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { Report } from './analytics.service.js';

export interface Table { key: string; title: string; columns: string[]; rows: (string | number | null)[][] }

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function tables(rep: Report): Table[] {
  const r = rep as R;
  const t: Table[] = [
    { key: 'summary', title: 'Placement summary', columns: ['Measure', 'Value'], rows: [
      ['Students', r.placement.students], ['Looking for a job', r.placement.looking], ['Students with a job offer', r.placement.offeredStudents], ['Students placed (accepted or joined)', r.placement.uniquePlaced], ['Students joined', r.placement.joined], ['Total job offers', r.placement.totalOffers], ['Placement rate (% of those looking)', r.placement.placementRate],
      ['Students with multiple offers', r.placement.multipleOfferStudents], ['Off-campus offers', r.placement.offCampus], ['Students with an internship', r.placement.internshipStudents],
      ['Highest CTC (LPA)', r.placement.highestCtcLpa], ['Average CTC (LPA)', r.placement.averageCtcLpa], ['Median CTC (LPA)', r.placement.medianCtcLpa],
    ] },
    { key: 'departments', title: 'Placement by department', columns: ['Department', 'Students', 'Looking', 'Placed', 'Offers', 'Rate (%)'], rows: r.placement.byDepartment.map((d: R) => [d.name, d.students, d.looking, d.placed, d.offers, d.rate]) },
    { key: 'batches', title: 'Placement by batch', columns: ['Batch', 'Students', 'Looking', 'Placed', 'Offers', 'Rate (%)'], rows: r.placement.byBatch.map((d: R) => [d.name, d.students, d.looking, d.placed, d.offers, d.rate]) },
    { key: 'recruiters', title: 'Top recruiters', columns: ['Company', 'Offers', 'Students'], rows: r.placement.topRecruiters.map((d: R) => [d.name, d.offers, d.students]) },
    { key: 'ctc-bands', title: 'Placed students by CTC band', columns: ['Band', 'Students'], rows: r.placement.ctcBands.map((d: R) => [d.label, d.offers]) },
    { key: 'funnel', title: 'Application funnel', columns: ['Status', 'Applications'], rows: r.funnel.byStatus.map((d: R) => [d.status, d.count]) },
    { key: 'readiness', title: 'Profile readiness', columns: ['Measure', 'Students'], rows: [...r.readiness.completeness.map((d: R) => [`Completeness ${d.label}`, d.students]), ...r.readiness.verification.map((d: R) => [`Verification ${d.status}`, d.count])] },
    { key: 'skills', title: 'Top skills on profiles', columns: ['Skill', 'Students'], rows: r.readiness.topSkills.map((d: R) => [d.name, d.students]) },
    { key: 'engagement', title: 'Preparation engagement', columns: ['Measure', 'Value'], rows: [
      ['Tasks assigned', r.engagement.tasks.assigned], ['Tasks completed', r.engagement.tasks.completed], ['Task completion rate (%)', r.engagement.tasks.completionRate],
      ['Assessment attempts', r.engagement.assessments.attempts], ['Students who attempted', r.engagement.assessments.studentsAttempted], ['Average score (%)', r.engagement.assessments.averagePercent], ['Pass rate (%)', r.engagement.assessments.passRate],
      ['Programme enrolments', r.engagement.programmes.enrolments], ['Students enrolled', r.engagement.programmes.studentsEnrolled],
      ['Mock interviews completed', r.engagement.mockInterviews.completed], ['Mock interview average score', r.engagement.mockInterviews.averageScore],
    ] },
  ];
  if (r.employers) {
    t.push({ key: 'employers', title: 'Employer pipeline', columns: ['Stage', 'Companies'], rows: r.employers.companiesByStage.map((d: R) => [d.stage, d.companies]) });
    t.push({ key: 'drives', title: 'Drives by status', columns: ['Status', 'Drives'], rows: r.employers.drivesByStatus.map((d: R) => [d.status, d.drives]) });
  }
  return t;
}

/** Cells starting with = + - @ tab or CR are prefixed with an apostrophe so spreadsheets never run them as formulas. */
export function csvCell(v: string | number | null): string {
  if (v == null) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(t: Table) {
  return `﻿${[t.columns, ...t.rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// pdf-lib's standard fonts only cover WinAnsi, so anything else is replaced rather than crashing the render.
const ansi = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

export async function toPdf(rep: Report, orgName: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 40;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const ensure = (h: number) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };
  const text = (s: string, x: number, size: number, f: PDFFont = font, color = rgb(0.1, 0.1, 0.12)) => page.drawText(ansi(s), { x, y, size, font: f, color });
  const r = rep as R;
  text(`${orgName}: placement and readiness report`, M, 16, bold); y -= 20;
  const f = r.filters as R;
  text(`Generated ${new Date(r.generatedAt).toUTCString()}  |  Scope: ${r.level === 'ORGANIZATION' ? 'whole organisation' : 'your departments'}${f.batchId || f.departmentId ? '  |  filtered' : ''}`, M, 8.5, font, rgb(0.4, 0.4, 0.45)); y -= 10;
  text('Aggregates only. Placed = students who accepted or joined a job. Offers and internships are counted separately.', M, 8.5, font, rgb(0.4, 0.4, 0.45)); y -= 22;
  for (const t of tables(rep)) {
    const colW = (W - 2 * M) / t.columns.length;
    ensure(40 + Math.min(t.rows.length, 2) * 16);
    text(t.title, M, 11.5, bold); y -= 16;
    const row = (cells: (string | number | null)[], f2: PDFFont) => {
      ensure(16);
      cells.forEach((c, i) => text(c == null ? '-' : String(c).slice(0, Math.floor(colW / 5.2)), M + i * colW, 9, f2));
      y -= 14;
    };
    row(t.columns, bold);
    if (!t.rows.length) row(['No data'], font);
    t.rows.forEach((c) => row(c, font));
    y -= 12;
  }
  return Buffer.from(await doc.save());
}
