/**
 * Résumé analysis: deterministic checks (always) + AI review (when configured).
 * Privacy: the extracted text is never stored; contact details and links are redacted before anything is sent
 * to the AI provider; skills the model "finds" must literally appear in the résumé text or they are dropped.
 * Skills are only added to the profile when the student (or authorised staff) picks them.
 */
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { aiJson, type ChatMessage } from '../../services/ai/index.js';
import { runAi, SAFETY_PREAMBLE, untrusted } from '../../services/ai/guard.js';
import { pdfToText } from '../../services/pdf.js';
import { storage } from '../../services/storage/index.js';
import { audit } from '../../services/audit.js';
import type { Request } from 'express';
import type { OrgContext } from '../../rbac/context.js';
import { refreshCompleteness, type StudentAccess } from './students.service.js';

const text = (n: number) => z.string().trim().min(1).max(n);
export const SKILL_CATEGORIES = ['TECHNICAL', 'TOOL', 'SOFT', 'LANGUAGE', 'DOMAIN'] as const;
export const PROFICIENCIES = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'] as const;

const dim = z.object({ score: z.number().min(0).max(10), comment: text(500) });
export const analysisSchema = z.object({
  summary: text(800),
  skills: z.array(z.object({ name: text(60), category: z.enum(SKILL_CATEGORIES).catch('TECHNICAL') as z.ZodType<(typeof SKILL_CATEGORIES)[number]> })).max(60).default([]),
  dimensions: z.object({ content: dim, structure: dim, impact: dim, clarity: dim }),
  strengths: z.array(text(300)).min(1).max(5),
  improvements: z.array(z.object({ area: text(80), suggestion: text(400) })).min(1).max(7),
  roleHints: z.array(text(80)).max(5).default([]),
});

export const applySkillsBody = z.object({
  skills: z.array(z.object({ name: text(60), category: z.enum(SKILL_CATEGORIES).default('TECHNICAL'), proficiency: z.enum(PROFICIENCIES).default('INTERMEDIATE') })).min(1).max(40),
});

/** Remove contact details and links before text leaves the server. */
export function redact(t: string) {
  return t
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(https?:\/\/|www\.)\S+/gi, '[link]')
    .replace(/\b(linkedin|github)\.com\/\S*/gi, '[link]')
    .replace(/(\+?\d[\d\s().-]{8,}\d)/g, '[phone]');
}

const SECTION_PATTERNS: Record<string, RegExp> = {
  education: /\beducation\b|\bacademic/i,
  experience: /\bexperience\b|\binternship|\bwork history|\bemployment/i,
  projects: /\bprojects?\b/i,
  skills: /\bskills\b|\btechnical skills|\btechnologies\b/i,
  achievements: /\bachievements?\b|\bcertifications?\b|\bawards?\b|\bhonou?rs\b/i,
};

/** Rule-based checks: transparent, repeatable, no AI involved. */
export function ruleChecks(raw: string, pages: number) {
  const words = raw.split(/\s+/).filter(Boolean).length;
  const checks: { key: string; label: string; passed: boolean; detail: string }[] = [];
  const add = (key: string, label: string, passed: boolean, detail: string) => checks.push({ key, label, passed, detail });
  add('email', 'Email address', /[\w.+-]+@[\w-]+(\.[\w-]+)+/.test(raw), 'Recruiters need a way to reach you.');
  add('phone', 'Phone number', /(\+?\d[\d\s().-]{8,}\d)/.test(raw), 'Add a mobile number.');
  add('links', 'LinkedIn or GitHub link', /(linkedin\.com|github\.com)/i.test(raw), 'Link your profiles so recruiters can see your work.');
  for (const [k, re] of Object.entries(SECTION_PATTERNS)) add(`section_${k}`, `${k[0]!.toUpperCase()}${k.slice(1)} section`, re.test(raw), `A clear "${k}" heading makes the résumé easier to scan.`);
  add('length', 'Reasonable length (150–900 words)', words >= 150 && words <= 900, `Your résumé has about ${words} words.`);
  add('pages', 'One or two pages', pages <= 2, `Your résumé has ${pages} page${pages === 1 ? '' : 's'}.`);
  return { checks, words };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').trim();

async function loadOwnedResume(a: StudentAccess, resumeId: string) {
  const r = await prisma.resume.findFirst({ where: { id: resumeId, profile: { membershipId: a.membershipId } }, include: { file: true } });
  if (!r) throw notFound('Résumé');
  return r;
}

async function readFileBuffer(storageKey: string) {
  const chunks: Buffer[] = [];
  for await (const c of await storage.open(storageKey)) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export async function analyzeResume(ctx: OrgContext, a: StudentAccess, resumeId: string, req: Request) {
  const r = await loadOwnedResume(a, resumeId);
  const buf = await readFileBuffer(r.file.storageKey);
  const { text: raw, pages, truncated } = await pdfToText(buf);
  if (raw.replace(/\s/g, '').length < 80) throw badRequest('No readable text was found in this PDF. It may be a scan or an image. Export your résumé as a text PDF (for example from Word or Google Docs) and upload it again.');
  const { checks, words } = ruleChecks(raw, pages);
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You review a student's résumé and give constructive, specific feedback to help them improve it. ${SAFETY_PREAMBLE}\n` +
        'Return {"summary","skills":[{"name","category":"TECHNICAL|TOOL|SOFT|LANGUAGE|DOMAIN"}],"dimensions":{"content","structure","impact","clarity"} each {"score":0-10,"comment"},"strengths":[...],"improvements":[{"area","suggestion"}],"roleHints":[roles the résumé best supports]}. ' +
        '"skills" must only list skills explicitly written in the résumé, using the résumé\'s own wording; never infer or invent skills. "impact" is about quantified results and outcomes. ' +
        'Contact details were removed on purpose; do not mention their absence. This is practice feedback, not a hiring decision.',
    },
    { role: 'user', content: `Résumé text:\n${untrusted('resume', redact(raw), 18_000)}` },
  ];
  const ai = await runAi({ organizationId: ctx.organizationId, membershipId: ctx.membershipId }, 'resume.analyze', () => aiJson(analysisSchema, messages));
  const hay = ` ${norm(raw)} `;
  const seen = new Set<string>();
  const skills = (ai.skills ?? []).filter((s) => {
    const k = norm(s.name);
    if (!k || seen.has(k) || !hay.includes(` ${k} `)) return false; // must literally appear in the résumé
    seen.add(k);
    return true;
  });
  const dimMean = Object.values(ai.dimensions).reduce((t, d) => t + d.score, 0) / 4;
  const passRate = checks.filter((c) => c.passed).length / checks.length;
  const score = Math.round((0.7 * dimMean * 10 + 0.3 * passRate * 100) * 10) / 10; // computed here, not by the model
  const result = { checks, words, pages, skills, dimensions: ai.dimensions, strengths: ai.strengths, improvements: ai.improvements, summary: ai.summary, roleHints: ai.roleHints };
  const row = await prisma.resumeAnalysis.create({ data: { organizationId: ctx.organizationId, resumeId, requestedById: ctx.membershipId, score, result: result as unknown as Prisma.InputJsonValue, textChars: raw.length, truncated } });
  await audit({ action: 'resume.analyzed', entityType: 'Resume', entityId: resumeId, organizationId: ctx.organizationId, req });
  return view(row, r.version);
}

function view(row: { id: string; resumeId: string; score: number; result: unknown; truncated: boolean; createdAt: Date }, version: number) {
  return { id: row.id, resumeId: row.resumeId, resumeVersion: version, score: row.score, truncated: row.truncated, createdAt: row.createdAt, ...(row.result as object), notice: 'AI-assisted practice feedback to help you improve your résumé. It is not an evaluation by your college and not a hiring decision.' };
}

export async function latestAnalysis(a: StudentAccess, resumeId: string) {
  const r = await loadOwnedResume(a, resumeId);
  const row = await prisma.resumeAnalysis.findFirst({ where: { resumeId }, orderBy: { createdAt: 'desc' } });
  return row ? view(row, r.version) : null;
}

/** Add skills the person picked from the latest analysis. Anything not in that analysis is rejected. */
export async function applySkills(ctx: OrgContext, a: StudentAccess, resumeId: string, body: z.infer<typeof applySkillsBody>, req: Request) {
  await loadOwnedResume(a, resumeId);
  const row = await prisma.resumeAnalysis.findFirst({ where: { resumeId }, orderBy: { createdAt: 'desc' } });
  if (!row) throw conflict('Analyse this résumé first');
  const allowed = new Set(((row.result as { skills: { name: string }[] }).skills).map((s) => norm(s.name)));
  const bad = body.skills.filter((s) => !allowed.has(norm(s.name)));
  if (bad.length) throw badRequest(`These skills were not found in the analysis: ${bad.map((b) => b.name).join(', ')}`);
  return prisma.$transaction(async (tx) => {
    const profile = await tx.studentProfile.findUniqueOrThrow({ where: { membershipId: a.membershipId } });
    const existing = new Set((await tx.studentSkill.findMany({ where: { profileId: profile.id }, select: { name: true } })).map((s) => norm(s.name)));
    const fresh = body.skills.filter((s, i, arr) => !existing.has(norm(s.name)) && arr.findIndex((x) => norm(x.name) === norm(s.name)) === i);
    for (const s of fresh) await tx.studentSkill.create({ data: { profileId: profile.id, name: s.name, category: s.category, proficiency: s.proficiency } });
    if (fresh.length) {
      await tx.profileChangeLog.create({ data: { profileId: profile.id, actorUserId: ctx.userId, actorKind: a.self ? 'SELF' : 'STAFF', section: 'skills', action: 'CREATE', changes: { source: 'resume-analysis', added: fresh.map((s) => s.name) } } });
      await refreshCompleteness(tx, profile.id);
    }
    await audit({ action: 'resume.skills.applied', entityType: 'Resume', entityId: resumeId, organizationId: ctx.organizationId, metadata: { added: fresh.length }, req }, tx);
    return { added: fresh.length, alreadyPresent: body.skills.length - fresh.length };
  });
}
