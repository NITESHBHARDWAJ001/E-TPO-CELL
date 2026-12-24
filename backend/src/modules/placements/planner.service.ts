/**
 * "Why not me?": looks at the college's drives of the last 12 months and works out, rule by rule, what stopped this
 * student and which single change would have opened the most of them. Counting only, no prediction and no AI.
 */
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import type { OrgContext } from '../../rbac/context.js';
import { audienceWhere } from '../learning/common.js';
import { driveCtc, driveFacts, evaluateEligibility, type EligibilityRule } from './eligibility.js';
import { loadOneStudentFacts, nameLookup, parseRules, policyRules } from './facts.js';
import { normSkill } from './fit.js';

/** Things a student can't change. Drives ruled out by these are counted, not held up as a goal. */
const FIXED = new Set(['DEPARTMENTS', 'BATCHES', 'GRADUATION_YEARS', 'MAX_GAP_YEARS', 'MAX_TOTAL_BACKLOGS']);
/** Rules about offers already held say nothing about preparation. */
const OFFER_RULES = new Set(['ONE_JOB', 'MAX_OFFERS', 'NO_ACCEPTED_OFFER', 'PACKAGE_UPGRADE']);

export async function planner(ctx: OrgContext) {
  const facts = await loadOneStudentFacts(ctx.organizationId, ctx.membershipId);
  if (!facts) throw forbidden('Only current students have a plan');
  const now = new Date();
  const [drives, policy, lookup] = await Promise.all([
    prisma.placementDrive.findMany({
      where: { organizationId: ctx.organizationId, deletedAt: null, status: { in: ['PUBLISHED', 'CLOSED', 'COMPLETED'] }, publishedAt: { gte: new Date(now.getTime() - 365 * 86_400_000) } },
      orderBy: { publishedAt: 'desc' }, take: 500,
      select: { id: true, title: true, status: true, applicationDeadline: true, employmentType: true, ctcMinLpa: true, ctcMaxLpa: true, eligibilityRules: true, bypassPolicy: true, requiredSkills: true, company: { select: { name: true } }, applications: { where: { membershipId: ctx.membershipId }, select: { id: true } } },
    }),
    policyRules(ctx.organizationId), nameLookup(ctx.organizationId),
  ]);
  // Being barred or not looking for a job blocks everything, so it is said once, up front, and left out of the counting.
  const blocker = evaluateEligibility(facts, { ctcLpa: null }, [], []).checks.find((c) => !c.passed)?.reason ?? null;
  const me = { ...facts, block: null, careerPath: 'SEEKING' };

  const seen = drives.map((d) => {
    const df = driveFacts(d);
    const rules = [...(d.bypassPolicy ? [] : policy), ...parseRules(d.eligibilityRules)].filter((r) => !OFFER_RULES.has(r.type));
    const failed = rules.flatMap((rule) => { const c = evaluateEligibility(me, df, [rule], [], lookup).checks[0]!; return c.passed ? [] : [{ rule, reason: c.reason }]; });
    const have = new Set(facts.skills.map(normSkill));
    return { d, failed, open: d.status === 'PUBLISHED' && (!d.applicationDeadline || d.applicationDeadline > now), forMe: !failed.some((f) => FIXED.has(f.rule.type)), missing: d.requiredSkills.filter((s) => !have.has(normSkill(s))) };
  });
  const mine = seen.filter((s) => s.forMe);
  const ready = mine.filter((s) => !s.failed.length);

  /** Drives held back only by rules of these types, so fixing that one thing is enough. */
  const onlyBy = (types: string[]) => mine.filter((s) => s.failed.length && s.failed.every((f) => types.includes(f.rule.type)));
  const show = (list: typeof mine) => list.slice(0, 4).map((s) => ({ id: s.d.id, title: s.d.title, company: s.d.company.name, ctcLpa: driveCtc(s.d), open: s.open }));
  type Of<T extends string> = Extract<EligibilityRule, { type: T }>;
  const steps: { kind: string; title: string; detail: string; opens: number; drives: ReturnType<typeof show>; link: 'profile' | 'learning' | null }[] = [];

  const cg = onlyBy(['MIN_CGPA']);
  if (cg.length) {
    if (facts.cgpa10 == null) steps.push({ kind: 'CGPA', title: 'Add your CGPA', detail: 'These drives ask for a CGPA and your profile has none.', opens: cg.length, drives: show(cg), link: 'profile' });
    else {
      const need = cg.map((s) => ({ s, v: Math.max(...s.failed.map((f) => (f.rule as Of<'MIN_CGPA'>).value)) })).sort((a, b) => a.v - b.v);
      // Each distinct cut-off with how many drives it opens in total; the nearest ones are the useful ones.
      for (const v of [...new Set(need.map((n) => n.v))].slice(0, 3)) {
        const opened = need.filter((n) => n.v <= v).map((n) => n.s);
        steps.push({ kind: 'CGPA', title: `Bring your CGPA to ${v}`, detail: `You are at ${facts.cgpa10}, so that is ${Math.round((v - facts.cgpa10) * 100) / 100} more.`, opens: opened.length, drives: show(opened), link: null });
      }
    }
  }
  const single: [string[], string, string, 'profile' | null][] = [
    [['VERIFIED_PROFILE'], 'Get your profile verified', 'Complete it and submit it to the placement office.', 'profile'],
    [['MAX_ACTIVE_BACKLOGS'], 'Clear your active backlogs', `You have ${facts.activeBacklogs}. These drives allow fewer.`, null],
  ];
  if (facts.tenthPercent == null) single.push([['MIN_TENTH_PERCENT'], 'Add your 10th marks', 'They are missing from your profile.', 'profile']);
  if (facts.twelfthPercent == null) single.push([['MIN_TWELFTH_PERCENT'], 'Add your 12th or diploma marks', 'They are missing from your profile.', 'profile']);
  for (const [types, title, detail, link] of single) { const l = onlyBy(types); if (l.length) steps.push({ kind: types[0]!, title, detail, opens: l.length, drives: show(l), link }); }
  const sk = onlyBy(['REQUIRED_SKILLS']);
  if (sk.length) steps.push({ kind: 'SKILLS', title: 'Learn the skills these drives insist on', detail: sk[0]!.failed[0]!.reason, opens: sk.length, drives: show(sk), link: 'learning' });
  steps.sort((a, b) => b.opens - a.opens);

  // Skills asked for by drives open to this branch and year, whether or not they are a hard rule.
  const demand = new Map<string, { name: string; drives: number }>();
  for (const s of mine) for (const k of new Set(s.missing.map((x) => x.trim()))) { const e = demand.get(normSkill(k)) ?? { name: k, drives: 0 }; e.drives++; demand.set(normSkill(k), e); }
  const skills = await Promise.all([...demand.values()].sort((a, b) => b.drives - a.drives).slice(0, 6).map(async (k) => ({
    ...k,
    programmes: await prisma.learningPath.findMany({ where: { organizationId: ctx.organizationId, deletedAt: null, status: 'PUBLISHED', ...audienceWhere(ctx), OR: [{ title: { contains: k.name, mode: 'insensitive' } }, { category: { contains: k.name, mode: 'insensitive' } }, { summary: { contains: k.name, mode: 'insensitive' } }] }, select: { id: true, title: true }, take: 2 }),
  })));
  return {
    blocker,
    drives: seen.length, forMe: mine.length, eligible: ready.length,
    applyNow: show(ready.filter((s) => s.open && !s.d.applications.length)),
    applyNowCount: ready.filter((s) => s.open && !s.d.applications.length).length,
    steps: steps.slice(0, 6), skills,
    note: 'Counted from this college’s drives in the last 12 months. Next year’s companies may ask for something else.',
  };
}
