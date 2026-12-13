/** Skill development routes (programmes, milestones, tasks, groups, reviews). Mounted inside orgRouter. */
import express, { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam, paginationQuery } from '../../lib/http.js';
import { badRequest } from '../../lib/errors.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as paths from './paths.service.js';
import * as tasks from './tasks.service.js';
import * as s from './learning.schemas.js';

export const learningRouter = Router({ mergeParams: true });

const org = z.object({ orgId: cuidParam });
const path = org.extend({ id: cuidParam });
const mod = path.extend({ moduleId: cuidParam });
const item = path.extend({ itemId: cuidParam });
const ms = path.extend({ milestoneId: cuidParam });
const byId = org.extend({ id: cuidParam });
const groupMember = byId.extend({ membershipId: cuidParam });
const assignee = byId.extend({ assigneeId: cuidParam });
const delegation = byId.extend({ delegationId: cuidParam });
const mine = org.extend({ assigneeId: cuidParam });
type P = Record<string, string>;

const READ = requirePermission('preparation.program.read', 'preparation.program.create');
const CREATE = requirePermission('preparation.program.create');
const ASSIGN = requirePermission('preparation.task.assign');
const STAFF_TASKS = requirePermission('preparation.task.assign', 'preparation.task.review');
const REVIEW = requirePermission('preparation.task.review');
const SUBMIT = requirePermission('preparation.task.submit');

const pdfBody = express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '20mb' });
function pdfFrom(req: express.Request) {
  if (!Buffer.isBuffer(req.body)) throw badRequest('Send the PDF as the request body with Content-Type: application/pdf');
  let name: string | undefined;
  try {
    name = req.header('x-file-name') ? decodeURIComponent(req.header('x-file-name')!) : undefined;
  } catch {
    name = undefined;
  }
  return { data: req.body as Buffer, name };
}

// ───────── Overview / dashboard ─────────
learningRouter.get('/learning/overview', STAFF_TASKS, asyncHandler(async (req, res) => res.json(await paths.staffOverview(ctxOf(req)))));
learningRouter.get('/learning/dashboard', READ, asyncHandler(async (req, res) => res.json(await paths.myDashboard(ctxOf(req)))));

// ───────── Programmes ─────────
learningRouter.get('/learning/paths', READ, validate({ query: s.pathListQuery }), asyncHandler(async (req, res) => {
  res.json(await paths.listPaths(ctxOf(req), req.query as unknown as z.infer<typeof s.pathListQuery>));
}));
learningRouter.post('/learning/paths', CREATE, validate({ body: s.createPathBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await paths.createPath(ctxOf(req), req.body, req));
}));
learningRouter.get('/learning/paths/:id', READ, validate({ params: path }), asyncHandler(async (req, res) => {
  res.json(await paths.getPath(ctxOf(req), (req.params as P).id!));
}));
learningRouter.patch('/learning/paths/:id', CREATE, validate({ params: path, body: s.updatePathBody }), asyncHandler(async (req, res) => {
  res.json(await paths.updatePath(ctxOf(req), (req.params as P).id!, req.body));
}));
learningRouter.post('/learning/paths/:id/status', CREATE, validate({ params: path, body: s.pathStatusBody }), asyncHandler(async (req, res) => {
  res.json(await paths.setPathStatus(ctxOf(req), (req.params as P).id!, req.body.status, req));
}));
learningRouter.delete('/learning/paths/:id', CREATE, validate({ params: path }), asyncHandler(async (req, res) => {
  await paths.deletePath(ctxOf(req), (req.params as P).id!, req);
  res.status(204).end();
}));

// Modules & items
learningRouter.post('/learning/paths/:id/modules', CREATE, validate({ params: path, body: s.moduleBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await paths.addModule(ctxOf(req), (req.params as P).id!, req.body));
}));
learningRouter.put('/learning/paths/:id/modules/order', CREATE, validate({ params: path, body: s.orderBody }), asyncHandler(async (req, res) => {
  await paths.reorderModules(ctxOf(req), (req.params as P).id!, req.body.ids);
  res.status(204).end();
}));
learningRouter.patch('/learning/paths/:id/modules/:moduleId', CREATE, validate({ params: mod, body: s.moduleBody.partial() }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await paths.updateModule(ctxOf(req), p.id!, p.moduleId!, req.body));
}));
learningRouter.delete('/learning/paths/:id/modules/:moduleId', CREATE, validate({ params: mod }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.deleteModule(ctxOf(req), p.id!, p.moduleId!);
  res.status(204).end();
}));
learningRouter.post('/learning/paths/:id/modules/:moduleId/items', CREATE, validate({ params: mod, body: s.itemBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.status(201).json(await paths.addItem(ctxOf(req), p.id!, p.moduleId!, req.body));
}));
learningRouter.put('/learning/paths/:id/modules/:moduleId/items/order', CREATE, validate({ params: mod, body: s.orderBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.reorderItems(ctxOf(req), p.id!, p.moduleId!, req.body.ids);
  res.status(204).end();
}));
learningRouter.patch('/learning/paths/:id/items/:itemId', CREATE, validate({ params: item, body: s.updateItemBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await paths.updateItem(ctxOf(req), p.id!, p.itemId!, req.body));
}));
learningRouter.delete('/learning/paths/:id/items/:itemId', CREATE, validate({ params: item }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.deleteItem(ctxOf(req), p.id!, p.itemId!);
  res.status(204).end();
}));
learningRouter.put('/learning/paths/:id/items/:itemId/file', CREATE, pdfBody, validate({ params: item }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  const { data, name } = pdfFrom(req);
  await paths.uploadItemFile(ctxOf(req), p.id!, p.itemId!, data, name);
  res.status(204).end();
}));

// Milestones
learningRouter.post('/learning/paths/:id/milestones', CREATE, validate({ params: path, body: s.milestoneBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await paths.addMilestone(ctxOf(req), (req.params as P).id!, req.body));
}));
learningRouter.patch('/learning/paths/:id/milestones/:milestoneId', CREATE, validate({ params: ms, body: s.updateMilestoneBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.json(await paths.updateMilestone(ctxOf(req), p.id!, p.milestoneId!, req.body));
}));
learningRouter.delete('/learning/paths/:id/milestones/:milestoneId', CREATE, validate({ params: ms }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.deleteMilestone(ctxOf(req), p.id!, p.milestoneId!);
  res.status(204).end();
}));
learningRouter.post('/learning/paths/:id/milestones/:milestoneId/submit', SUBMIT, validate({ params: ms, body: s.submissionBody }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  res.status(201).json(await paths.submitMilestone(ctxOf(req), p.id!, p.milestoneId!, req.body));
}));

// Enrolment & progress
learningRouter.post('/learning/paths/:id/enroll', READ, validate({ params: path }), asyncHandler(async (req, res) => {
  await paths.selfEnroll(ctxOf(req), (req.params as P).id!);
  res.status(204).end();
}));
learningRouter.delete('/learning/paths/:id/enroll', READ, validate({ params: path }), asyncHandler(async (req, res) => {
  await paths.leavePath(ctxOf(req), (req.params as P).id!);
  res.status(204).end();
}));
learningRouter.post('/learning/paths/:id/enrollments', ASSIGN, validate({ params: path, body: s.enrollBody }), asyncHandler(async (req, res) => {
  res.json(await paths.enrollStudents(ctxOf(req), (req.params as P).id!, req.body, req));
}));
learningRouter.get('/learning/paths/:id/progress', requirePermission('preparation.task.assign', 'preparation.task.review', 'student.profile.read'), validate({ params: path, query: paginationQuery }), asyncHandler(async (req, res) => {
  res.json(await paths.pathProgress(ctxOf(req), (req.params as P).id!, req.query as unknown as z.infer<typeof paginationQuery>));
}));
learningRouter.post('/learning/paths/:id/items/:itemId/complete', READ, validate({ params: item }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.setItemComplete(ctxOf(req), p.id!, p.itemId!, true);
  res.status(204).end();
}));
learningRouter.delete('/learning/paths/:id/items/:itemId/complete', READ, validate({ params: item }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await paths.setItemComplete(ctxOf(req), p.id!, p.itemId!, false);
  res.status(204).end();
}));

// ───────── Groups ─────────
learningRouter.get('/learning/groups', ASSIGN, asyncHandler(async (req, res) => res.json(await tasks.listGroups(ctxOf(req)))));
learningRouter.post('/learning/groups', ASSIGN, validate({ body: s.groupBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await tasks.createGroup(ctxOf(req), req.body));
}));
learningRouter.get('/learning/groups/:id', ASSIGN, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await tasks.groupMembers(ctxOf(req), (req.params as P).id!));
}));
learningRouter.patch('/learning/groups/:id', ASSIGN, validate({ params: byId, body: s.groupBody.partial() }), asyncHandler(async (req, res) => {
  res.json(await tasks.updateGroup(ctxOf(req), (req.params as P).id!, req.body));
}));
learningRouter.delete('/learning/groups/:id', ASSIGN, validate({ params: byId }), asyncHandler(async (req, res) => {
  await tasks.deleteGroup(ctxOf(req), (req.params as P).id!);
  res.status(204).end();
}));
learningRouter.post('/learning/groups/:id/members', ASSIGN, validate({ params: byId, body: s.groupMembersBody }), asyncHandler(async (req, res) => {
  res.json(await tasks.addGroupMembers(ctxOf(req), (req.params as P).id!, req.body.membershipIds));
}));
learningRouter.delete('/learning/groups/:id/members/:membershipId', ASSIGN, validate({ params: groupMember }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await tasks.removeGroupMember(ctxOf(req), p.id!, p.membershipId!);
  res.status(204).end();
}));

// ───────── Tasks (staff) ─────────
learningRouter.get('/learning/tasks', STAFF_TASKS, validate({ query: s.taskListQuery }), asyncHandler(async (req, res) => {
  res.json(await tasks.listTasks(ctxOf(req), req.query as unknown as z.infer<typeof s.taskListQuery>));
}));
learningRouter.post('/learning/tasks', ASSIGN, validate({ body: s.createTaskBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await tasks.createTask(ctxOf(req), req.body, req));
}));
learningRouter.get('/learning/delegates', ASSIGN, validate({ query: s.peopleQuery }), asyncHandler(async (req, res) => {
  res.json(await tasks.delegateCandidates(ctxOf(req), (req.query as { q?: string }).q));
}));
// Student routes are registered before /tasks/:id so "mine" is never parsed as a task id.
learningRouter.get('/learning/tasks/mine', SUBMIT, validate({ query: s.myTasksQuery }), asyncHandler(async (req, res) => {
  res.json(await tasks.myTasks(ctxOf(req), (req.query as { status: 'OPEN' | 'DONE' }).status));
}));
learningRouter.get('/learning/tasks/mine/:assigneeId', SUBMIT, validate({ params: mine }), asyncHandler(async (req, res) => {
  res.json(await tasks.getMyTask(ctxOf(req), (req.params as P).assigneeId!));
}));
learningRouter.post('/learning/tasks/mine/:assigneeId/submit', SUBMIT, validate({ params: mine, body: s.submissionBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await tasks.submitTask(ctxOf(req), (req.params as P).assigneeId!, req.body));
}));
learningRouter.post('/learning/tasks/mine/:assigneeId/done', SUBMIT, validate({ params: mine }), asyncHandler(async (req, res) => {
  await tasks.markTaskDone(ctxOf(req), (req.params as P).assigneeId!);
  res.status(204).end();
}));
learningRouter.get('/learning/tasks/:id', STAFF_TASKS, validate({ params: byId }), asyncHandler(async (req, res) => {
  res.json(await tasks.getTask(ctxOf(req), (req.params as P).id!));
}));
learningRouter.patch('/learning/tasks/:id', ASSIGN, validate({ params: byId, body: s.updateTaskBody }), asyncHandler(async (req, res) => {
  res.json(await tasks.updateTask(ctxOf(req), (req.params as P).id!, req.body));
}));
learningRouter.post('/learning/tasks/:id/status', ASSIGN, validate({ params: byId, body: s.taskStatusBody }), asyncHandler(async (req, res) => {
  res.json(await tasks.setTaskStatus(ctxOf(req), (req.params as P).id!, req.body.status, req));
}));
learningRouter.post('/learning/tasks/:id/assign', ASSIGN, validate({ params: byId, body: s.targetBody }), asyncHandler(async (req, res) => {
  res.json(await tasks.assignTask(ctxOf(req), (req.params as P).id!, req.body, req));
}));
learningRouter.post('/learning/tasks/:id/delegations', ASSIGN, validate({ params: byId, body: s.delegateBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await tasks.delegateTask(ctxOf(req), (req.params as P).id!, req.body, req));
}));
learningRouter.delete('/learning/tasks/:id/delegations/:delegationId', ASSIGN, validate({ params: delegation }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await tasks.revokeDelegation(ctxOf(req), p.id!, p.delegationId!, req);
  res.status(204).end();
}));
learningRouter.get('/learning/tasks/:id/assignees', STAFF_TASKS, validate({ params: byId, query: s.assigneeListQuery }), asyncHandler(async (req, res) => {
  res.json(await tasks.listAssignees(ctxOf(req), (req.params as P).id!, req.query as unknown as z.infer<typeof s.assigneeListQuery>));
}));
learningRouter.post('/learning/tasks/:id/assignees/:assigneeId/excuse', ASSIGN, validate({ params: assignee, body: z.object({ excused: z.boolean() }) }), asyncHandler(async (req, res) => {
  const p = req.params as P;
  await tasks.excuseAssignee(ctxOf(req), p.id!, p.assigneeId!, req.body.excused);
  res.status(204).end();
}));

// ───────── Submissions & reviews ─────────
learningRouter.put('/learning/submissions/:id/file', requirePermission('preparation.task.submit', 'preparation.program.read'), pdfBody, validate({ params: byId }), asyncHandler(async (req, res) => {
  const { data, name } = pdfFrom(req);
  await tasks.uploadSubmissionFile(ctxOf(req), (req.params as P).id!, data, name);
  res.status(204).end();
}));
learningRouter.get('/learning/reviews', REVIEW, validate({ query: s.reviewQueueQuery }), asyncHandler(async (req, res) => {
  res.json(await tasks.reviewQueue(ctxOf(req), req.query as unknown as z.infer<typeof s.reviewQueueQuery>));
}));
learningRouter.post('/learning/submissions/:id/review', REVIEW, validate({ params: byId, body: s.reviewBody }), asyncHandler(async (req, res) => {
  await tasks.reviewSubmission(ctxOf(req), (req.params as P).id!, req.body, req);
  res.status(204).end();
}));
