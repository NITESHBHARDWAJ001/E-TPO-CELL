import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { jobs } from '../src/services/jobs/index.js';
import { sandbox, setSandboxForTests, type CodeSandbox } from '../src/services/sandbox/index.js';
import { CODE_JOB, evaluateCodingAnswer } from '../src/modules/assessments/assessments.service.js';
import { addMember, api, bearer, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

describe.skipIf(!hasDb)('Phase 4: programmes, tasks, delegation, reviews, assessments', () => {
  let org: { id: string };
  let cse: { id: string }, me: { id: string };
  let trainer: string, faculty: string, coordinator: string, hodMe: string, tpo: string, otherAdmin: string;
  let facultyM: string, coordinatorM: string, tpoM: string;
  const S: Record<string, { token: string; membershipId: string }> = {};
  const base = () => `/api/orgs/${org.id}`;
  const originalSandbox = sandbox;

  async function staff(roleKey: string, scope?: { scopeType: 'DEPARTMENT'; departmentIds: string[] }) {
    const u = await createUser();
    const m = await addMember(org.id, u.id, [{ key: roleKey, ...scope }]);
    return { token: await login(u.email), membershipId: m.id };
  }
  async function student(key: string, departmentId: string) {
    const u = await createUser({ fullName: `Student ${key}` });
    const m = await addMember(org.id, u.id, [{ key: 'STUDENT', scopeType: 'OWN' }], { userType: 'STUDENT_ALUMNI', departmentId });
    S[key] = { token: await login(u.email), membershipId: m.id };
  }

  beforeAll(async () => {
    await resetDb();
    org = await createOrg('Phase Four College');
    const other = await createOrg('Another College');
    cse = await prisma.department.create({ data: { organizationId: org.id, code: 'CSE', name: 'Computer Science' } });
    me = await prisma.department.create({ data: { organizationId: org.id, code: 'ME', name: 'Mechanical' } });
    trainer = (await staff('TRAINING_COORDINATOR')).token;
    const f = await staff('FACULTY_COORDINATOR', { scopeType: 'DEPARTMENT', departmentIds: [cse.id] });
    faculty = f.token;
    facultyM = f.membershipId;
    const c = await staff('PLACEMENT_COORDINATOR', { scopeType: 'DEPARTMENT', departmentIds: [cse.id] });
    coordinator = c.token;
    coordinatorM = c.membershipId;
    hodMe = (await staff('DEPARTMENT_HOD', { scopeType: 'DEPARTMENT', departmentIds: [me.id] })).token;
    const t = await staff('TPO_OFFICER');
    tpo = t.token;
    tpoM = t.membershipId;
    const o = await createUser();
    await addMember(other.id, o.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    otherAdmin = await login(o.email);
    await student('top', cse.id);
    await student('peer', cse.id);
    await student('mech', me.id);
  });

  afterAll(() => setSandboxForTests(originalSandbox));

  // ───────────────────────── Programmes & milestones ─────────────────────────
  let pathId: string, item1: string, item2: string, ms1: string, ms2: string;

  it('programmes: publish needs content; audience limits who sees it', async () => {
    const p = await api().post(`${base()}/learning/paths`).set(bearer(trainer)).send({ kind: 'COURSE', title: 'Aptitude foundations', category: 'aptitude', level: 'BEGINNER', departmentIds: [cse.id] });
    expect(p.status).toBe(201);
    pathId = p.body.id;
    expect(p.body.category).toBe('APTITUDE');
    expect((await api().post(`${base()}/learning/paths/${pathId}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(409);

    const mod = await api().post(`${base()}/learning/paths/${pathId}/modules`).set(bearer(trainer)).send({ title: 'Numbers' });
    expect(mod.status).toBe(201);
    const i1 = await api().post(`${base()}/learning/paths/${pathId}/modules/${mod.body.id}/items`).set(bearer(trainer)).send({ kind: 'NOTE', title: 'Percentages', body: 'Read this first.' });
    const i2 = await api().post(`${base()}/learning/paths/${pathId}/modules/${mod.body.id}/items`).set(bearer(trainer)).send({ kind: 'LINK', title: 'Practice set', url: 'https://example.com/practice' });
    expect(i1.status).toBe(201);
    item1 = i1.body.id;
    item2 = i2.body.id;
    // javascript: links are rejected
    expect((await api().post(`${base()}/learning/paths/${pathId}/modules/${mod.body.id}/items`).set(bearer(trainer)).send({ kind: 'LINK', title: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
    // A milestone may only require items of this programme
    expect((await api().post(`${base()}/learning/paths/${pathId}/milestones`).set(bearer(trainer)).send({ title: 'Bad', requiredItemIds: ['cxxxxxxxxxxxxxxxxxxxxxxxx'] })).status).toBe(400);
    ms1 = (await api().post(`${base()}/learning/paths/${pathId}/milestones`).set(bearer(trainer)).send({ title: 'Basics done', requiredItemIds: [item1, item2] })).body.id;
    ms2 = (await api().post(`${base()}/learning/paths/${pathId}/milestones`).set(bearer(trainer)).send({ title: 'Mini project', requiredItemIds: [item1], submissionRequired: true, submissionInstructions: 'Share your notes' })).body.id;

    // Only the creator / org-wide managers edit; a department-scoped faculty member can't
    expect((await api().patch(`${base()}/learning/paths/${pathId}`).set(bearer(faculty)).send({ title: 'Hijack' })).status).toBe(403);
    expect((await api().post(`${base()}/learning/paths/${pathId}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(200);

    expect((await api().get(`${base()}/learning/paths/${pathId}`).set(bearer(S.mech!.token))).status).toBe(404);
    const seen = await api().get(`${base()}/learning/paths`).set(bearer(S.top!.token));
    expect(seen.body.items.map((x: { id: string }) => x.id)).toContain(pathId);
    expect((await api().get(`${base()}/learning/paths/${pathId}`).set(bearer(otherAdmin))).status).toBe(404);
  });

  it('progress: activity milestones complete automatically, submission milestones need approval', async () => {
    const tok = S.top!.token;
    expect((await api().post(`${base()}/learning/paths/${pathId}/items/${item1}/complete`).set(bearer(tok))).status).toBe(404); // not enrolled yet
    expect((await api().post(`${base()}/learning/paths/${pathId}/enroll`).set(bearer(tok))).status).toBe(204);
    expect((await api().post(`${base()}/learning/paths/${pathId}/milestones/${ms2}/submit`).set(bearer(tok)).send({ text: 'Too early' })).status).toBe(409);
    await api().post(`${base()}/learning/paths/${pathId}/items/${item1}/complete`).set(bearer(tok));
    await api().post(`${base()}/learning/paths/${pathId}/items/${item2}/complete`).set(bearer(tok));
    let view = await api().get(`${base()}/learning/paths/${pathId}`).set(bearer(tok));
    expect(view.body.enrollment.progress).toBe(100);
    expect(view.body.milestones.find((m: { id: string }) => m.id === ms1).mine.status).toBe('COMPLETED');
    expect(view.body.enrollment.completedAt).toBeNull(); // the project milestone is still open

    const sub = await api().post(`${base()}/learning/paths/${pathId}/milestones/${ms2}/submit`).set(bearer(tok)).send({ text: 'My notes', linkUrl: 'https://example.com/notes' });
    expect(sub.status).toBe(201);
    expect((await api().post(`${base()}/learning/paths/${pathId}/milestones/${ms2}/submit`).set(bearer(tok)).send({ text: 'Again' })).status).toBe(409);

    // A reviewer whose scope doesn't cover the student can't see or review it
    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(hodMe)).send({ decision: 'APPROVED' })).status).toBe(404);
    const queue = await api().get(`${base()}/learning/reviews?kind=MILESTONE`).set(bearer(faculty));
    expect(queue.body.items.map((x: { id: string }) => x.id)).toContain(sub.body.id);
    expect((await api().get(`${base()}/learning/reviews`).set(bearer(hodMe))).body.total).toBe(0);

    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(faculty)).send({ decision: 'CHANGES_REQUESTED' })).status).toBe(400);
    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(faculty)).send({ decision: 'CHANGES_REQUESTED', feedback: 'Add worked examples' })).status).toBe(204);
    const v2 = await api().post(`${base()}/learning/paths/${pathId}/milestones/${ms2}/submit`).set(bearer(tok)).send({ text: 'Notes with examples' });
    expect(v2.body.version).toBe(2);
    // The superseded version can't be reviewed
    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(faculty)).send({ decision: 'APPROVED' })).status).toBe(409);
    expect((await api().post(`${base()}/learning/submissions/${v2.body.id}/review`).set(bearer(faculty)).send({ decision: 'APPROVED', score: 9 })).status).toBe(204);
    view = await api().get(`${base()}/learning/paths/${pathId}`).set(bearer(tok));
    expect(view.body.milestones.find((m: { id: string }) => m.id === ms2).mine.status).toBe('COMPLETED');
    expect(view.body.enrollment.completedAt).not.toBeNull();

    const dash = await api().get(`${base()}/learning/dashboard`).set(bearer(tok));
    expect(dash.status).toBe(200);
    expect(dash.body.enrollments[0].progress).toBe(100);
    expect(dash.body.completedMilestones.length).toBe(2);
  });

  // ───────────────────────── Tasks, scope and delegation ─────────────────────────
  let taskId: string;

  it('assignment targets are intersected with the assigner’s scope', async () => {
    const t = await api().post(`${base()}/learning/tasks`).set(bearer(faculty)).send({ title: 'Resume draft', completionMode: 'SUBMISSION', dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), targets: [{ type: 'DEPARTMENT', refIds: [cse.id, me.id] }] });
    expect(t.status).toBe(201);
    taskId = t.body.id;
    expect(t.body.assigned).toBe(2); // only the two CSE students, not the ME student
    expect((await api().post(`${base()}/learning/tasks/${taskId}/assign`).set(bearer(faculty)).send({ type: 'INDIVIDUAL', refIds: [S.mech!.membershipId] })).status).toBe(403);
    const again = await api().post(`${base()}/learning/tasks/${taskId}/assign`).set(bearer(faculty)).send({ type: 'INDIVIDUAL', refIds: [S.top!.membershipId] });
    expect(again.body).toMatchObject({ matched: 1, added: 0, alreadyAssigned: 1 });
    // Students and uninvolved staff can't open the staff view
    expect((await api().get(`${base()}/learning/tasks/${taskId}`).set(bearer(S.top!.token))).status).toBe(403);
    expect((await api().get(`${base()}/learning/tasks/${taskId}`).set(bearer(hodMe))).status).toBe(404);
  });

  it('a refused assignment on create leaves no half-created task behind', async () => {
    const r = await api().post(`${base()}/learning/tasks`).set(bearer(faculty)).send({ title: 'Orphan check', completionMode: 'MARK_DONE', targets: [{ type: 'INDIVIDUAL', refIds: [S.mech!.membershipId] }] });
    expect(r.status).toBe(403);
    expect(await prisma.task.count({ where: { title: 'Orphan check' } })).toBe(0);
  });

  it('delegation: real permissions are checked; no re-delegation unless allowed; revoke removes the chain', async () => {
    expect((await api().post(`${base()}/learning/tasks/${taskId}/delegations`).set(bearer(faculty)).send({ toMembershipId: S.peer!.membershipId })).status).toBe(400);
    expect((await api().post(`${base()}/learning/tasks/${taskId}/delegations`).set(bearer(faculty)).send({ toMembershipId: tpoM })).status).toBe(400); // TPO officer can't assign tasks
    const d = await api().post(`${base()}/learning/tasks/${taskId}/delegations`).set(bearer(faculty)).send({ toMembershipId: coordinatorM, canRedelegate: false, note: 'Please chase CSE' });
    expect(d.status).toBe(201);
    const view = await api().get(`${base()}/learning/tasks/${taskId}`).set(bearer(coordinator));
    expect(view.status).toBe(200);
    expect(view.body.permissions.canDelegate).toBe(false);
    expect((await api().post(`${base()}/learning/tasks/${taskId}/delegations`).set(bearer(coordinator)).send({ toMembershipId: facultyM })).status).toBe(403);
    // The delegate can't edit the task itself
    expect((await api().patch(`${base()}/learning/tasks/${taskId}`).set(bearer(coordinator)).send({ title: 'Changed' })).status).toBe(403);

    // Chain: trainer → faculty (may re-delegate) → coordinator; revoking faculty removes coordinator too
    const t2 = await api().post(`${base()}/learning/tasks`).set(bearer(trainer)).send({ title: 'Mock test prep', completionMode: 'MARK_DONE' });
    const d1 = await api().post(`${base()}/learning/tasks/${t2.body.id}/delegations`).set(bearer(trainer)).send({ toMembershipId: facultyM, canRedelegate: true });
    expect(d1.status).toBe(201);
    expect((await api().post(`${base()}/learning/tasks/${t2.body.id}/delegations`).set(bearer(faculty)).send({ toMembershipId: coordinatorM })).status).toBe(201);
    expect((await api().get(`${base()}/learning/tasks/${t2.body.id}`).set(bearer(coordinator))).status).toBe(200);
    expect((await api().delete(`${base()}/learning/tasks/${t2.body.id}/delegations/${d1.body.id}`).set(bearer(trainer))).status).toBe(204);
    expect((await api().get(`${base()}/learning/tasks/${t2.body.id}`).set(bearer(coordinator))).status).toBe(404);
    expect((await api().get(`${base()}/learning/tasks/${t2.body.id}`).set(bearer(faculty))).status).toBe(404);
  });

  it('task submissions: one open version at a time, review completes it', async () => {
    const mine = await api().get(`${base()}/learning/tasks/mine`).set(bearer(S.top!.token));
    const a = mine.body.find((x: { task: { id: string } }) => x.task.id === taskId);
    expect(a.status).toBe('ASSIGNED');
    expect((await api().get(`${base()}/learning/tasks/mine/${a.id}`).set(bearer(S.peer!.token))).status).toBe(404); // another student's assignment
    expect((await api().post(`${base()}/learning/tasks/mine/${a.id}/done`).set(bearer(S.top!.token))).status).toBe(400); // submission-mode task
    const sub = await api().post(`${base()}/learning/tasks/mine/${a.id}/submit`).set(bearer(S.top!.token)).send({ linkUrl: 'https://example.com/resume' });
    expect(sub.status).toBe(201);
    expect((await api().post(`${base()}/learning/tasks/mine/${a.id}/submit`).set(bearer(S.top!.token)).send({ text: 'v2' })).status).toBe(409);
    // The delegate reviews it
    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(coordinator)).send({ decision: 'APPROVED' })).status).toBe(403); // coordinator role lacks task.review
    expect((await api().post(`${base()}/learning/submissions/${sub.body.id}/review`).set(bearer(faculty)).send({ decision: 'APPROVED' })).status).toBe(204);
    const done = await api().get(`${base()}/learning/tasks/mine/${a.id}`).set(bearer(S.top!.token));
    expect(done.body.status).toBe('COMPLETED');
    const counts = await api().get(`${base()}/learning/tasks/${taskId}`).set(bearer(faculty));
    expect(counts.body.statusCounts).toMatchObject({ COMPLETED: 1, ASSIGNED: 1 });
  });

  // ───────────────────────── Question bank & assessments ─────────────────────────
  const Q: Record<string, string> = {};
  let assessmentId: string;

  it('question bank: answers are stored server-side and locked once answered', async () => {
    const mk = (body: object) => api().post(`${base()}/questions`).set(bearer(trainer)).send({ category: 'aptitude', ...body });
    const single = await mk({ type: 'MCQ_SINGLE', prompt: 'Pick A', options: [{ text: 'A', correct: true }, { text: 'B', correct: false }], marks: 2, negativeMarks: 0.5, explanation: 'Because A' });
    expect(single.status).toBe(201);
    Q.single = single.body.id;
    expect((await mk({ type: 'MCQ_SINGLE', prompt: 'Two right', options: [{ text: 'A', correct: true }, { text: 'B', correct: true }] })).status).toBe(400);
    Q.multi = (await mk({ type: 'MCQ_MULTI', prompt: 'Pick X and Y', options: [{ text: 'X', correct: true }, { text: 'Y', correct: true }, { text: 'Z', correct: false }], marks: 2 })).body.id;
    Q.num = (await mk({ type: 'NUMERIC', prompt: 'Value of pi to 2 dp', numeric: { value: 3.14, tolerance: 0.01 } })).body.id;
    Q.text = (await mk({ type: 'SHORT_TEXT', prompt: 'Explain recursion', marks: 2 })).body.id;
    Q.code = (await mk({ type: 'CODING', category: 'programming', prompt: 'Add two numbers', marks: 3, coding: { languages: ['python'], starterCode: { python: 'a,b=map(int,input().split())' }, testCases: [{ input: '1 2', expectedOutput: '3' }, { input: '5 5', expectedOutput: 'SECRET_10', hidden: true }] } })).body.id;
    expect(Object.values(Q).every(Boolean)).toBe(true);
    // Students can't use the bank
    expect((await api().get(`${base()}/questions`).set(bearer(S.top!.token))).status).toBe(403);
  });

  it('assessments: publish rules, audience, no answer leakage while attempting', async () => {
    const a = await api().post(`${base()}/assessments`).set(bearer(trainer)).send({ title: 'Placement readiness test', kind: 'TIMED_TEST', durationMinutes: 30, maxAttempts: 1, passPercent: 50, departmentIds: [cse.id], showAnswers: true });
    expect(a.status).toBe(201);
    assessmentId = a.body.id;
    expect((await api().post(`${base()}/assessments/${assessmentId}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(409);
    const qs = await api().put(`${base()}/assessments/${assessmentId}/questions`).set(bearer(trainer)).send({ questions: [Q.single, Q.multi, Q.num, Q.text, Q.code].map((questionId) => ({ questionId })) });
    expect(qs.status).toBe(200);
    expect(qs.body.questions.length).toBe(5);
    // Draft is invisible to students
    expect((await api().get(`${base()}/assessments/${assessmentId}`).set(bearer(S.top!.token))).status).toBe(404);
    expect((await api().post(`${base()}/assessments/${assessmentId}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(200);

    expect((await api().post(`${base()}/assessments/${assessmentId}/attempts`).set(bearer(S.mech!.token))).status).toBe(404); // outside the audience
    expect((await api().get(`${base()}/assessments/${assessmentId}`).set(bearer(otherAdmin))).status).toBe(404);

    const start = await api().post(`${base()}/assessments/${assessmentId}/attempts`).set(bearer(S.top!.token));
    expect(start.status).toBe(201);
    const again = await api().post(`${base()}/assessments/${assessmentId}/attempts`).set(bearer(S.top!.token));
    expect(again.body).toEqual({ id: start.body.id, resumed: true });

    const view = await api().get(`${base()}/assessments/${assessmentId}/attempts/${start.body.id}`).set(bearer(S.top!.token));
    expect(view.status).toBe(200);
    const raw = JSON.stringify(view.body);
    expect(raw).not.toContain('SECRET_10');
    expect(raw).not.toContain('Because A');
    expect(raw).not.toContain('correct');
    expect(raw).not.toContain('optionIds');
    expect(raw).not.toContain('"answer"');
    const code = view.body.questions.find((q: { id: string }) => q.id === Q.code);
    expect(code.coding.examples).toEqual([{ input: '1 2', expectedOutput: '3' }]);
    expect(code.coding.hiddenCases).toBe(1);
    // Another student can't open this attempt
    expect((await api().get(`${base()}/assessments/${assessmentId}/attempts/${start.body.id}`).set(bearer(S.peer!.token))).status).toBe(404);
  });

  let attemptId: string;

  it('attempt grading: negative marks, auto + manual grading, attempt limit, task completion', async () => {
    // An ASSESSMENT-mode task completes when the student passes
    const task = await api().post(`${base()}/learning/tasks`).set(bearer(trainer)).send({ title: 'Take the readiness test', completionMode: 'ASSESSMENT', assessmentId, passPercent: 60, targets: [{ type: 'INDIVIDUAL', refIds: [S.top!.membershipId] }] });
    expect(task.status).toBe(201);

    const tok = S.top!.token;
    attemptId = (await api().post(`${base()}/assessments/${assessmentId}/attempts`).set(bearer(tok))).body.id;
    const paper = (await api().get(`${base()}/assessments/${assessmentId}/attempts/${attemptId}`).set(bearer(tok))).body.questions as { id: string; options?: { id: string; text: string }[] }[];
    const opt = (qid: string, text: string) => paper.find((q) => q.id === qid)!.options!.find((o) => o.text === text)!.id;
    const put = (qid: string, response: unknown) => api().put(`${base()}/assessments/${assessmentId}/attempts/${attemptId}/answers/${qid}`).set(bearer(tok)).send({ response });

    expect((await put(Q.single!, { optionIds: ['nope'] })).status).toBe(400);
    expect((await put(Q.single!, { optionIds: [opt(Q.single!, 'A'), opt(Q.single!, 'B')] })).status).toBe(400);
    expect((await put(Q.code!, { language: 'ruby', code: 'puts 1' })).status).toBe(400);
    expect((await put(Q.single!, { optionIds: [opt(Q.single!, 'B')] })).status).toBe(200); // wrong: -0.5
    expect((await put(Q.multi!, { optionIds: [opt(Q.multi!, 'Y'), opt(Q.multi!, 'X')] })).status).toBe(200); // +2
    expect((await put(Q.num!, { value: 3.141 })).status).toBe(200); // +1
    expect((await put(Q.text!, { text: 'A function calling itself' })).status).toBe(200); // manual
    expect((await put(Q.code!, { language: 'python', code: 'a,b=map(int,input().split());print(a+b)' })).status).toBe(200); // manual (no sandbox)

    const res = await api().post(`${base()}/assessments/${assessmentId}/attempts/${attemptId}/submit`).set(bearer(tok));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'SUBMITTED', score: 2.5, maxScore: 10, pendingReview: 2, passed: null });
    // The single allowed attempt is used, so correct answers can be shown for review.
    expect(res.body.answersVisible).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('SECRET_10');
    expect((await api().put(`${base()}/assessments/${assessmentId}/attempts/${attemptId}/answers/${Q.num}`).set(bearer(tok)).send({ response: { value: 1 } })).status).toBe(409);
    expect((await api().post(`${base()}/assessments/${assessmentId}/attempts`).set(bearer(tok))).status).toBe(409); // max 1 attempt

    // Once answered, scoring fields are frozen; wording fixes are still allowed
    expect((await api().patch(`${base()}/questions/${Q.single}`).set(bearer(trainer)).send({ marks: 5 })).status).toBe(409);
    expect((await api().patch(`${base()}/questions/${Q.single}`).set(bearer(trainer)).send({ explanation: 'Because A is first' })).status).toBe(200);
    expect((await api().delete(`${base()}/questions/${Q.single}`).set(bearer(trainer))).status).toBe(409);

    // Manual grading by staff whose scope covers the student
    const sv = await api().get(`${base()}/assessments/${assessmentId}/results/${attemptId}`).set(bearer(faculty));
    expect(sv.status).toBe(200);
    expect((await api().get(`${base()}/assessments/${assessmentId}/results/${attemptId}`).set(bearer(hodMe))).status).toBe(404);
    const ans = (qid: string) => sv.body.questions.find((q: { id: string }) => q.id === qid).answer.id as string;
    const grade = (qid: string, marksAwarded: number, t = faculty) => api().post(`${base()}/assessments/${assessmentId}/results/${attemptId}/answers/${ans(qid)}/grade`).set(bearer(t)).send({ marksAwarded, feedback: 'ok' });
    expect((await grade(Q.text!, 3)).status).toBe(400); // above the question's marks
    expect((await grade(Q.text!, 2, hodMe)).status).toBe(404);
    expect((await grade(Q.text!, 2)).body).toMatchObject({ pending: 1, passed: null });
    expect((await grade(Q.code!, 2)).body).toMatchObject({ score: 6.5, percent: 65, pending: 0, passed: true });

    const mine = await api().get(`${base()}/learning/tasks/mine?status=DONE`).set(bearer(tok));
    expect(mine.body.map((x: { task: { id: string } }) => x.task.id)).toContain(task.body.id);
    const result = await api().get(`${base()}/assessments/${assessmentId}/attempts/${attemptId}`).set(bearer(tok));
    const single = result.body.questions.find((q: { id: string }) => q.id === Q.single);
    expect(single).toMatchObject({ isCorrect: false, marksAwarded: -0.5, explanation: 'Because A is first' });
    expect(single.correctAnswer.optionIds).toEqual([opt(Q.single!, 'A')]);

    const an = await api().get(`${base()}/assessments/${assessmentId}/analytics`).set(bearer(trainer));
    expect(an.body).toMatchObject({ attempts: 1, students: 1, averagePercent: 65, passRate: 100 });
    // HOD of another department sees no attempts
    expect((await api().get(`${base()}/assessments/${assessmentId}/analytics`).set(bearer(hodMe))).body.attempts).toBe(0);
  });

  it('timer is enforced server-side; hidden results stay hidden; assessment items complete programme progress', async () => {
    const a = await api().post(`${base()}/assessments`).set(bearer(trainer)).send({ title: 'Quick quiz', kind: 'QUIZ', durationMinutes: 1, resultVisibility: 'HIDDEN' });
    await api().put(`${base()}/assessments/${a.body.id}/questions`).set(bearer(trainer)).send({ questions: [{ questionId: Q.num }] });
    await api().post(`${base()}/assessments/${a.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' });

    // Programme with only this assessment as content
    const p = await api().post(`${base()}/learning/paths`).set(bearer(trainer)).send({ kind: 'LEARNING_PATH', title: 'Quiz path', category: 'quiz', level: 'BEGINNER' });
    const m = await api().post(`${base()}/learning/paths/${p.body.id}/modules`).set(bearer(trainer)).send({ title: 'Only module' });
    const it2 = await api().post(`${base()}/learning/paths/${p.body.id}/modules/${m.body.id}/items`).set(bearer(trainer)).send({ kind: 'ASSESSMENT', title: 'Quick quiz', assessmentId: a.body.id });
    expect(it2.status).toBe(201);
    await api().post(`${base()}/learning/paths/${p.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' });
    const tok = S.peer!.token;
    await api().post(`${base()}/learning/paths/${p.body.id}/enroll`).set(bearer(tok));
    expect((await api().post(`${base()}/learning/paths/${p.body.id}/items/${it2.body.id}/complete`).set(bearer(tok))).status).toBe(400);

    const start = await api().post(`${base()}/assessments/${a.body.id}/attempts`).set(bearer(tok));
    await prisma.assessmentAttempt.update({ where: { id: start.body.id }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    const late = await api().put(`${base()}/assessments/${a.body.id}/attempts/${start.body.id}/answers/${Q.num}`).set(bearer(tok)).send({ response: { value: 3.14 } });
    expect(late.status).toBe(409);
    const view = await api().get(`${base()}/assessments/${a.body.id}/attempts/${start.body.id}`).set(bearer(tok));
    expect(view.body.status).toBe('AUTO_SUBMITTED');
    expect(view.body.resultsVisible).toBe(false);
    expect(view.body.score).toBeUndefined();
    expect(view.body.questions[0].isCorrect).toBeUndefined();
    const mineList = await api().get(`${base()}/assessments/attempts/mine`).set(bearer(tok));
    expect(mineList.body[0].percent).toBeUndefined();
    // Staff still see the score
    const staffView = await api().get(`${base()}/assessments/${a.body.id}/results/${start.body.id}`).set(bearer(trainer));
    expect(staffView.body.score).toBe(0);

    const path = await api().get(`${base()}/learning/paths/${p.body.id}`).set(bearer(tok));
    expect(path.body.enrollment.progress).toBe(100);
  });

  it('random selection must be satisfiable by the bank before publishing', async () => {
    const a = await api().post(`${base()}/assessments`).set(bearer(trainer)).send({ title: 'Random aptitude', kind: 'PRACTICE', selection: 'RANDOM', randomRules: [{ category: 'aptitude', count: 50 }] });
    expect((await api().post(`${base()}/assessments/${a.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(409);
    await api().patch(`${base()}/assessments/${a.body.id}`).set(bearer(trainer)).send({ randomRules: [{ category: 'aptitude', count: 2 }] });
    expect((await api().post(`${base()}/assessments/${a.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' })).status).toBe(200);
    const s1 = await api().post(`${base()}/assessments/${a.body.id}/attempts`).set(bearer(S.mech!.token)); // no audience = everyone
    expect(s1.status).toBe(201);
    const v = await api().get(`${base()}/assessments/${a.body.id}/attempts/${s1.body.id}`).set(bearer(S.mech!.token));
    expect(v.body.questions.length).toBe(2);
  });

  it('coding answers are graded by the external sandbox with partial credit; hidden case details never reach the student', async () => {
    const fake: CodeSandbox = {
      name: 'fake',
      enabled: true,
      supportedLanguages: () => ['python'],
      run: async (_lang, _code, cases) => cases.map((c) => (c.input === '1 2' ? { passed: true, status: 'ACCEPTED', timeMs: 10 } : { passed: false, status: 'WRONG_ANSWER', timeMs: 12, message: 'LEAKED_OUTPUT' })),
    };
    setSandboxForTests(fake);
    jobs.register(CODE_JOB, evaluateCodingAnswer);
    const a = await api().post(`${base()}/assessments`).set(bearer(trainer)).send({ title: 'Coding round', kind: 'COMPANY', showAnswers: false });
    await api().put(`${base()}/assessments/${a.body.id}/questions`).set(bearer(trainer)).send({ questions: [{ questionId: Q.code }] });
    await api().post(`${base()}/assessments/${a.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' });
    const tok = S.peer!.token;
    const st = await api().post(`${base()}/assessments/${a.body.id}/attempts`).set(bearer(tok));
    await api().put(`${base()}/assessments/${a.body.id}/attempts/${st.body.id}/answers/${Q.code}`).set(bearer(tok)).send({ response: { language: 'python', code: 'print(3)' } });
    const sub = await api().post(`${base()}/assessments/${a.body.id}/attempts/${st.body.id}/submit`).set(bearer(tok));
    expect(sub.body.pendingReview).toBe(1);
    expect(sub.body.questions[0].gradingState).toBe('PENDING_SANDBOX');

    await jobs.runOnce();
    const after = await api().get(`${base()}/assessments/${a.body.id}/attempts/${st.body.id}`).set(bearer(tok));
    expect(after.body).toMatchObject({ score: 1.5, maxScore: 3, percent: 50, pendingReview: 0 });
    const q = after.body.questions[0];
    expect(q.gradingState).toBe('SANDBOX');
    expect(q.tests).toEqual([
      { passed: true, status: 'ACCEPTED', hidden: false, timeMs: 10 },
      { passed: false, status: 'WRONG_ANSWER', hidden: true, timeMs: 12 },
    ]);
    expect(JSON.stringify(after.body)).not.toContain('LEAKED_OUTPUT');
    expect(JSON.stringify(after.body)).not.toContain('SECRET_10');
    expect(after.body.answersVisible).toBe(false);

    // Sandbox outage after the last retry falls back to manual grading
    setSandboxForTests({ ...fake, run: async () => { throw new Error('down'); } });
    const a2 = await api().post(`${base()}/assessments`).set(bearer(trainer)).send({ title: 'Coding round 2', kind: 'PRACTICE' });
    await api().put(`${base()}/assessments/${a2.body.id}/questions`).set(bearer(trainer)).send({ questions: [{ questionId: Q.code }] });
    await api().post(`${base()}/assessments/${a2.body.id}/status`).set(bearer(trainer)).send({ status: 'PUBLISHED' });
    const st2 = await api().post(`${base()}/assessments/${a2.body.id}/attempts`).set(bearer(tok));
    await api().put(`${base()}/assessments/${a2.body.id}/attempts/${st2.body.id}/answers/${Q.code}`).set(bearer(tok)).send({ response: { language: 'python', code: 'print(3)' } });
    await api().post(`${base()}/assessments/${a2.body.id}/attempts/${st2.body.id}/submit`).set(bearer(tok));
    const answer = await prisma.attemptAnswer.findFirstOrThrow({ where: { attemptId: st2.body.id } });
    expect(await evaluateCodingAnswer({ answerId: answer.id }, { attempt: 3 })).toEqual({ fallback: 'manual' });
    expect((await prisma.attemptAnswer.findUniqueOrThrow({ where: { id: answer.id } })).gradingState).toBe('PENDING_MANUAL');
  });
});
