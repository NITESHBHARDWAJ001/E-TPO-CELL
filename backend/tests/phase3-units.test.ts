import { describe, expect, it } from 'vitest';
import { evaluateEligibility, eligibilityRules, type StudentFacts } from '../src/modules/placements/eligibility.js';
import { domainFromUrl, normalizeCompanyName } from '../src/modules/companies/companies.service.js';

const base: StudentFacts = {
  membershipId: 'm1',
  departmentId: 'dCSE',
  batchId: 'b1',
  graduationYear: 2026,
  cgpa10: 8.2,
  tenthPercent: 90,
  twelfthPercent: 85,
  gapYears: 0,
  activeBacklogs: 0,
  totalBacklogs: 1,
  skills: ['typescript', 'react', 'sql'],
  verified: true,
  hasProfile: true,
  liveOffers: [],
};

describe('evaluateEligibility', () => {
  it('passes when every rule passes and reports each check', () => {
    const r = evaluateEligibility(base, { ctcLpa: 10 }, [
      { type: 'MIN_CGPA', value: 7 },
      { type: 'DEPARTMENTS', departmentIds: ['dCSE'] },
      { type: 'GRADUATION_YEARS', years: [2026] },
      { type: 'REQUIRED_SKILLS', skills: ['TypeScript', 'Go', 'SQL'], minMatch: 2 },
    ], []);
    expect(r.eligible).toBe(true);
    expect(r.checks).toHaveLength(4);
    expect(r.checks.every((c) => c.source === 'DRIVE')).toBe(true);
  });

  it('explains each failure', () => {
    const r = evaluateEligibility({ ...base, cgpa10: 6.4, activeBacklogs: 2 }, { ctcLpa: 10 }, [
      { type: 'MIN_CGPA', value: 7 },
      { type: 'MAX_ACTIVE_BACKLOGS', value: 0 },
      { type: 'DEPARTMENTS', departmentIds: ['dME'] },
    ], []);
    expect(r.eligible).toBe(false);
    expect(r.checks.filter((c) => !c.passed)).toHaveLength(3);
    expect(r.checks[0]!.reason).toMatch(/6\.4/);
  });

  it('treats missing academic data as a failure, not a pass', () => {
    const r = evaluateEligibility({ ...base, cgpa10: null, hasProfile: false }, { ctcLpa: null }, [{ type: 'MIN_CGPA', value: 6 }], []);
    expect(r.eligible).toBe(false);
  });

  it('applies organization policy rules with their source', () => {
    const placed = { ...base, liveOffers: [{ ctcLpa: 6, status: 'ACCEPTED' }] };
    const policy = [{ type: 'PACKAGE_UPGRADE' as const, minIncreasePercent: 50 }];
    const low = evaluateEligibility(placed, { ctcLpa: 8 }, [], policy);
    expect(low.eligible).toBe(false);
    expect(low.checks[0]!.source).toBe('POLICY');
    expect(evaluateEligibility(placed, { ctcLpa: 9 }, [], policy).eligible).toBe(true);
    // Unplaced students are unaffected by an upgrade policy
    expect(evaluateEligibility(base, { ctcLpa: 3 }, [], policy).eligible).toBe(true);
    expect(evaluateEligibility(placed, { ctcLpa: 20 }, [], [{ type: 'NO_ACCEPTED_OFFER' }]).eligible).toBe(false);
    expect(evaluateEligibility(placed, { ctcLpa: 20 }, [], [{ type: 'MAX_OFFERS', value: 1 }]).eligible).toBe(true);
    expect(evaluateEligibility(placed, { ctcLpa: 20 }, [], [{ type: 'MAX_OFFERS', value: 0 }]).eligible).toBe(false);
  });

  it('declined or revoked offers do not count (only live offers are passed in)', () => {
    expect(evaluateEligibility(base, { ctcLpa: 5 }, [], [{ type: 'MAX_OFFERS', value: 0 }]).eligible).toBe(true);
  });

  it('rejects unknown rule types at the schema boundary', () => {
    expect(eligibilityRules.safeParse([{ type: 'CASTE', value: 'x' }]).success).toBe(false);
    expect(eligibilityRules.safeParse([{ type: 'MIN_CGPA', value: 11 }]).success).toBe(false);
    expect(eligibilityRules.safeParse([{ type: 'MIN_CGPA', value: 7.5 }]).success).toBe(true);
  });
});

describe('company normalisation', () => {
  it('normalises legal suffixes, punctuation, case and accents', () => {
    expect(normalizeCompanyName('Infosys Ltd.')).toBe('infosys');
    expect(normalizeCompanyName('INFOSYS LIMITED')).toBe('infosys');
    expect(normalizeCompanyName('Tata Consultancy Services Pvt. Ltd')).toBe('tata consultancy services');
    expect(normalizeCompanyName('Café & Co')).toBe('cafe and');
    expect(normalizeCompanyName('Café Coffee Day')).toBe('cafe coffee day');
    // Never strips the whole name
    expect(normalizeCompanyName('Limited')).toBe('limited');
  });

  it('extracts a comparable domain from a URL', () => {
    expect(domainFromUrl('https://www.Infosys.com/careers')).toBe('infosys.com');
    expect(domainFromUrl('infosys.com')).toBe('infosys.com');
    expect(domainFromUrl('localhost')).toBeNull();
    expect(domainFromUrl(null)).toBeNull();
  });
});
