/** Loads the data the eligibility engine needs, in bulk, from verified-source tables only. */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { eligibilityRules, type EligibilityRule, type NameLookup, type StudentFacts } from './eligibility.js';

export const LIVE_OFFER_STATUSES = ['EXTENDED', 'ACCEPTED', 'JOINED'];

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
      skills: { select: { name: true } },
      backlogs: { select: { cleared: true } },
    },
  },
  offers: { where: { status: { in: LIVE_OFFER_STATUSES } }, select: { ctcLpa: true, status: true } },
} satisfies Prisma.OrganizationMembershipSelect;

type FactsRow = Prisma.OrganizationMembershipGetPayload<{ select: typeof factsSelect }>;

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
    activeBacklogs: p?.backlogs.filter((b) => !b.cleared).length ?? 0,
    totalBacklogs: p?.backlogs.length ?? 0,
    skills: p?.skills.map((s) => s.name.toLowerCase()) ?? [],
    verified: p?.verificationStatus === 'VERIFIED',
    hasProfile: Boolean(p),
    liveOffers: m.offers,
  };
}

/** Facts for every ACTIVE student (STUDENT role) matching `where`. */
export async function loadStudentFacts(organizationId: string, where: Prisma.OrganizationMembershipWhereInput = {}) {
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
    select: factsSelect,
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
  return parsed.success ? parsed.data : [];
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
