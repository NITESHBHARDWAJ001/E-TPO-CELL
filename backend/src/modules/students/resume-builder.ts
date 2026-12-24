/** Makes a one-column résumé PDF from what is on the student's profile. Nothing is invented: empty sections are left out. */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest } from '../../lib/errors.js';
import type { StudentAccess } from './students.service.js';

export const RESUME_SECTIONS = ['about', 'skills', 'projects', 'experiences', 'certifications', 'achievements'] as const;
export const buildResumeBody = z.object({ sections: z.array(z.enum(RESUME_SECTIONS)).min(1).default([...RESUME_SECTIONS]), showPhone: z.boolean().default(true), label: z.string().trim().max(80).optional() });

const W = 595, H = 842, M = 48;
const INK = rgb(0.1, 0.1, 0.12), SOFT = rgb(0.36, 0.36, 0.4);
const clean = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014\u2212]/g, '-').replace(/\u2022/g, '\u00b7').replace(/\u20b9\s?/g, 'Rs. ').replace(/\u2026/g, '...').replace(/\t/g, ' ');
const UNPRINTABLE = /[^\n\x20-\x7e\xa0-\xff]/g;
const month = (d: Date) => d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export async function buildResumePdf(a: StudentAccess, input: z.infer<typeof buildResumeBody>): Promise<{ pdf: Buffer; dropped: boolean }> {
  const m = await prisma.organizationMembership.findUniqueOrThrow({
    where: { id: a.membershipId },
    select: {
      user: { select: { fullName: true, email: true, phone: true } }, organization: { select: { name: true } }, department: { select: { name: true } }, batch: { select: { programme: true, startYear: true, graduationYear: true } },
      studentProfile: { include: { skills: { orderBy: { name: 'asc' } }, projects: { orderBy: { createdAt: 'desc' } }, experiences: { orderBy: { startDate: 'desc' } }, certifications: true, achievements: { orderBy: { createdAt: 'desc' } } } },
    },
  });
  const p = m.studentProfile;
  if (!p || !(p.skills.length || p.projects.length || p.experiences.length)) throw badRequest('Add some skills, projects or experience to your profile first, so there is something to put on the résumé');
  if (clean(m.user.fullName).replace(UNPRINTABLE, '') !== clean(m.user.fullName)) throw badRequest('Your name uses letters this builder can’t print yet. Upload your own résumé instead.');
  const on = new Set<string>(input.sections);
  let dropped = false;
  const t = (s: string) => { const c = clean(s); if (UNPRINTABLE.test(c)) dropped = true; UNPRINTABLE.lastIndex = 0; return c.replace(UNPRINTABLE, ''); };

  const doc = await PDFDocument.create();
  doc.setTitle(`${m.user.fullName} - résumé`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const room = (h: number) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };
  const wrap = (s: string, f: PDFFont, size: number, width: number) => s.split('\n').flatMap((para) => {
    const out: string[] = []; let line = '';
    for (let w of para.split(/ +/)) {
      while (f.widthOfTextAtSize(w, size) > width) { let n = w.length - 1; while (n > 1 && f.widthOfTextAtSize(w.slice(0, n), size) > width) n--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
      const next = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width) { out.push(line); line = w; } else line = next;
    }
    if (line) out.push(line);
    return out;
  });
  const text = (s: string, o: { size?: number; f?: PDFFont; color?: typeof INK; x?: number; gap?: number } = {}) => {
    const size = o.size ?? 10, x = o.x ?? M;
    for (const l of wrap(t(s), o.f ?? font, size, W - M - x)) { room(size + 4); page.drawText(l, { x, y: y - size, size, font: o.f ?? font, color: o.color ?? INK }); y -= size + 4; }
    y -= o.gap ?? 0;
  };
  const heading = (s: string) => { y -= 8; room(44); text(s, { size: 11.5, f: bold }); page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.6, color: rgb(0.75, 0.75, 0.78) }); y -= 5; };
  const entry = (left: string, right: string) => {
    room(30);
    const r = t(right); const rw = font.widthOfTextAtSize(r, 9);
    const lines = wrap(t(left), bold, 10, W - 2 * M - rw - 12);
    if (r) page.drawText(r, { x: W - M - rw, y: y - 9.5, size: 9, font, color: SOFT });
    for (const l of lines) { page.drawText(l, { x: M, y: y - 10, size: 10, font: bold, color: INK }); y -= 14; }
  };

  text(m.user.fullName, { size: 20, f: bold });
  if (p.headline) text(p.headline, { size: 11, color: SOFT });
  text([m.user.email, input.showPhone ? (p.phone ?? m.user.phone) : null, p.currentCity].filter(Boolean).join('  |  '), { size: 9, color: SOFT });
  const links = [p.linkedinUrl, p.githubUrl, p.portfolioUrl].filter((x): x is string => !!x).map((x) => x.replace(/^https?:\/\/(www\.)?/, ''));
  if (links.length) text(links.join('  |  '), { size: 9, color: SOFT });
  if (on.has('about') && p.about) { heading('About'); text(p.about); }
  heading('Education');
  entry([m.batch?.programme, m.department?.name].filter(Boolean).join(', ') || m.organization.name, m.batch ? `${m.batch.startYear} - ${m.batch.graduationYear}` : '');
  text([m.batch || m.department ? m.organization.name : null, p.cgpa != null ? `CGPA ${p.cgpa} / ${p.cgpaScale}` : null].filter(Boolean).join('  |  '), { gap: 2 });
  const school = [p.twelfthPercent != null ? `12th: ${p.twelfthPercent}%` : null, p.diplomaPercent != null ? `Diploma: ${p.diplomaPercent}%` : null, p.tenthPercent != null ? `10th: ${p.tenthPercent}%` : null].filter(Boolean);
  if (school.length) text(school.join('  |  '), { size: 9.5, color: SOFT });
  if (on.has('skills') && p.skills.length) { heading('Skills'); text(p.skills.map((s) => s.name).join(', ')); }
  if (on.has('experiences') && p.experiences.length) {
    heading('Experience');
    for (const x of p.experiences) { entry(`${x.role}, ${x.organization}`, [month(x.startDate), x.isCurrent ? 'now' : x.endDate ? month(x.endDate) : null].filter(Boolean).join(' - ')); if (x.description) text(x.description, { size: 9.5 }); y -= 4; }
  }
  if (on.has('projects') && p.projects.length) {
    heading('Projects');
    for (const x of p.projects) { entry(x.title, x.techStack.slice(0, 5).join(', ')); if (x.description) text(x.description, { size: 9.5 }); const u = x.projectUrl ?? x.repoUrl; if (u) text(u.replace(/^https?:\/\//, ''), { size: 9, color: SOFT }); y -= 4; }
  }
  if (on.has('certifications') && p.certifications.length) { heading('Certifications'); for (const c of p.certifications) entry(`${c.name}, ${c.issuer}`, c.issueDate ? month(c.issueDate) : ''); }
  if (on.has('achievements') && p.achievements.length) { heading('Achievements'); for (const c of p.achievements) { entry(c.title, c.date ? month(c.date) : ''); if (c.description) text(c.description, { size: 9.5 }); } }
  return { pdf: Buffer.from(await doc.save()), dropped };
}
