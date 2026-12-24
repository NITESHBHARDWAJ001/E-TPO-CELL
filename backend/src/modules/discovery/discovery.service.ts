/**
 * Company discovery from PERMITTED sources only: the organisation's own data. No scraping, no LinkedIn, no
 * web crawling. Every lead carries the evidence behind it so staff can judge it.
 *   - ALUMNI: opted-in alumni directory entries (and current employments) at companies not yet in the CRM
 *   - STUDENT_EXPERIENCE: internships/jobs students list on their own profiles (in the caller's scope)
 *   - RE-ENGAGE: companies already in the CRM that hired or ran drives before but have gone quiet
 * AI "ideas" are a separate, clearly labelled action: names to research, never saved or contacted automatically.
 */
import { cached } from '../../lib/ttl-cache.js';
import { z } from 'zod';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { aiJson, type ChatMessage } from '../../services/ai/index.js';
import { runAi, SAFETY_PREAMBLE, untrusted } from '../../services/ai/guard.js';
import { membershipScopeWhere, type OrgContext } from '../../rbac/context.js';
import { createCompany, normalizeCompanyName } from '../companies/companies.service.js';

/** A group smaller than this is never shown as a trend, so a single student cannot be singled out. */
export const MIN_GROUP = 3;
const DAY = 86_400_000;
export const QUIET_DAYS = 90;
export const STALE_DRIVE_DAYS = 365;

const text = (n: number) => z.string().trim().min(1).max(n);
export const ideasBody = z.object({ focus: z.string().trim().max(200).optional(), count: z.coerce.number().int().min(1).max(10).default(6) });
export const addBody = z.object({
  name: text(160),
  evidence: text(300),
  source: z.enum(['ALUMNI', 'STUDENT_EXPERIENCE', 'AI_IDEA']),
  confirmDuplicate: z.boolean().default(false),
});
const ideasSchema = z.object({ ideas: z.array(z.object({ name: text(120), why: text(400), industry: text(80).optional() })).max(15) });

const top = <T extends string>(counts: Map<T, number>, n: number) => [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);
const bump = <T extends string>(m: Map<T, number>, k: T) => m.set(k, (m.get(k) ?? 0) + 1);

/** Aggregated, scope-limited picture of what the cohort wants. Groups under MIN_GROUP are suppressed. */
export function cohortDemand(ctx: OrgContext) {
  return cached(`demand:${ctx.organizationId}:${ctx.userId}`, 60_000, () => buildCohortDemand(ctx));
}

async function buildCohortDemand(ctx: OrgContext) {
  const scope = membershipScopeWhere(ctx, 'student.profile.read');
  if (!scope) return { students: 0, roles: [], locations: [], skills: [] };
  const profiles = await prisma.studentProfile.findMany({
    where: { organizationId: ctx.organizationId, deletedAt: null, membership: { AND: [scope, { status: 'ACTIVE', userType: 'STUDENT_ALUMNI', roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } } }] } },
    select: { careerPreferences: true, skills: { select: { name: true } } },
  });
  const roles = new Map<string, number>(), locations = new Map<string, number>(), skills = new Map<string, number>();
  for (const p of profiles) {
    const pref = (p.careerPreferences ?? {}) as { roles?: string[]; locations?: string[] };
    for (const r of new Set((pref.roles ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean))) bump(roles, r);
    for (const l of new Set((pref.locations ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean))) bump(locations, l);
    for (const s of new Set(p.skills.map((x) => x.name.trim().toLowerCase()))) bump(skills, s);
  }
  const shape = (m: Map<string, number>, n: number) => top(m, n).filter(([, c]) => c >= MIN_GROUP).map(([name, students]) => ({ name, students }));
  return { students: profiles.length, roles: shape(roles, 6), locations: shape(locations, 6), skills: shape(skills, 8) };
}

interface Lead { key: string; name: string; score: number; signals: { kind: 'ALUMNI' | 'STUDENT_EXPERIENCE'; count: number; detail: string }[]; reasons: string[] }

export async function discover(ctx: OrgContext) {
  const crm = await prisma.company.findMany({
    where: { organizationId: ctx.organizationId, deletedAt: null },
    select: { id: true, name: true, normalizedName: true, createdAt: true, activities: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } }, drives: { where: { deletedAt: null }, select: { status: true, createdAt: true } }, _count: { select: { offers: true } } },
  });
  const known = new Set(crm.map((c) => c.normalizedName));
  const display = new Map<string, Map<string, number>>(); // normalised -> spelling -> count
  const lead = new Map<string, Lead>();
  const touch = (name: string, kind: 'ALUMNI' | 'STUDENT_EXPERIENCE', detail: string, weight: number, ids: Set<string>, who: string) => {
    const key = normalizeCompanyName(name);
    if (!key || known.has(key)) return;
    const d = display.get(key) ?? new Map<string, number>();
    bump(d, name.trim());
    display.set(key, d);
    const l = lead.get(key) ?? { key, name, score: 0, signals: [], reasons: [] };
    let s = l.signals.find((x) => x.kind === kind);
    if (!s) { s = { kind, count: 0, detail }; l.signals.push(s); }
    if (!ids.has(`${key}|${who}`)) { ids.add(`${key}|${who}`); s.count += 1; l.score += weight; }
    lead.set(key, l);
  };

  // Alumni: only people who chose to appear in the directory.
  const aScope = membershipScopeWhere(ctx, 'alumni.read');
  const seenA = new Set<string>();
  const referral = new Map<string, number>();
  const titles = new Map<string, Map<string, number>>();
  if (aScope) {
    const alumni = await prisma.alumniProfile.findMany({
      where: { organizationId: ctx.organizationId, directoryVisible: true, membership: aScope },
      select: { id: true, currentCompany: true, currentTitle: true, openToReferrals: true, employments: { where: { isCurrent: true }, select: { company: true, title: true } } },
    });
    for (const a of alumni) {
      const jobs = [...(a.currentCompany ? [{ company: a.currentCompany, title: a.currentTitle }] : []), ...a.employments.map((e) => ({ company: e.company, title: e.title }))];
      for (const j of jobs) {
        touch(j.company, 'ALUMNI', 'Alumni in the opt-in directory currently working here', 2, seenA, a.id);
        const key = normalizeCompanyName(j.company);
        if (a.openToReferrals && !seenA.has(`ref|${key}|${a.id}`)) { seenA.add(`ref|${key}|${a.id}`); bump(referral, key); const l = lead.get(key); if (l) l.score += 1; }
        if (j.title) { const t = titles.get(key) ?? new Map<string, number>(); bump(t, j.title.trim()); titles.set(key, t); }
      }
    }
  }

  // Student-listed experience, limited to students in the caller's scope.
  const sScope = membershipScopeWhere(ctx, 'student.profile.read');
  const seenS = new Set<string>();
  if (sScope) {
    const exps = await prisma.experience.findMany({
      where: { profile: { organizationId: ctx.organizationId, deletedAt: null, membership: sScope } },
      select: { organization: true, profileId: true },
      take: 5000,
    });
    for (const e of exps) touch(e.organization, 'STUDENT_EXPERIENCE', 'Students list an internship or job here', 1, seenS, e.profileId);
  }

  const leads = [...lead.values()].map((l) => {
    const d = display.get(l.key)!;
    const name = top(d, 1)[0]![0];
    const reasons: string[] = [];
    for (const s of l.signals) reasons.push(s.kind === 'ALUMNI' ? `${s.count} alumni ${s.count === 1 ? 'works' : 'work'} here (opt-in directory)` : `${s.count} student${s.count === 1 ? ' lists' : 's list'} experience here`);
    const refs = referral.get(l.key) ?? 0;
    if (refs) reasons.push(`${refs} of them ${refs === 1 ? 'is' : 'are'} open to giving referrals`);
    const t = titles.get(l.key);
    if (t) reasons.push(`Roles held: ${top(t, 3).map(([x]) => x).join(', ')}`);
    return { ...l, name, reasons };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 30);

  // Companies already in the CRM that hired or ran drives before, but have gone quiet.
  const now = Date.now();
  const reengage = crm.flatMap((c) => {
    const live = c.drives.some((d) => ['PUBLISHED', 'DRAFT', 'PROPOSED'].includes(d.status) || now - d.createdAt.getTime() < STALE_DRIVE_DAYS * DAY);
    const history = c.drives.length > 0 || c._count.offers > 0;
    const last = c.activities[0]?.createdAt ?? c.createdAt;
    const quietDays = Math.floor((now - last.getTime()) / DAY);
    if (!history || live || quietDays < QUIET_DAYS) return [];
    const reasons = [`Ran ${c.drives.length} drive${c.drives.length === 1 ? '' : 's'}${c._count.offers ? ` and made ${c._count.offers} offer${c._count.offers === 1 ? '' : 's'}` : ''} before`, `No drive in the last ${STALE_DRIVE_DAYS} days`, `No CRM activity for ${quietDays} days`];
    return [{ companyId: c.id, name: c.name, quietDays, reasons }];
  }).sort((a, b) => b.quietDays - a.quietDays).slice(0, 20);

  return {
    leads,
    reengage,
    demand: await cohortDemand(ctx),
    notice: 'Built only from your organisation’s own data (opt-in alumni directory, profiles in your scope and your CRM). Nothing is collected from LinkedIn or the web.',
  };
}

export async function ideas(ctx: OrgContext, body: z.infer<typeof ideasBody>) {
  const demand = await cohortDemand(ctx);
  const crm = await prisma.company.findMany({ where: { organizationId: ctx.organizationId, deletedAt: null }, select: { name: true, normalizedName: true }, take: 200 });
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You suggest employers a college placement office could consider approaching for campus hiring. ${SAFETY_PREAMBLE}\n` +
        'Return {"ideas":[{"name","why","industry"}]}. Only name real, well-known companies you are confident exist and that plausibly hire fresh graduates; if unsure, return fewer. ' +
        'Never include websites, emails, phone numbers or people. "why" must tie to the demand summary or focus given. Do not repeat any company already in the CRM list. These are unverified suggestions to research, not facts.',
    },
    {
      role: 'user',
      content:
        `Number of ideas: ${body.count}\nCohort demand (aggregated): ${JSON.stringify({ roles: demand.roles, locations: demand.locations, skills: demand.skills })}\n` +
        `Already in CRM: ${crm.map((c) => c.name).join('; ') || 'none'}\nFocus from staff:\n${untrusted('focus', body.focus ?? 'none', 200)}`,
    },
  ];
  const out = await runAi({ organizationId: ctx.organizationId, membershipId: ctx.membershipId }, 'company.discovery', () => aiJson(ideasSchema, messages));
  const known = new Set(crm.map((c) => c.normalizedName));
  const seen = new Set<string>();
  const kept = out.ideas.filter((i) => {
    const k = normalizeCompanyName(i.name);
    if (!k || known.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, body.count);
  return { ideas: kept, dropped: out.ideas.length - kept.length, notice: 'AI suggestions from general knowledge, not from your data. They are unverified: no website or contact is provided, so check that each company is real and hiring before adding it.' };
}

/** Add a discovered company to the CRM through the normal creation path (duplicate checks and audit apply). */
export async function addLead(ctx: OrgContext, body: z.infer<typeof addBody>, req: Request) {
  return createCompany(
    ctx,
    { name: body.name, confirmDuplicate: body.confirmDuplicate, source: { kind: 'DISCOVERY', detail: `${body.source === 'AI_IDEA' ? 'AI idea (unverified)' : body.source === 'ALUMNI' ? 'Alumni' : 'Student experience'}: ${body.evidence}`.slice(0, 300) } } as Parameters<typeof createCompany>[1],
    req,
  );
}
export type { Prisma };
