import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { normSkill, skillFit } from '../src/modules/placements/fit.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe('skill fit logic', () => {
  it('matches case-insensitively and through common aliases, and reports gaps', () => {
    const f = skillFit(['Node.js', 'PostgreSQL', 'Docker', 'Kubernetes'], ['nodejs', 'Postgres', 'Docker']);
    expect(f).toMatchObject({ percent: 75, level: 'STRONG', matched: ['Node.js', 'PostgreSQL', 'Docker'], missing: ['Kubernetes'] });
    expect(normSkill('  React.JS ')).toBe('react');
  });
  it('has no score when the drive lists no skills, and ignores duplicates', () => {
    expect(skillFit([], ['x'])).toBeNull();
    expect(skillFit(['SQL', 'sql'], [])).toMatchObject({ percent: 0, level: 'LOW', missing: ['SQL'] });
  });
  it('levels: partial between 40 and 74', () => {
    expect(skillFit(['a', 'b'], ['a'])!.level).toBe('PARTIAL');
  });
});

describe.skipIf(!hasDb)('opportunity skill fit API', () => {
  let org: { id: string }, otherOrg: { id: string };
  let stu: string, staffTok: string, otherStu: string;
  let driveId: string, noSkillDrive: string, draftId: string;
  const base = () => `/api/orgs/${org.id}`;

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Fit College');
    otherOrg = await createOrg('Other Fit College');
    const cse = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'CS' } });
    const ece = await prisma.department.create({ data: { organizationId: org.id, code: 'ECE', name: 'EC' } });
    const u = await createUser();
    const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId: cse.id });
    const prof = await prisma.studentProfile.create({ data: { organizationId: org.id, membershipId: m.id, userId: u.id } });
    await prisma.studentSkill.createMany({ data: [{ profileId: prof.id, name: 'Node.js' }, { profileId: prof.id, name: 'Docker' }] });
    stu = await login(u.email);
    const t = await createUser();
    await addMember(org.id, t.id, [{ key: 'TRAINING_COORDINATOR' }]);
    staffTok = await login(t.email);
    const o = await createUser();
    await addMember(otherOrg.id, o.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI' });
    otherStu = await login(o.email);

    const company = await prisma.company.create({ data: { organizationId: org.id, name: 'Fitco', normalizedName: 'fitco' } });
    const mk = (title: string, requiredSkills: string[], status = 'PUBLISHED') =>
      prisma.placementDrive.create({ data: { organizationId: org.id, companyId: company.id, title, description: 'd', requiredSkills, status, publishedAt: new Date() } });
    driveId = (await mk('Backend Engineer', ['nodejs', 'SQL', 'Kubernetes', 'Docker'])).id;
    noSkillDrive = (await mk('Generalist', [])).id;
    draftId = (await mk('Hidden', ['SQL'], 'DRAFT')).id;

    const lp = (title: string, category: string, extra: object = {}) =>
      prisma.learningPath.create({ data: { organizationId: org.id, title, category, status: 'PUBLISHED', createdById: m.id, ...extra } });
    await lp('SQL for beginners', 'Databases');
    await lp('Kubernetes in a week', 'DevOps', { departmentIds: [ece.id] }); // not in this student's audience
    await prisma.learningPath.create({ data: { organizationId: org.id, title: 'SQL drafts', category: 'Databases', status: 'DRAFT', createdById: m.id } });
  });

  it('lists a fit on each open opportunity', async () => {
    const r = await api().get(`${base()}/opportunities?tab=open`).set(bearer(stu));
    expect(r.status).toBe(200);
    const d = r.body.items.find((x: { id: string }) => x.id === driveId);
    expect(d.fit).toMatchObject({ percent: 50, level: 'PARTIAL', matched: ['nodejs', 'Docker'], missing: ['SQL', 'Kubernetes'] });
    expect(r.body.items.find((x: { id: string }) => x.id === noSkillDrive).fit).toBeNull();
    expect(r.body.items.some((x: { id: string }) => x.id === draftId)).toBe(false);
  });

  it('gap analysis suggests only published programmes inside the student\'s audience', async () => {
    const r = await api().get(`${base()}/opportunities/${driveId}/fit`).set(bearer(stu));
    expect(r.status).toBe(200);
    const sql = r.body.gaps.find((g: { skill: string }) => g.skill === 'SQL');
    expect(sql.programmes.map((p: { title: string }) => p.title)).toEqual(['SQL for beginners']);
    const k8s = r.body.gaps.find((g: { skill: string }) => g.skill === 'Kubernetes');
    expect(k8s.programmes).toEqual([]); // the only match is restricted to another department
    expect(r.body.note).toMatch(/not an eligibility check/);
  });

  it('flags a missing skill that the latest résumé review found but the profile lacks', async () => {
    const prof = await prisma.studentProfile.findFirstOrThrow({ where: { organizationId: org.id } });
    const file = await prisma.fileAsset.create({ data: { organizationId: org.id, ownerUserId: prof.userId, purpose: 'RESUME', originalName: 'r.pdf', mimeType: 'application/pdf', sizeBytes: 1, storageKey: 'resume/2026/12/fitkey', sha256: 'x', provider: 'local' } as never });
    const resume = await prisma.resume.create({ data: { profileId: prof.id, fileId: file.id, version: 1 } });
    await prisma.resumeAnalysis.create({ data: { organizationId: org.id, resumeId: resume.id, requestedById: 'm', score: 70, textChars: 100, result: { skills: [{ name: 'SQL', category: 'TECHNICAL' }] } } });
    const r = await api().get(`${base()}/opportunities/${driveId}/fit`).set(bearer(stu));
    expect(r.body.gaps.find((g: { skill: string }) => g.skill === 'SQL').onResumeNotProfile).toBe(true);
    expect(r.body.gaps.find((g: { skill: string }) => g.skill === 'Kubernetes').onResumeNotProfile).toBe(false);
  });

  it('says so honestly when the drive lists no skills', async () => {
    const r = await api().get(`${base()}/opportunities/${noSkillDrive}/fit`).set(bearer(stu));
    expect(r.body.fit).toBeNull();
    expect(r.body.note).toMatch(/nothing to compare/);
  });

  it('is student-only, hides draft drives, and respects organisation boundaries', async () => {
    expect((await api().get(`${base()}/opportunities/${driveId}/fit`).set(bearer(staffTok))).status).toBeGreaterThanOrEqual(403);
    expect((await api().get(`${base()}/opportunities/${draftId}/fit`).set(bearer(stu))).status).toBe(404);
    expect((await api().get(`${base()}/opportunities/${driveId}/fit`).set(bearer(otherStu))).status).toBe(404);
  });
});
