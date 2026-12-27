import { beforeAll, describe, expect, it } from 'vitest';
import type { Router } from 'express';
import { orgRouter } from '../src/modules/organizations/organizations.routes.js';
import { aiRouter } from '../src/modules/ai/ai.routes.js';
import { interviewsRouter } from '../src/modules/interviews/interviews.routes.js';
import { platformRouter } from '../src/modules/platform/platform.routes.js';
import { LEGAL_VERSION } from '../src/modules/privacy/consent.js';
import { redactUrl } from '../src/lib/redact-url.js';
import { prisma } from '../src/lib/prisma.js';
import { registrationRequestBody } from '../src/modules/organizations/organizations.schemas.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

interface R { method: 'get' | 'post' | 'put' | 'patch' | 'delete'; path: string }
const ID = 'cm0000000000000000000000';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walk(router: any, prefix = ''): R[] {
  const out: R[] = [];
  for (const layer of router.stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) out.push({ method: method as R['method'], path: prefix + String(layer.route.path).replace(/:[A-Za-z]+/g, ID) });
    } else if (layer.handle?.stack) {
      const sub = layer.handle as Router;
      out.push(...walk(sub, prefix + (sub === aiRouter ? '/ai' : sub === interviewsRouter ? '/interviews' : '')));
    }
  }
  return out;
}

describe('log and input hygiene', () => {
  it('removes query values and link tokens from logged URLs', () => {
    expect(redactUrl('/api/integrations/google/callback?code=SECRET&state=S2')).toBe('/api/integrations/google/callback?code=[redacted]&state=[redacted]');
    expect(redactUrl('/api/invitations/abc123/accept')).toBe('/api/invitations/[redacted]/accept');
    expect(redactUrl('/api/public/profiles/tok')).toBe('/api/public/profiles/[redacted]');
    expect(redactUrl('/api/orgs/x/companies')).toBe('/api/orgs/x/companies');
  });

  it('rejects script URLs for websites', () => {
    const base = { institutionName: 'Test College', institutionType: 'COLLEGE', city: 'Pune', state: 'MH', contactName: 'A B', contactEmail: 'a@b.edu', contactPhone: '9999999999' };
    const r = registrationRequestBody.safeParse({ ...base, website: 'javascript:alert(1)' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === 'website')).toBe(true);
  });
});

describe.skipIf(!hasDb)('every organisation route is protected', () => {
  let orgId: string, outsider: string, student: string;
  const routes = walk(orgRouter);
  const call = (r: R, token?: string) => {
    const req = api()[r.method](`/api/orgs/${orgId}${r.path}`);
    return token ? req.set(bearer(token)) : req;
  };

  beforeAll(async () => {
    await resetDb();
    orgId = (await createOrg('Sweep College')).id;
    const other = await createOrg('Other Sweep College');
    const o = await createUser(); await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]); outsider = await login(o.email);
    const s = await createUser(); await addMember(orgId, s.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' }); student = await login(s.email);
  });

  it('finds the whole route table', () => {
    expect(routes.length).toBeGreaterThan(150);
  });

  it('refuses anonymous callers on every route', async () => {
    const bad: string[] = [];
    for (const r of routes) {
      const res = await call(r);
      if (res.status !== 401) bad.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('hides every route from an administrator of another organisation', async () => {
    const bad: string[] = [];
    for (const r of routes) {
      const res = await call(r, outsider);
      if (res.status !== 404) bad.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('refuses every route until the current terms are accepted, then lets the same session in', async () => {
    const u = await createUser({ accepted: false });
    await addMember(orgId, u.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    await prisma.platformAdmin.create({ data: { userId: u.id } });
    const token = await login(u.email);
    // An older version, or only some of the documents, does not count.
    await prisma.consentRecord.createMany({ data: [...['terms', 'privacy', 'adult'].map((document) => ({ userId: u.id, document, version: '2020-01-01' })), { userId: u.id, document: 'terms', version: LEGAL_VERSION }] });
    const bad: string[] = [];
    const check = (name: string, res: { status: number; body: { error?: { code?: string } } }) => { if (res.status !== 403 || res.body.error?.code !== 'CONSENT_REQUIRED') bad.push(`${name} -> ${res.status}`); };
    for (const r of routes) check(`${r.method} ${r.path}`, await call(r, token));
    for (const r of walk(platformRouter)) check(`platform ${r.path}`, await api()[r.method](`/api/platform${r.path}`).set(bearer(token)));
    for (const p of ['/platform/privacy-requests', '/notifications', '/memberships/mine', '/recruiter/me', '/company-network/drives', `/recruiter/${ID}/company-drive/drives`]) check(p, await api().get(`/api${p}`).set(bearer(token)));
    for (const p of ['/invitations/', '/recruiter-invitations/']) check(p, await api().post(`/api${p}${'a'.repeat(43)}/accept`).set(bearer(token)).send({}));
    expect(bad).toEqual([]);
    // Account and data rights stay open.
    for (const p of ['/auth/me', '/privacy/export', '/privacy/requests']) expect((await api().get(`/api${p}`).set(bearer(token))).status, p).toBe(200);
    expect((await api().post('/api/privacy/consent').set(bearer(token)).send({ acceptTerms: true, isAdult: true })).status).toBe(201);
    expect((await api().get(`/api/orgs/${orgId}/me`).set(bearer(token))).status).toBe(200);
  }, 120_000);

  it('never crashes, and never lets a plain student change staff data', async () => {
    const crashed: string[] = [];
    const reachable: string[] = [];
    for (const r of routes) {
      const res = await call(r, student);
      if (res.status >= 500) crashed.push(`${r.method} ${r.path} -> ${res.status}`);
      if (res.status < 300) reachable.push(`${r.method} ${r.path.replaceAll(ID, ':id')}`);
    }
    expect(crashed).toEqual([]);
    // Reviewed list of what a student may successfully call with no input. A new entry here needs a deliberate decision.
    const reviewed = ['academic-sessions', 'ai/status', 'alumni/directory', 'alumni/events', 'alumni/mentorships', 'alumni/referrals', 'announcements', 'assessments', 'assessments/attempts/mine',
      'batches', 'departments', 'interviews/sessions/mine', 'interviews/templates', 'learning/dashboard', 'learning/paths', 'learning/tasks/mine', 'me', 'my-offers',
      // Own plan, calendar and reported offers; office-questions returns only published answers; experiences returns published entries and the caller's own only.
      'my-home', 'my-plan', 'my-calendar', 'my-offer-reports', 'office-questions', 'experiences', 'experiences/companies', 'opportunities', 'overview', 'placements/policy'];
    expect(reachable.filter((x) => !reviewed.includes(x.replace(/^get \//, '')))).toEqual([]);
  }, 120_000);

  it('keeps platform routes closed to organisation users', async () => {
    for (const r of walk(platformRouter)) {
      const res = await api()[r.method](`/api/platform${r.path}`).set(bearer(outsider));
      expect([403, 404], `${r.method} ${r.path}`).toContain(res.status);
    }
  }, 60_000);
});

describe.skipIf(!hasDb)('data that the screen hides is not sent either', () => {
  it('withholds private meeting links and interview instructions from students', async () => {
    await resetDb();
    const org = await createOrg('Hidden Fields College');
    const a = await createUser(); const am = await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]); const admin = await login(a.email);
    const s = await createUser(); const sm = await addMember(org.id, s.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' }); const student = await login(s.email);
    const event = await prisma.alumniEvent.create({ data: { organizationId: org.id, createdByMembershipId: am.id, title: 'Reunion', description: 'd', kind: 'WEBINAR', startsAt: new Date(Date.now() + 86_400_000), onlineUrl: 'https://meet.example.test/SECRET-LINK', status: 'PUBLISHED' } });
    await prisma.interviewTemplate.create({ data: { organizationId: org.id, title: 'HR round', kind: 'HR', instructions: 'SECRET-ANSWER-KEY', status: 'PUBLISHED', createdById: am.id } });
    const base = `/api/orgs/${org.id}`;
    const get = async (path: string, token: string) => JSON.stringify((await api().get(`${base}${path}`).set(bearer(token))).body);

    expect(await get('/alumni/events', admin)).toContain('SECRET-LINK');
    expect(await get('/alumni/events', student)).not.toContain('SECRET-LINK');
    await prisma.eventRegistration.create({ data: { eventId: event.id, membershipId: sm.id, status: 'REGISTERED' } });
    expect(await get('/alumni/events', student)).toContain('SECRET-LINK');

    expect(await get('/interviews/templates', admin)).toContain('SECRET-ANSWER-KEY');
    const list = await get('/interviews/templates', student);
    expect(list).toContain('HR round');
    expect(list).not.toContain('SECRET-ANSWER-KEY');
    const id = (await prisma.interviewTemplate.findFirstOrThrow({ where: { organizationId: org.id } })).id;
    expect(await get(`/interviews/templates/${id}`, student)).not.toContain('SECRET-ANSWER-KEY');
  });
});
