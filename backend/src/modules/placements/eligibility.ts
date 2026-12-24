/**
 * Configurable, explainable eligibility engine.
 *
 * Nothing here encodes a particular college's rules: drives and the organization placement
 * policy each hold a list of rules (validated JSON), and every evaluation returns one check per
 * rule with a human-readable reason, so students and staff can see exactly why someone is or
 * isn't eligible. Pure functions only: facts are loaded elsewhere (facts.ts).
 */
import { z } from 'zod';

const id = z.string().min(10).max(40);
const label = z.string().trim().max(120).optional();

export const eligibilityRule = z.discriminatedUnion('type', [
  z.object({ type: z.literal('MIN_CGPA'), value: z.number().min(0).max(10), label }),
  z.object({ type: z.literal('MAX_ACTIVE_BACKLOGS'), value: z.number().int().min(0).max(50), label }),
  z.object({ type: z.literal('MAX_TOTAL_BACKLOGS'), value: z.number().int().min(0).max(50), label }),
  z.object({ type: z.literal('DEPARTMENTS'), departmentIds: z.array(id).min(1).max(100), label }),
  z.object({ type: z.literal('BATCHES'), batchIds: z.array(id).min(1).max(100), label }),
  z.object({ type: z.literal('GRADUATION_YEARS'), years: z.array(z.number().int().min(1990).max(2100)).min(1).max(20), label }),
  z.object({ type: z.literal('MIN_TENTH_PERCENT'), value: z.number().min(0).max(100), label }),
  z.object({ type: z.literal('MIN_TWELFTH_PERCENT'), value: z.number().min(0).max(100), label }),
  z.object({ type: z.literal('MAX_GAP_YEARS'), value: z.number().int().min(0).max(20), label }),
  z.object({
    type: z.literal('REQUIRED_SKILLS'),
    skills: z.array(z.string().trim().min(1).max(60)).min(1).max(30),
    /** How many of the listed skills are needed; defaults to all of them. */
    minMatch: z.number().int().min(1).max(30).optional(),
    label,
  }),
  z.object({ type: z.literal('VERIFIED_PROFILE'), label }),
  /** Live offers = EXTENDED, ACCEPTED or JOINED. value 0 means "not yet placed". */
  z.object({ type: z.literal('MAX_OFFERS'), value: z.number().int().min(0).max(20), label }),
  z.object({ type: z.literal('NO_ACCEPTED_OFFER'), label }),
  /**
   * Package-based policy: a student who already holds a live offer may only apply if this drive
   * pays at least `minIncreasePercent` more than their best offer, and/or at least `minCtcLpa`.
   */
  z.object({
    type: z.literal('PACKAGE_UPGRADE'),
    minIncreasePercent: z.number().min(0).max(1000).optional(),
    minCtcLpa: z.number().min(0).max(1000).optional(),
    label,
  }),
  /**
   * Added by the college's offer policy (see policyRules), not picked in the rule builder. After accepting a job a student
   * may only sit for jobs that beat it by the given margin; with no margin set, for none. Internships are never affected.
   */
  z.object({ type: z.literal('ONE_JOB'), minIncreasePercent: z.number().min(0).max(1000).optional(), minCtcLpa: z.number().min(0).max(1000).optional(), label }),
]);
export type EligibilityRule = z.infer<typeof eligibilityRule>;
export const eligibilityRules = z.array(eligibilityRule).max(40);

export interface StudentFacts {
  membershipId: string;
  departmentId: string | null;
  batchId: string | null;
  graduationYear: number | null;
  /** CGPA normalised to a 10-point scale. */
  cgpa10: number | null;
  tenthPercent: number | null;
  /** 12th or diploma, whichever is higher. */
  twelfthPercent: number | null;
  gapYears: number;
  activeBacklogs: number;
  totalBacklogs: number;
  /** Lower-cased skill names. */
  skills: string[];
  verified: boolean;
  hasProfile: boolean;
  /** Job offers only. An internship is not a placement. */
  liveOffers: { ctcLpa: number | null; status: string }[];
  /** Set when the placement office has barred the student from applying. */
  block?: { reason: string; until: Date | null } | null;
  /** SEEKING unless the student said they are not looking for a campus job. */
  careerPath?: string;
}

export interface DriveFacts {
  /** CTC used for package policies: the upper bound if given, else the lower bound. */
  ctcLpa: number | null;
  internship?: boolean;
}

export interface NameLookup {
  departments?: Map<string, string>;
  batches?: Map<string, string>;
}

export interface EligibilityCheck {
  type: EligibilityRule['type'] | 'PLACEMENT_BLOCK' | 'CAREER_PATH';
  source: 'DRIVE' | 'POLICY';
  label: string;
  passed: boolean;
  reason: string;
}

export interface EligibilityResult {
  eligible: boolean;
  checks: EligibilityCheck[];
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const names = (ids: string[], map?: Map<string, string>) => ids.map((i) => map?.get(i) ?? 'a removed entry').join(', ');

export function describeRule(rule: EligibilityRule, lookup: NameLookup = {}): string {
  if (rule.label) return rule.label;
  switch (rule.type) {
    case 'MIN_CGPA': return `CGPA at least ${fmt(rule.value)} / 10`;
    case 'MAX_ACTIVE_BACKLOGS': return rule.value === 0 ? 'No active backlogs' : `At most ${rule.value} active backlog${rule.value === 1 ? '' : 's'}`;
    case 'MAX_TOTAL_BACKLOGS': return rule.value === 0 ? 'No backlog history' : `At most ${rule.value} backlog${rule.value === 1 ? '' : 's'} ever`;
    case 'DEPARTMENTS': return `Department: ${names(rule.departmentIds, lookup.departments)}`;
    case 'BATCHES': return `Batch: ${names(rule.batchIds, lookup.batches)}`;
    case 'GRADUATION_YEARS': return `Graduating in ${rule.years.join(', ')}`;
    case 'MIN_TENTH_PERCENT': return `10th at least ${fmt(rule.value)}%`;
    case 'MIN_TWELFTH_PERCENT': return `12th / diploma at least ${fmt(rule.value)}%`;
    case 'MAX_GAP_YEARS': return rule.value === 0 ? 'No education gap' : `Education gap of at most ${rule.value} year${rule.value === 1 ? '' : 's'}`;
    case 'REQUIRED_SKILLS': {
      const need = Math.min(rule.minMatch ?? rule.skills.length, rule.skills.length);
      return need === rule.skills.length ? `Skills: ${rule.skills.join(', ')}` : `At least ${need} of: ${rule.skills.join(', ')}`;
    }
    case 'VERIFIED_PROFILE': return 'Profile verified by the placement office';
    case 'MAX_OFFERS': return rule.value === 0 ? 'Not already placed' : `Holding fewer than ${rule.value + 1} offers`;
    case 'NO_ACCEPTED_OFFER': return 'Has not accepted another offer';
    case 'ONE_JOB': {
      const parts = margin(rule);
      return parts.length ? `After accepting a job, only roles paying ${parts.join(' and ')}` : 'One job per student';
    }
    case 'PACKAGE_UPGRADE': {
      const parts = [];
      if (rule.minIncreasePercent != null) parts.push(`${fmt(rule.minIncreasePercent)}% more than your best offer`);
      if (rule.minCtcLpa != null) parts.push(`at least ${fmt(rule.minCtcLpa)} LPA`);
      return `If already placed, this role must pay ${parts.join(' and ') || 'more'}`;
    }
  }
}

const margin = (r: { minIncreasePercent?: number; minCtcLpa?: number }) => [
  ...(r.minIncreasePercent != null ? [`${fmt(r.minIncreasePercent)}% more than it`] : []),
  ...(r.minCtcLpa != null ? [`at least ${fmt(r.minCtcLpa)} LPA`] : []),
];

/** Whether a role paying `ctc` is a clear enough step up from `best` under the college's margin. */
export function beatsOffer(rule: { minIncreasePercent?: number; minCtcLpa?: number }, ctc: number | null, best: number): boolean {
  if (rule.minIncreasePercent == null && rule.minCtcLpa == null) return false;
  if (ctc == null) return false;
  return (rule.minIncreasePercent == null || ctc >= best * (1 + rule.minIncreasePercent / 100)) && (rule.minCtcLpa == null || ctc >= rule.minCtcLpa);
}

export const CAREER_PATHS: Record<string, string> = { SEEKING: 'Looking for a job', HIGHER_STUDIES: 'Higher studies', OWN_BUSINESS: 'Own business', GOVT_EXAMS: 'Preparing for government exams', NOT_INTERESTED: 'Not looking for a campus job' };

function check(rule: EligibilityRule, f: StudentFacts, d: DriveFacts, lookup: NameLookup): { passed: boolean; reason: string } {
  switch (rule.type) {
    case 'MIN_CGPA':
      if (f.cgpa10 == null) return { passed: false, reason: 'CGPA has not been entered on the profile' };
      return f.cgpa10 >= rule.value
        ? { passed: true, reason: `CGPA ${fmt(f.cgpa10)} meets ${fmt(rule.value)}` }
        : { passed: false, reason: `CGPA ${fmt(f.cgpa10)} is below ${fmt(rule.value)}` };
    case 'MAX_ACTIVE_BACKLOGS':
      return f.activeBacklogs <= rule.value
        ? { passed: true, reason: `${f.activeBacklogs} active backlog${f.activeBacklogs === 1 ? '' : 's'}` }
        : { passed: false, reason: `${f.activeBacklogs} active backlogs (maximum ${rule.value})` };
    case 'MAX_TOTAL_BACKLOGS':
      return f.totalBacklogs <= rule.value
        ? { passed: true, reason: `${f.totalBacklogs} backlog${f.totalBacklogs === 1 ? '' : 's'} on record` }
        : { passed: false, reason: `${f.totalBacklogs} backlogs on record (maximum ${rule.value})` };
    case 'DEPARTMENTS':
      if (!f.departmentId) return { passed: false, reason: 'No department on your membership' };
      return rule.departmentIds.includes(f.departmentId)
        ? { passed: true, reason: `Department ${lookup.departments?.get(f.departmentId) ?? ''} is included`.replace(/ {2}/, ' ') }
        : { passed: false, reason: `Department ${lookup.departments?.get(f.departmentId) ?? ''} is not included`.replace(/ {2}/, ' ') };
    case 'BATCHES':
      if (!f.batchId) return { passed: false, reason: 'No batch on your membership' };
      return rule.batchIds.includes(f.batchId)
        ? { passed: true, reason: `Batch ${lookup.batches?.get(f.batchId) ?? ''} is included`.replace(/ {2}/, ' ') }
        : { passed: false, reason: `Batch ${lookup.batches?.get(f.batchId) ?? ''} is not included`.replace(/ {2}/, ' ') };
    case 'GRADUATION_YEARS':
      if (f.graduationYear == null) return { passed: false, reason: 'Graduation year unknown (no batch assigned)' };
      return rule.years.includes(f.graduationYear)
        ? { passed: true, reason: `Graduating in ${f.graduationYear}` }
        : { passed: false, reason: `Graduating in ${f.graduationYear}, not ${rule.years.join('/')}` };
    case 'MIN_TENTH_PERCENT':
      if (f.tenthPercent == null) return { passed: false, reason: '10th marks have not been entered' };
      return f.tenthPercent >= rule.value
        ? { passed: true, reason: `10th: ${fmt(f.tenthPercent)}%` }
        : { passed: false, reason: `10th: ${fmt(f.tenthPercent)}% is below ${fmt(rule.value)}%` };
    case 'MIN_TWELFTH_PERCENT':
      if (f.twelfthPercent == null) return { passed: false, reason: '12th / diploma marks have not been entered' };
      return f.twelfthPercent >= rule.value
        ? { passed: true, reason: `12th / diploma: ${fmt(f.twelfthPercent)}%` }
        : { passed: false, reason: `12th / diploma: ${fmt(f.twelfthPercent)}% is below ${fmt(rule.value)}%` };
    case 'MAX_GAP_YEARS':
      return f.gapYears <= rule.value
        ? { passed: true, reason: `${f.gapYears} gap year${f.gapYears === 1 ? '' : 's'}` }
        : { passed: false, reason: `${f.gapYears} gap years (maximum ${rule.value})` };
    case 'REQUIRED_SKILLS': {
      const have = new Set(f.skills);
      const matched = rule.skills.filter((s) => have.has(s.toLowerCase()));
      const need = Math.min(rule.minMatch ?? rule.skills.length, rule.skills.length);
      const missing = rule.skills.filter((s) => !have.has(s.toLowerCase()));
      return matched.length >= need
        ? { passed: true, reason: `Has ${matched.join(', ')}` }
        : { passed: false, reason: `Missing ${missing.join(', ')} (${matched.length} of ${need} needed)` };
    }
    case 'VERIFIED_PROFILE':
      return f.verified ? { passed: true, reason: 'Profile verified' } : { passed: false, reason: f.hasProfile ? 'Profile not yet verified' : 'No profile yet' };
    case 'MAX_OFFERS':
      return f.liveOffers.length <= rule.value
        ? { passed: true, reason: f.liveOffers.length ? `Holds ${f.liveOffers.length} offer${f.liveOffers.length === 1 ? '' : 's'}` : 'No offers yet' }
        : { passed: false, reason: `Already holds ${f.liveOffers.length} offer${f.liveOffers.length === 1 ? '' : 's'}` };
    case 'NO_ACCEPTED_OFFER': {
      const accepted = f.liveOffers.some((o) => o.status === 'ACCEPTED' || o.status === 'JOINED');
      return accepted ? { passed: false, reason: 'Has already accepted an offer' } : { passed: true, reason: 'No accepted offer' };
    }
    case 'ONE_JOB': {
      const held = f.liveOffers.filter((o) => o.status === 'ACCEPTED' || o.status === 'JOINED');
      if (!held.length) return { passed: true, reason: 'No accepted job yet' };
      if (d.internship) return { passed: true, reason: 'Internships are open to placed students' };
      const best = Math.max(0, ...held.map((o) => o.ctcLpa ?? 0));
      if (beatsOffer(rule, d.ctcLpa, best)) return { passed: true, reason: `${fmt(d.ctcLpa!)} LPA is a big enough step up from ${fmt(best)} LPA` };
      return { passed: false, reason: margin(rule).length ? `You have accepted a job. This role would have to pay ${margin(rule).join(' and ')}` : 'You have already accepted a job, and the college allows one job per student' };
    }
    case 'PACKAGE_UPGRADE': {
      if (!f.liveOffers.length) return { passed: true, reason: 'Not placed yet' };
      const best = Math.max(0, ...f.liveOffers.map((o) => o.ctcLpa ?? 0));
      if (d.ctcLpa == null) return { passed: false, reason: 'This drive has no stated CTC to compare with your current offer' };
      if (rule.minIncreasePercent != null && d.ctcLpa < best * (1 + rule.minIncreasePercent / 100)) {
        return { passed: false, reason: `${fmt(d.ctcLpa)} LPA is not ${fmt(rule.minIncreasePercent)}% above your best offer (${fmt(best)} LPA)` };
      }
      if (rule.minCtcLpa != null && d.ctcLpa < rule.minCtcLpa) {
        return { passed: false, reason: `${fmt(d.ctcLpa)} LPA is below the ${fmt(rule.minCtcLpa)} LPA threshold for placed students` };
      }
      return { passed: true, reason: `${fmt(d.ctcLpa)} LPA qualifies as an upgrade on ${fmt(best)} LPA` };
    }
  }
}

export function evaluateEligibility(
  facts: StudentFacts,
  drive: DriveFacts,
  driveRules: EligibilityRule[],
  policyRules: EligibilityRule[],
  lookup: NameLookup = {},
): EligibilityResult {
  const checks: EligibilityCheck[] = [
    ...policyRules.map((r) => ({ r, source: 'POLICY' as const })),
    ...driveRules.map((r) => ({ r, source: 'DRIVE' as const })),
  ].map(({ r, source }) => ({ type: r.type, source, label: describeRule(r, lookup), ...check(r, facts, drive, lookup) }));
  if (facts.careerPath && facts.careerPath !== 'SEEKING') {
    checks.unshift({ type: 'CAREER_PATH', source: 'POLICY', label: 'Looking for a job', passed: false, reason: `Your plan is set to “${CAREER_PATHS[facts.careerPath] ?? facts.careerPath}”. Change it on your profile if you want to apply` });
  }
  if (facts.block) {
    const until = facts.block.until ? ` until ${facts.block.until.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })}` : '';
    checks.unshift({ type: 'PLACEMENT_BLOCK', source: 'POLICY', label: 'Allowed to apply', passed: false, reason: `The placement office has paused applications${until}: ${facts.block.reason}` });
  }
  return { eligible: checks.every((c) => c.passed), checks };
}

export const driveFacts = (d: { ctcMinLpa: number | null; ctcMaxLpa: number | null; employmentType?: string }): DriveFacts => ({ ctcLpa: driveCtc(d), internship: d.employmentType === 'INTERNSHIP' });

/** CTC figure used by package policies. */
export const driveCtc = (d: { ctcMinLpa: number | null; ctcMaxLpa: number | null }) => d.ctcMaxLpa ?? d.ctcMinLpa ?? null;
