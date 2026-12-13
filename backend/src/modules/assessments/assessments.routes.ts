/** Question bank, assessments, attempts and results. Mounted inside orgRouter. */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as questions from './questions.service.js';
import * as svc from './assessments.service.js';
import * as s from './assessments.schemas.js';

export const assessmentsRouter = Router({ mergeParams: true });

const org = z.object({ orgId: cuidParam });
const byId = org.extend({ id: cuidParam });
const attempt = byId.extend({ attemptId: cuidParam });
const answer = attempt.extend({ questionId: cuidParam });
const grade = attempt.extend({ answerId: cuidParam });
type P = Record<string, string>;

const MANAGE = requirePermission('assessment.manage');
const RESULTS = requirePermission('assessment.results.read', 'assessment.manage');
const ATTEMPT = requirePermission('assessment.attempt');
const ANY = requirePermission('assessment.manage', 'assessment.results.read', 'assessment.attempt');

// ───────── Question bank ─────────
assessmentsRouter.get('/questions/meta', MANAGE, asyncHandler(async (req, res) => res.json(await questions.meta(ctxOf(req)))));
assessmentsRouter.get('/questions', MANAGE, validate({ query: s.questionListQuery }), asyncHandler(async (req, res) => {
  res.json(await questions.listQuestions(ctxOf(req), req.query as unknown as z.infer<typeof s.questionListQuery>));
}));
assessmentsRouter.post('/questions', MANAGE, validate({ body: s.questionBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await questions.createQuestion(ctxOf(req), req.body, req));
}));
assessmentsRouter.get('/questions/:id', MANAGE, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await questions.getQuestion(ctxOf(req), (req.params as P).id!));
}));
assessmentsRouter.patch('/questions/:id', MANAGE, validate({ params: byId, body: s.updateQuestionBody }), asyncHandler(async (req, res) => {
  res.json(await questions.updateQuestion(ctxOf(req), (req.params as P).id!, req.body));
}));
assessmentsRouter.post('/questions/:id/archive', MANAGE, validate({ params: byId, body: z.object({ archived: z.boolean() }) }), asyncHandler(async (req, res) => {
  res.json(await questions.setArchived(ctxOf(req), (req.params as P).id!, req.body.archived));
}));
assessmentsRouter.post('/questions/:id/review', MANAGE, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await questions.markReviewed(ctxOf(req), (req.params as P).id!, req));
}));
assessmentsRouter.delete('/questions/:id', MANAGE, validate({ params: byId }), asyncHandler(async (req, res) => {
  await questions.deleteQuestion(ctxOf(req), (req.params as P).id!, req);
  res.status(204).end();
}));

// ───────── Assessments ─────────
assessmentsRouter.get('/assessments', ANY, validate({ query: s.assessmentListQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.listAssessments(ctxOf(req), req.query as unknown as z.infer<typeof s.assessmentListQuery>));
}));
assessmentsRouter.post('/assessments', MANAGE, validate({ body: s.assessmentBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.createAssessment(ctxOf(req), req.body, req));
}));
// Registered before /assessments/:id so "attempts" is not read as an id.
assessmentsRouter.get('/assessments/attempts/mine', ATTEMPT, asyncHandler(async (req, res) => res.json(await svc.myAttempts(ctxOf(req)))));
assessmentsRouter.get('/assessments/:id', ANY, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await svc.getAssessment(ctxOf(req), (req.params as P).id!));
}));
assessmentsRouter.patch('/assessments/:id', MANAGE, validate({ params: byId, body: s.updateAssessmentBody }), asyncHandler(async (req, res) => {
  res.json(await svc.updateAssessment(ctxOf(req), (req.params as P).id!, req.body));
}));
assessmentsRouter.put('/assessments/:id/questions', MANAGE, validate({ params: byId, body: s.assessmentQuestionsBody }), asyncHandler(async (req, res) => {
  res.json(await svc.setQuestions(ctxOf(req), (req.params as P).id!, req.body));
}));
assessmentsRouter.post('/assessments/:id/status', MANAGE, validate({ params: byId, body: s.assessmentStatusBody }), asyncHandler(async (req, res) => {
  res.json(await svc.setStatus(ctxOf(req), (req.params as P).id!, req.body.status, req));
}));
assessmentsRouter.delete('/assessments/:id', MANAGE, validate({ params: byId }), asyncHandler(async (req, res) => {
  await svc.deleteAssessment(ctxOf(req), (req.params as P).id!, req);
  res.status(204).end();
}));

// ───────── Results (staff) ─────────
assessmentsRouter.get('/assessments/:id/results', RESULTS, validate({ params: byId, query: s.resultsQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.listResults(ctxOf(req), (req.params as P).id!, req.query as unknown as z.infer<typeof s.resultsQuery>));
}));
assessmentsRouter.get('/assessments/:id/analytics', RESULTS, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await svc.analytics(ctxOf(req), (req.params as P).id!));
}));
assessmentsRouter.get('/assessments/:id/results/:attemptId', RESULTS, validate({ params: attempt }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await svc.staffAttempt(ctxOf(req), p.id!, p.attemptId!));
}));
assessmentsRouter.post('/assessments/:id/results/:attemptId/answers/:answerId/grade', MANAGE, validate({ params: grade, body: s.gradeBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await svc.gradeAnswerManually(ctxOf(req), p.id!, p.attemptId!, p.answerId!, req.body, req));
}));

// ───────── Attempts (student) ─────────
assessmentsRouter.post('/assessments/:id/attempts', ATTEMPT, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.startAttempt(ctxOf(req), (req.params as P).id!));
}));
assessmentsRouter.get('/assessments/:id/attempts/:attemptId', ATTEMPT, validate({ params: attempt }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await svc.getAttempt(ctxOf(req), p.id!, p.attemptId!));
}));
assessmentsRouter.put('/assessments/:id/attempts/:attemptId/answers/:questionId', ATTEMPT, validate({ params: answer, body: s.answerBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await svc.saveAnswer(ctxOf(req), p.id!, p.attemptId!, p.questionId!, req.body.response));
}));
assessmentsRouter.post('/assessments/:id/attempts/:attemptId/submit', ATTEMPT, validate({ params: attempt }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await svc.submitAttempt(ctxOf(req), p.id!, p.attemptId!));
}));
