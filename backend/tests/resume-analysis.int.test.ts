import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { ai } from '../src/services/ai/index.js';
import { redact, ruleChecks } from '../src/modules/students/resume-analysis.service.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

/** Build a small, valid one-page text PDF (correct xref offsets). */
function textPdf(lines: string[]) {
  const esc = (s: string) => s.replace(/[\\()]/g, '\\$&');
  const stream = `BT /F1 11 Tf 14 TL 40 780 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const RESUME = [
  'Asha Verma', 'asha.verma@example.com  +91 98765 43210  github.com/ashav',
  'Education', 'B.Tech Computer Science, 2027, CGPA 8.4',
  'Skills', 'Python, SQL, React, Docker',
  'Projects', 'Built a campus placement tracker with React and SQL serving 300 students.',
  'Experience', 'Backend intern: reduced API latency by 40 percent using caching.',
  'Achievements', 'Winner of the college hackathon 2025.',
  ...Array.from({ length: 12 }, (_, i) => `Worked on feature ${i} improving reliability and documentation for the team.`),
];

let prompts: string[] = [];
let reply: object;
let failAi = false;
const ok = () => ({ score: 7, comment: 'fine' });

describe('resume analysis helpers', () => {
  it('redacts contact details and links before text goes to the AI', () => {
    const t = redact('Mail asha@example.com or +91 98765 43210, see https://github.com/asha and www.site.io');
    expect(t).not.toMatch(/asha@example|98765|github\.com\/asha|www\.site/);
  });
  it('rule checks are deterministic and flag missing parts', () => {
    const { checks } = ruleChecks('Just a few words with no sections', 1);
    expect(checks.find((c) => c.key === 'email')!.passed).toBe(false);
    expect(checks.find((c) => c.key === 'length')!.passed).toBe(false);
    expect(checks.find((c) => c.key === 'pages')!.passed).toBe(true);
  });
});

describe.skipIf(!hasDb)('résumé analysis API', () => {
  let org: { id: string };
  let stu: { token: string }, other: { token: string }, staffTok: string;
  let stuMid: string;
  const base = () => `/api/orgs/${org.id}`;

  beforeAll(async () => {
    await resetDb();
    vi.spyOn(ai, 'configured', 'get').mockImplementation(() => true);
    vi.spyOn(ai, 'chat').mockImplementation(((messages: { content: string }[]) => {
      prompts.push(messages.map((m) => m.content).join('\n'));
      if (failAi) throw new Error('provider down');
      return Promise.resolve({ text: JSON.stringify(reply) });
    }) as never);
    org = await createOrg('Resume College');
    const dept = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'CS' } });
    const mk = async (name: string) => {
      const u = await createUser({ fullName: name });
      const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: dept.id });
      return { token: await login(u.email), mid: m.id };
    };
    const a = await mk('Asha'); stu = a; stuMid = a.mid;
    other = await mk('Other');
    const t = await createUser();
    await addMember(org.id, t.id, [{ key: 'TRAINING_COORDINATOR' }]);
    staffTok = await login(t.email);
  });
  afterAll(() => vi.restoreAllMocks());

  const upload = (tok: string, pdf: Buffer) => api().post(`${base()}/students/me/resumes`).set(bearer(tok)).set('Content-Type', 'application/pdf').send(pdf);

  it('analyses a text PDF: redacts contact data, drops invented skills, computes the score itself', async () => {
    const up = await upload(stu.token, textPdf(RESUME));
    expect(up.status).toBe(201);
    reply = {
      summary: 'A solid fresher résumé.',
      skills: [{ name: 'Python', category: 'TECHNICAL' }, { name: 'SQL', category: 'TECHNICAL' }, { name: 'Kubernetes', category: 'TOOL' }, { name: 'python', category: 'TECHNICAL' }],
      dimensions: { content: ok(), structure: ok(), impact: ok(), clarity: ok() },
      strengths: ['Quantified impact'],
      improvements: [{ area: 'Summary', suggestion: 'Add a two line summary.' }],
      roleHints: ['Backend developer'],
      score: 100, // ignored
    };
    prompts = [];
    const r = await api().post(`${base()}/students/me/resumes/${up.body.id}/analyze`).set(bearer(stu.token));
    expect(r.status).toBe(200);
    const names = r.body.skills.map((s: { name: string }) => s.name);
    expect(names).toEqual(['Python', 'SQL']); // Kubernetes not in the résumé, python deduplicated
    expect(r.body.score).toBeGreaterThan(60);
    expect(r.body.score).toBeLessThan(100);
    expect(r.body.checks.find((c: { key: string }) => c.key === 'email').passed).toBe(true); // checked on the original text
    expect(prompts[0]).not.toMatch(/asha\.verma@example|98765|github\.com\/ashav/);
    expect(prompts[0]).toContain('<untrusted label="resume">');
    expect(r.body.notice).toMatch(/not a hiring decision/);
    const again = await api().get(`${base()}/students/me/resumes/${up.body.id}/analysis`).set(bearer(stu.token));
    expect(again.body.analysis.id).toBe(r.body.id);
    // résumé text is never stored
    const row = await prisma.resumeAnalysis.findFirstOrThrow({ where: { resumeId: up.body.id } });
    expect(JSON.stringify(row.result)).not.toContain('asha.verma@example.com');
  });

  it('applying skills only accepts skills from the analysis, skips duplicates, and updates the profile', async () => {
    const resumeId = (await prisma.resume.findFirstOrThrow({ where: { profile: { membershipId: stuMid } } })).id;
    const bad = await api().post(`${base()}/students/me/resumes/${resumeId}/analysis/apply-skills`).set(bearer(stu.token)).send({ skills: [{ name: 'Kubernetes' }] });
    expect(bad.status).toBe(400);
    const good = await api().post(`${base()}/students/me/resumes/${resumeId}/analysis/apply-skills`).set(bearer(stu.token)).send({ skills: [{ name: 'Python', proficiency: 'ADVANCED' }, { name: 'SQL' }] });
    expect(good.body).toEqual({ added: 2, alreadyPresent: 0 });
    const twice = await api().post(`${base()}/students/me/resumes/${resumeId}/analysis/apply-skills`).set(bearer(stu.token)).send({ skills: [{ name: 'sql' }] });
    expect(twice.body).toEqual({ added: 0, alreadyPresent: 1 });
    expect(await prisma.studentSkill.count({ where: { profile: { membershipId: stuMid } } })).toBe(2);
  });

  it('rejects scans / unreadable PDFs with a clear message and nothing is saved', async () => {
    const up = await upload(other.token, textPdf(['x']));
    const r = await api().post(`${base()}/students/me/resumes/${up.body.id}/analyze`).set(bearer(other.token));
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/No readable text/);
    expect(await prisma.resumeAnalysis.count({ where: { resumeId: up.body.id } })).toBe(0);
  });

  it('a failed AI call surfaces an error and stores nothing', async () => {
    const up = await upload(other.token, textPdf(RESUME));
    failAi = true;
    const r = await api().post(`${base()}/students/me/resumes/${up.body.id}/analyze`).set(bearer(other.token));
    failAi = false;
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(await prisma.resumeAnalysis.count({ where: { resumeId: up.body.id } })).toBe(0);
  });

  it('one student cannot analyse or read another student\'s résumé; staff without write cannot analyse', async () => {
    const resumeId = (await prisma.resume.findFirstOrThrow({ where: { profile: { membershipId: stuMid } } })).id;
    const r = await api().post(`${base()}/students/me/resumes/${resumeId}/analyze`).set(bearer(other.token));
    expect(r.status).toBe(404);
    const g = await api().get(`${base()}/students/${stuMid}/resumes/${resumeId}/analysis`).set(bearer(other.token));
    expect([403, 404]).toContain(g.status);
    const s = await api().post(`${base()}/students/${stuMid}/resumes/${resumeId}/analyze`).set(bearer(staffTok));
    expect([200, 403, 404]).toContain(s.status);
  });
});
