/** Loads the data the eligibility engine needs, in bulk, from verified-source tables only. */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { eligibilityRules, type EligibilityRule, type NameLookup, type StudentFacts } from './eligibility.js';

export const LIVE_OFFER_STATUSES = ['EXTENDED', 'ACCEPTED', 'JOINED'];
/** A student counts as placed once they have said yes, not when an offer is sent. */
export const PLACED_STATUSES = ['ACCEPTED', 'JOINED'];

const factsSelect = {
  id: true,
  departmentId: true,
  batchId: true,
  batch: { select: { graduationYear: true } },
  studentProfile: {
    select: {
      cgpa: true,
      cgpaScale: true,
      tenthPercent: true,
      twelfthPercent: true,
      diplomaPercent: true,
      gapYears: true,
      verificationStatus: true,
      officialActiveBacklogs: true,
      officialTotalBacklogs: true,
      careerPath: true,
      placementBlockedAt: true,
      placementBlockedUntil: true,
      placementBlockReason: true,
      skills: { select: { name: true } },
      backlogs: { select: { cleared: true } },
    },
  },
  offers: { where: { status: { in: LIVE_OFFER_STATUSES }, kind: 'JOB' }, select: { ctcLpa: true, status: true } },
} satisfies Prisma.OrganizationMembershipSelect;

/** Parts of a student's record the rules in play actually read; the rest is not loaded. */
export interface FactNeeds { skills: boolean; backlogs: boolean; offers: boolean }
const ALL_FACTS: FactNeeds = { skills: true, backlogs: true, offers: true };

function selectFor(n: FactNeeds): typeof factsSelect {
  return {
    ...factsSelect,
    studentProfile: { select: { ...factsSelect.studentProfile.select, skills: n.skills ? factsSelect.studentProfile.select.skills : (false as unknown as typeof factsSelect.studentProfile.select.skills), backlogs: n.backlogs ? factsSelect.studentProfile.select.backlogs : (false as unknown as typeof factsSelect.studentProfile.select.backlogs) } },
    offers: n.offers ? factsSelect.offers : (false as unknown as typeof factsSelect.offers),
  };
}

type FactsRow = Prisma.OrganizationMembershipGetPayload<{ select: typeof factsSelect }>;

/** The college's own count wins over what the student typed. */
export const activeBacklogs = (p: { officialActiveBacklogs: number | null; backlogs?: { cleared: boolean }[] } | null | undefined) =>
  p?.officialActiveBacklogs ?? p?.backlogs?.filter((b) => !b.cleared).length ?? 0;

export const isBlocked = (p: { placementBlockedAt: Date | null; placementBlockedUntil: Date | null }, now = new Date()) =>
  Boolean(p.placementBlockedAt && (!p.placementBlockedUntil || p.placementBlockedUntil > now));

function toFacts(m: FactsRow): StudentFacts {
  const p = m.studentProfile;
  const twelfth = [p?.twelfthPercent, p?.diplomaPercent].filter((v): v is number => v != null);
  return {
    membershipId: m.id,
    departmentId: m.departmentId,
    batchId: m.batchId,
    graduationYear: m.batch?.graduationYear ?? null,
    cgpa10: p?.cgpa != null && p.cgpaScale > 0 ? Math.round((p.cgpa / p.cgpaScale) * 10 * 100) / 100 : null,
    tenthPercent: p?.tenthPercent ?? null,
    twelfthPercent: twelfth.length ? Math.max(...twelfth) : null,
    gapYears: p?.gapYears ?? 0,
    activeBacklogs: activeBacklogs(p),
    totalBacklogs: p?.officialTotalBacklogs ?? p?.backlogs?.length ?? 0,
    skills: p?.skills?.map((s) => s.name.toLowerCase()) ?? [],
    verified: p?.verificationStatus === 'VERIFIED',
    hasProfile: Boolean(p),
    liveOffers: m.offers ?? [],
    careerPath: p?.careerPath ?? 'SEEKING',
    block: p && isBlocked(p) ? { reason: p.placementBlockReason ?? 'contact the office', until: p.placementBlockedUntil } : null,
  };
}

/** Facts for every ACTIVE student (STUDENT role) matching `where`. */
export async function loadStudentFacts(organizationId: string, where: Prisma.OrganizationMembershipWhereInput = {}, needs: FactNeeds = ALL_FACTS) {
  const rows = await prisma.organizationMembership.findMany({
    where: {
      AND: [
        where,
        {
          organizationId,
          deletedAt: null,
          status: 'ACTIVE',
          userType: 'STUDENT_ALUMNI',
          roles: { some: { revokedAt: null, role: { key: 'STUDENT' } } },
        },
      ],
    },
    select: selectFor(needs),
  });
  return rows.map(toFacts);
}

export async function loadOneStudentFacts(organizationId: string, membershipId: string) {
  const [f] = await loadStudentFacts(organizationId, { id: membershipId });
  return f ?? null;
}

export async function policyRules(organizationId: string): Promise<EligibilityRule[]> {
  const p = await prisma.placementPolicy.findUnique({ where: { organizationId } });
  const parsed = eligibilityRules.safeParse(p?.rules ?? []);
  const rules = parsed.success ? parsed.data : [];
  const one = oneJobRule(p);
  return one ? [one, ...rules] : rules;
}

/** The college's "one job per student" setting as an eligibility rule, or null when it is off. */
export function oneJobRule(p: { acceptRule: string; upgradeMinPercent: number | null; upgradeMinCtcLpa: number | null } | null): Extract<EligibilityRule, { type: 'ONE_JOB' }> | null {
  if (!p || p.acceptRule === 'NONE') return null;
  if (p.acceptRule === 'ONE_JOB') return { type: 'ONE_JOB' };
  return { type: 'ONE_JOB', ...(p.upgradeMinPercent != null && { minIncreasePercent: p.upgradeMinPercent }), ...(p.upgradeMinCtcLpa != null && { minCtcLpa: p.upgradeMinCtcLpa }) };
}

export function parseRules(json: unknown): EligibilityRule[] {
  const parsed = eligibilityRules.safeParse(json ?? []);
  return parsed.success ? parsed.data : [];
}

export async function nameLookup(organizationId: string): Promise<NameLookup> {
  const [d, b] = await Promise.all([
    prisma.department.findMany({ where: { organizationId }, select: { id: true, code: true } }),
    prisma.batch.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);
  return { departments: new Map(d.map((x) => [x.id, x.code])), batches: new Map(b.map((x) => [x.id, x.name])) };
}
