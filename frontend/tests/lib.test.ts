import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardPath } from '../src/lib/dashboard';
import { dayWord } from '../src/modules/organization/StudentHome';
import { arrange } from '../src/modules/placements/StudentPlacementPages';
import type { Me } from '../src/types/api';
import type { OpportunityListItem } from '../src/types/placements';
import { cleanRoute, isChunkError } from '../src/lib/report-error';
import { readSheet } from '../src/modules/students/sheet';
import { describeRule, formatCtc, ruleProblem } from '../src/modules/placements/common';

afterEach(() => vi.unstubAllGlobals());

describe('error reports', () => {
  it('never carry record ids or share tokens from the address', () => {
    expect(cleanRoute('/app/org/cmxd5d0ui0009uzsk18j6deq4/drives')).toBe('/app/org/:id/drives');
    expect(cleanRoute('/verify-offer/AbCdEf_ghIJ-klmnopQR')).toBe('/verify-offer/:id');
    expect(cleanRoute('/app/account')).toBe('/app/account');
  });
  it('treat a missing script as a reload, not a crash', () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: /x.js'))).toBe(true);
    expect(isChunkError(new Error('x is undefined'))).toBe(false);
  });
});

describe('sheet upload', () => {
  it('reads CSV here and refuses the old Excel format', async () => {
    expect(await readSheet('o', new File(['Email,CGPA\na@b.c,8'], 'm.csv'))).toBe('Email,CGPA\na@b.c,8');
    await expect(readSheet('o', new File(['x'], 'm.xls'))).rejects.toThrow('.xlsx');
  });
  it('sends .xlsx to the server and uses what comes back', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ csv: 'Email\na@b.c' }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    expect(await readSheet('org1', new File(['x'], 'm.xlsx'))).toBe('Email\na@b.c');
    expect(String((fetch.mock.calls as unknown[][])[0]![0])).toContain('/orgs/org1/students/sheet-to-csv');
  });
});

describe('placement wording', () => {
  it('shows pay without inventing any', () => {
    expect(formatCtc(6, 9)).toMatch(/6.*9.*LPA/);
    expect(formatCtc(null, null)).not.toMatch(/\d/);
  });
  it('explains the one-job rule and catches an unfinished rule', () => {
    expect(describeRule({ type: 'ONE_JOB' } as never).length).toBeGreaterThan(5);
    expect(ruleProblem({ type: 'DEPARTMENTS', departmentIds: [] })).toBeTruthy();
  });
});

describe('student home and drive list', () => {
  const drive = (o: Partial<OpportunityListItem>) => ({ title: 'Role', company: { id: 'c', name: 'Acme' }, locations: [], requiredSkills: [], ctcMinLpa: null, ctcMaxLpa: null, stipendMonthly: null, publishedAt: null, fit: null, ...o }) as OpportunityListItem;
  it('names days by the calendar, not by 24-hour blocks', () => {
    const now = new Date(2026, 11, 27, 23, 0);
    expect(dayWord(new Date(2026, 11, 28, 1, 0).toISOString(), now)).toMatch(/^Tomorrow/);
    expect(dayWord(new Date(2026, 11, 27, 23, 30).toISOString(), now)).toMatch(/^Today/);
    expect(dayWord(new Date(2026, 11, 26, 23, 30).toISOString(), now)).not.toMatch(/^To/);
  });
  it('finds drives by every word and sorts by pay with undisclosed pay last', () => {
    const list = [drive({ id: 'none' }), drive({ id: 'low', ctcMinLpa: 4, locations: ['Pune'] }), drive({ id: 'high', ctcMaxLpa: 12, title: 'Java Engineer', locations: ['Pune'] })];
    expect(arrange(list, '', 'pay').map((o) => o.id)).toEqual(['high', 'low', 'none']);
    expect(arrange(list, 'pune java', 'closing').map((o) => o.id)).toEqual(['high']);
    expect(list.map((o) => o.id)).toEqual(['none', 'low', 'high']); // the cached list is left as it was
  });
  it('opens the only workspace and lists several', () => {
    const m = (id: string, status = 'ACTIVE') => ({ status, organization: { id, status: 'ACTIVE' } });
    expect(dashboardPath({ memberships: [m('a')] } as unknown as Me)).toBe('/app/org/a');
    expect(dashboardPath({ memberships: [m('a'), m('b')] } as unknown as Me)).toBe('/app');
    expect(dashboardPath({ memberships: [m('a', 'PENDING_VERIFICATION')] } as unknown as Me)).toBe('/app');
  });
});
