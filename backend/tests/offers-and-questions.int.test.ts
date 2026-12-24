/** Bond details, off-campus offers reported by students, and questions to the placement office. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { exportData } from '../src/modules/privacy/privacy.service.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const PDF = (tag: string) => Buffer.from(`%PDF-1.4\n% ${tag}\n%%EOF`);

describe.skipIf(!hasDb)('bonds, reported offers and questions', () => {
  let org: string, admin: string, adminId: string, cse: string, me: string, cseCoord: string, cseCoordId: string, meCoord: string, meCoordId: string, hod: string, noCompany: string, rival: string, company: string;
  type S = { token: string; id: string; userId: string };
  const s: Record<string, S> = {};
  const url = (p: string) => `/api/orgs/${org}${p}`;
  const get = (p: string, t = admin) => api().get(url(p)).set(bearer(t));
  const post = (p: string, body: object = {}, t = admin) => api().post(url(p)).set(bearer(t)).send(body);
  const put = (p: string, body: object, t = admin) => api().put(url(p)).set(bearer(t)).send(body);
  const patch = (p: string, body: object, t = admin) => api().patch(url(p)).set(bearer(t)).send(body);
  const letter = (id: string, t: string, body: Buffer) => api().put(url(`/my-offer-reports/${id}/letter`)).set(bearer(t)).set('Content-Type', 'application/pdf').set('X-File-Name', 'letter.pdf').send(body);
  const told = (userId: string, type: string) => prisma.notification.count({ where: { userId, type } });

  beforeAll(async () => {
    await resetDb();
    org = (await createOrg('Offer College')).id;
    const other = (await createOrg('Rival College')).id;
    cse = (await prisma.department.create({ data: { organizationId: org, code: 'CSE', name: 'CS' } })).id;
    me = (await prisma.department.create({ data: { organizationId: org, code: 'ME', name: 'Mech' } })).id;
    company = (await prisma.company.create({ data: { organizationId: org, name: 'Acme Pvt Ltd', normalizedName: 'acme' } })).id;
    const staff = async (o: string, key: string, dept?: string) => { const u = await createUser(); await addMember(o, u.id, [dept ? { key, scopeType: 'DEPARTMENT', departmentIds: [dept] } : { key }]); return [await login(u.email), u.id] as const; };
    [admin, adminId] = await staff(org, 'ORGANIZATION_ADMIN');
    [cseCoord, cseCoordId] = await staff(org, 'PLACEMENT_COORDINATOR', cse);
    [meCoord, meCoordId] = await staff(org, 'PLACEMENT_COORDINATOR', me);
    [hod] = await staff(org, 'DEPARTMENT_HOD', cse);
    [rival] = await staff(other, 'ORGANIZATION_ADMIN');
    // May record offers for one department, but not add companies.
    const role = await prisma.role.create({ data: { organizationId: org, key: 'OFFER_CLERK', name: 'Offer clerk', userType: 'ORGANIZATION_STAFF', permissions: { create: [{ permission: { connect: { key: 'placement.offer.manage' } } }] } } });
    const clerk = await createUser(); const cm = await addMember(org, clerk.id, []);
    await prisma.membershipRole.create({ data: { membershipId: cm.id, roleId: role.id, scopeType: 'DEPARTMENT', departmentIds: [cse], batchIds: [] } });
    noCompany = await login(clerk.email);
    for (const [n, dept] of [['Asha', cse], ['Bala', cse], ['Mani', me]] as const) {
      const u = await createUser({ fullName: `${n} Kumar` });
      const m = await addMember(org, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: dept });
      await prisma.studentProfile.create({ data: { organizationId: org, membershipId: m.id, userId: u.id, cgpa: 8 } });
      s[n] = { token: await login(u.email), id: m.id, userId: u.id };
    }
  });

  // ───────── Bond ─────────

  it('bond: stated on the drive, carried to the offer, and must be confirmed as shown before accepting', async () => {
    const base = { companyId: company, title: 'Engineer', description: 'A role for testing the bond details.', stages: [{ name: 'Interview' }] };
    expect((await post('/drives', { ...base, bondMonths: 0, bondAmount: 50_000 })).status).toBe(400);
    const drive = (await post('/drives', { ...base, bondMonths: 24, bondAmount: 200_000, bondDocuments: 'Degree certificate' })).body.id as string;
    // A partial edit can't create the contradiction either.
    expect((await patch(`/drives/${drive}`, { bondMonths: 0 })).status).toBe(400);
    await prisma.placementDrive.update({ where: { id: drive }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    expect((await get(`/opportunities/${drive}`, s.Asha!.token)).body).toMatchObject({ bondMonths: 24, bondAmount: 200_000, bondDocuments: 'Degree certificate' });
    await prisma.driveApplication.create({ data: { organizationId: org, driveId: drive, membershipId: s.Asha!.id, status: 'SELECTED', eligibilitySnapshot: {} } });
    const offer = await post('/offers', { membershipId: s.Asha!.id, driveId: drive, title: 'Engineer', ctcLpa: 8 });
    expect(offer.status, JSON.stringify(offer.body)).toBe(201);
    const id = offer.body.id as string;
    const mine = async () => (await get('/my-offers', s.Asha!.token)).body.items.find((o: { id: string }) => o.id === id);
    const first = await mine();
    expect(first).toMatchObject({ bondMonths: 24, bondAmount: 200_000 });
    const answer = (body: object) => post(`/my-offers/${id}/respond`, body, s.Asha!.token);
    expect((await answer({ decision: 'ACCEPT' })).status).toBe(409);
    // The office changes the terms after the student opened the page: the old confirmation no longer counts.
    expect((await patch(`/offers/${id}`, { bondMonths: 36 })).status).toBe(200);
    expect(await told(s.Asha!.userId, 'offer.bond_changed')).toBe(1);
    expect((await answer({ decision: 'ACCEPT', bondKey: first.bondKey })).status).toBe(409);
    expect((await answer({ decision: 'ACCEPT', bondKey: (await mine()).bondKey })).status).toBe(200);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'offer.accepted', entityId: id } });
    expect(log.metadata).toMatchObject({ bondAccepted: { bondMonths: 36, bondAmount: 200_000 } });
  });

  it('bond: "no bond" and "not stated" need no confirmation', async () => {
    for (const bondMonths of [0, null]) {
      const o = await prisma.offer.create({ data: { organizationId: org, membershipId: s.Bala!.id, companyId: company, title: 'Intern', kind: 'INTERNSHIP', bondMonths } });
      expect((await post(`/my-offers/${o.id}/respond`, { decision: 'ACCEPT' }, s.Bala!.token)).status).toBe(200);
    }
  });

  // ───────── Off-campus offers ─────────

  const report = { companyName: 'Zenith Labs', title: 'Analyst', kind: 'JOB', ctcLpa: 9, bondMonths: 12, bondAmount: 100_000 };

  it('reported offer: private until checked, needs a letter, and only the right staff see it', async () => {
    expect((await post('/my-offer-reports', { ...report, ctcLpa: null }, s.Mani!.token)).status).toBe(400);
    expect((await post('/my-offer-reports', report)).status).toBe(403);
    const id = (await post('/my-offer-reports', report, s.Bala!.token)).body.id as string;
    expect((await get('/offer-reports')).body.total).toBe(0); // no letter yet
    expect((await letter(id, s.Bala!.token, Buffer.from('not a pdf'))).status).toBe(400);
    expect((await letter(id, s.Asha!.token, PDF('x'))).status).toBe(404);
    expect((await letter(id, s.Bala!.token, PDF('one'))).status).toBe(204);
    expect(await told(adminId, 'offer.reported')).toBe(1);
    const row = (await get('/offer-reports')).body.items[0];
    expect(row).toMatchObject({ companyName: 'Zenith Labs', student: { name: 'Bala Kumar' }, matches: [] });
    expect((await get('/offer-reports', noCompany)).body.total).toBe(1);
    for (const t of [hod, cseCoord, s.Asha!.token]) expect((await get('/offer-reports', t)).status).toBe(403);
    expect((await get('/offer-reports', rival)).status).toBe(404);
    const file = (t: string) => get(`/files/${row.letterFileId}/download`, t);
    expect((await file(admin)).status).toBe(200);
    expect((await file(s.Bala!.token)).status).toBe(200);
    for (const t of [s.Asha!.token, hod, meCoord]) expect((await file(t)).status).toBe(404);
    // Nothing counts before approval.
    expect(await prisma.offer.count({ where: { membershipId: s.Bala!.id, title: 'Analyst' } })).toBe(0);
  });

  it('reported offer: approving uses what was read, adds the company once, and leaves accepting to the student', async () => {
    const seenFirst = (await get('/offer-reports')).body.items[0];
    const review = (body: object, t = admin) => post(`/offer-reports/${seenFirst.id}/review`, body, t);
    expect((await review({ decision: 'REJECT', seen: seenFirst.updatedAt })).status).toBe(400);
    expect((await review({ decision: 'REJECT', seen: seenFirst.updatedAt, note: 'The letter has no date' })).status).toBe(200);
    expect((await get('/my-offer-reports', s.Bala!.token)).body.items[0]).toMatchObject({ status: 'REJECTED', reviewNote: 'The letter has no date' });
    expect((await letter(seenFirst.id, s.Bala!.token, PDF('two'))).status).toBe(204);
    expect(await prisma.fileAsset.count({ where: { id: seenFirst.letterFileId } })).toBe(0);
    expect((await review({ decision: 'APPROVE', seen: seenFirst.updatedAt })).status).toBe(409); // read the older version
    const seen = (await get('/offer-reports')).body.items[0].updatedAt as string;
    expect((await review({ decision: 'APPROVE', seen }, noCompany)).status).toBe(403);
    const both = await Promise.all([review({ decision: 'APPROVE', seen }), review({ decision: 'APPROVE', seen })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.company.count({ where: { organizationId: org, name: 'Zenith Labs' } })).toBe(1);
    const offers = await prisma.offer.findMany({ where: { membershipId: s.Bala!.id, title: 'Analyst' } });
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ isOffCampus: true, status: 'EXTENDED', replyBy: null, bondMonths: 12, ctcLpa: 9 });
    expect((await get(`/files/${offers[0]!.offerLetterFileId}/download`, s.Bala!.token)).status).toBe(200);
    expect((await get('/my-offer-reports', s.Bala!.token)).body.items).toEqual([]);
    expect((await api().delete(url(`/my-offer-reports/${seenFirst.id}`)).set(bearer(s.Bala!.token))).status).toBe(409);
  });

  it('reported offer: matches a company already on the list, and removing it deletes the letter', async () => {
    const id = (await post('/my-offer-reports', { ...report, companyName: 'ACME' }, s.Asha!.token)).body.id as string;
    await letter(id, s.Asha!.token, PDF('three'));
    const row = (await get('/offer-reports')).body.items[0];
    expect(row.matches).toEqual([{ id: company, name: 'Acme Pvt Ltd', exact: true }]);
    expect(row.holds[0]).toMatchObject({ company: 'Acme Pvt Ltd', status: 'ACCEPTED' });
    // The clerk can't add companies, but this one exists.
    expect((await post(`/offer-reports/${id}/review`, { decision: 'APPROVE', seen: row.updatedAt }, noCompany)).status).toBe(200);
    expect(await prisma.company.count({ where: { organizationId: org, normalizedName: 'acme' } })).toBe(1);
    const second = (await post('/my-offer-reports', report, s.Mani!.token)).body.id as string;
    await letter(second, s.Mani!.token, PDF('four'));
    const file = (await prisma.offerReport.findUniqueOrThrow({ where: { id: second } })).letterFileId!;
    expect((await api().delete(url(`/my-offer-reports/${second}`)).set(bearer(s.Mani!.token))).status).toBe(204);
    expect(await prisma.fileAsset.count({ where: { id: file } })).toBe(0);
  });

  // ───────── Questions ─────────

  it('question: reaches only staff who cover the student, and stays between them', async () => {
    const drive = (await prisma.placementDrive.findFirstOrThrow({ where: { organizationId: org } })).id;
    const draft = (await prisma.placementDrive.create({ data: { organizationId: org, companyId: company, title: 'Secret', description: 'x' } })).id;
    expect((await post('/office-questions', { body: 'Is this one open?', driveId: draft }, s.Asha!.token)).status).toBe(400);
    expect((await post('/office-questions', { body: 'Can staff ask?' })).status).toBe(403);
    const r = await post('/office-questions', { body: 'Is the bond negotiable for Asha?', driveId: drive }, s.Asha!.token);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.id as string;
    expect(await told(cseCoordId, 'question.asked')).toBe(1);
    expect(await told(meCoordId, 'question.asked')).toBe(0);
    expect((await get('/office-questions?view=waiting', cseCoord)).body).toMatchObject({ total: 1, waiting: 1 });
    expect((await get('/office-questions?view=waiting', meCoord)).body.total).toBe(0);
    for (const t of [meCoord, hod, s.Bala!.token, rival]) expect((await get(`/office-questions/${id}`, t)).status).toBe(404);
    for (const t of [meCoord, s.Bala!.token]) expect((await post(`/office-questions/${id}/messages`, { body: 'Hello' }, t)).status).toBe(404);
    expect((await get('/office-questions?view=waiting', s.Bala!.token)).status).toBe(403);
    expect((await get('/office-questions', hod)).status).toBe(403);

    expect((await post(`/office-questions/${id}/messages`, { body: 'No, it is fixed at two years.' }, cseCoord)).status).toBe(204);
    expect(await told(s.Asha!.userId, 'question.answered')).toBe(1);
    const seen = (await get(`/office-questions/${id}`, s.Asha!.token)).body;
    expect(seen).toMatchObject({ status: 'ANSWERED', office: false });
    expect(seen.messages.map((m: { fromOffice: boolean }) => m.fromOffice)).toEqual([false, true]);
    // A follow-up goes back to the person who answered, not to everyone again.
    expect((await post(`/office-questions/${id}/messages`, { body: 'Thanks. And the penalty?' }, s.Asha!.token)).status).toBe(204);
    expect([await told(cseCoordId, 'question.followup'), await told(adminId, 'question.followup')]).toEqual([1, 0]);
    expect((await get(`/office-questions/${id}`)).body.status).toBe('WAITING');
  });

  it('question: publishing shares the office’s wording, never the student', async () => {
    const id = (await get('/office-questions?view=mine', s.Asha!.token)).body.items[0].id as string;
    const text = { question: 'Is the bond for this role negotiable?', answer: 'No. It is two years for everyone.' };
    expect((await put(`/office-questions/${id}/published`, text, s.Asha!.token)).status).toBe(403);
    expect((await put(`/office-questions/${id}/published`, { ...text, question: 'Asha Kumar asked about the bond' }, cseCoord)).status).toBe(400);
    expect((await put(`/office-questions/${id}/published`, text, cseCoord)).status).toBe(204);
    const common = await get('/office-questions', s.Mani!.token);
    expect(common.body.items[0]).toMatchObject({ ...text, key: null });
    expect(JSON.stringify(common.body)).not.toMatch(new RegExp(`${id}|Asha|penalty|${s.Asha!.id}`));
    expect((await api().delete(url(`/office-questions/${id}/published`)).set(bearer(cseCoord))).status).toBe(204);
    expect((await get('/office-questions', s.Mani!.token)).body.total).toBe(0);
    expect((await post(`/office-questions/${id}/close`, {}, s.Asha!.token)).status).toBe(204);
    expect((await get('/office-questions?view=closed', cseCoord)).body.total).toBe(1);
  });

  it('a person’s download includes both, and a limit stops flooding', async () => {
    const d = await exportData(s.Asha!.userId);
    expect(d.offerReports).toHaveLength(1);
    expect(d.officeQuestions[0]!.messages).toHaveLength(3);
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await post('/office-questions', { body: `Question number ${i}` }, s.Mani!.token)).status);
    expect(codes).toEqual([...Array(10).fill(201), 409]);
  });
});
