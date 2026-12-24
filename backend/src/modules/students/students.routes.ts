/**
 * Student profile, import, transition and mentor-assignment routes.
 * Mounted inside orgRouter (authenticate + orgContext already applied).
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { badRequest } from '../../lib/errors.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { storage } from '../../services/storage/index.js';
import * as svc from './students.service.js';
import * as records from './records.service.js';
import { buildResumeBody, buildResumePdf } from './resume-builder.js';
import * as imports from './import.service.js';
import * as resumeAi from './resume-analysis.service.js';
import {
  importBody,
  mentorAssignBody,
  profileAcademicsBody,
  profileBasicsBody,
  SECTION_KEYS,
  shareBody,
  studentListQuery,
  transitionBody,
  verifyBody,
  type SectionKey,
} from './students.schemas.js';

export const studentsRouter = Router({ mergeParams: true });

const target = z.union([z.literal('me'), cuidParam]);
const targetParams = z.object({ orgId: cuidParam, target });
const sectionParams = targetParams.extend({ section: z.enum(SECTION_KEYS as [SectionKey, ...SectionKey[]]) });
const itemParams = sectionParams.extend({ itemId: cuidParam });
const resumeParams = targetParams.extend({ resumeId: cuidParam });
const idParams = z.object({ orgId: cuidParam, id: cuidParam });
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(30) });

type TP = z.infer<typeof targetParams>;

// ───────── Staff collection routes (registered before /students/:target) ─────────

studentsRouter.get(
  '/students',
  requirePermission('student.profile.read'),
  validate({ query: studentListQuery }),
  asyncHandler(async (req, res) => {
    res.json(await svc.listStudents(ctxOf(req), req.query as unknown as z.infer<typeof studentListQuery>));
  }),
);

studentsRouter.post(
  '/students/import',
  requirePermission('student.create'),
  validate({ body: importBody }),
  asyncHandler(async (req, res) => {
    res.json(await imports.runImport(ctxOf(req), req.body, req));
  }),
);

studentsRouter.get(
  '/students/imports',
  requirePermission('student.create'),
  asyncHandler(async (req, res) => {
    res.json({ items: await imports.listImports(ctxOf(req)) });
  }),
);

studentsRouter.get(
  '/students/imports/:id',
  requirePermission('student.create'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    res.json(await imports.getImport(ctxOf(req), req.params.id!));
  }),
);

studentsRouter.post(
  '/students/imports/:id/send-emails',
  requirePermission('student.create'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    res.json(await imports.queueImportEmails(ctxOf(req), req.params.id!, req));
  }),
);

// An Excel sheet in, the CSV text the import screens use out. Nothing is stored.
studentsRouter.post(
  '/students/sheet-to-csv',
  requirePermission('student.create', 'student.update'),
  express.raw({ type: 'application/octet-stream', limit: '5mb' }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Send the Excel file as the request body');
    res.json({ csv: records.sheetToCsv(req.body) });
  }),
);

studentsRouter.post(
  '/students/marks-import',
  requirePermission('student.update'),
  validate({ body: records.marksBody }),
  asyncHandler(async (req, res) => {
    res.json(await records.importMarks(ctxOf(req), req.body, req));
  }),
);

studentsRouter.post(
  '/students/transition',
  requirePermission('student.transition.alumni'),
  validate({ body: transitionBody }),
  asyncHandler(async (req, res) => {
    res.json(await svc.transitionToAlumni(ctxOf(req), req.body.membershipIds, req.body.dryRun, req));
  }),
);

studentsRouter.get(
  '/mentor-assignments',
  requirePermission('mentor.assign', 'student.profile.read'),
  validate({ query: z.object({ mentorMembershipId: z.union([z.literal('me'), cuidParam]).optional() }) }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const q = req.query as { mentorMembershipId?: string };
    const mentor = q.mentorMembershipId === 'me' ? ctx.membershipId : q.mentorMembershipId;
    res.json({ items: await svc.listMentorAssignments(ctx, mentor) });
  }),
);

studentsRouter.post(
  '/mentor-assignments',
  requirePermission('mentor.assign'),
  validate({ body: mentorAssignBody }),
  asyncHandler(async (req, res) => {
    res.json(await svc.assignMentor(ctxOf(req), req.body.mentorMembershipId, req.body.menteeMembershipIds, req));
  }),
);

studentsRouter.delete(
  '/mentor-assignments/:id',
  requirePermission('mentor.assign'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await svc.endMentorAssignment(ctxOf(req), req.params.id!, req);
    res.status(204).end();
  }),
);

// ───────── Single profile (target = "me" or a membership id) ─────────

studentsRouter.get(
  '/students/:target',
  validate({ params: targetParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'read');
    res.json(await svc.getProfile(ctx, a));
  }),
);

studentsRouter.patch(
  '/students/:target/basics',
  validate({ params: targetParams, body: profileBasicsBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    res.json({ completeness: await svc.updateCore(ctx, a, 'basics', req.body, req) });
  }),
);

studentsRouter.patch(
  '/students/:target/academics',
  validate({ params: targetParams, body: profileAcademicsBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    res.json({ completeness: await svc.updateCore(ctx, a, 'academics', req.body, req) });
  }),
);

studentsRouter.post(
  '/students/:target/sections/:section',
  validate({ params: sectionParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof sectionParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    res.status(201).json(await svc.createSectionItem(ctx, a, p.section, req.body));
  }),
);

studentsRouter.patch(
  '/students/:target/sections/:section/:itemId',
  validate({ params: itemParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof itemParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    res.json(await svc.updateSectionItem(ctx, a, p.section, p.itemId, req.body));
  }),
);

studentsRouter.delete(
  '/students/:target/sections/:section/:itemId',
  validate({ params: itemParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof itemParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    res.json(await svc.deleteSectionItem(ctx, a, p.section, p.itemId));
  }),
);

studentsRouter.put(
  '/students/:target/career-path',
  validate({ params: targetParams, body: records.careerPathBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    await records.setCareerPath(ctx, a, req.body, req);
    res.status(204).end();
  }),
);

studentsRouter.put(
  '/students/:target/marks-lock',
  requirePermission('student.update'),
  validate({ params: targetParams, body: z.object({ locked: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    await records.setMarksLock(ctx, a, req.body.locked, req);
    res.status(204).end();
  }),
);

studentsRouter.put(
  '/students/:target/placement-block',
  requirePermission('placement.drive.manage'),
  validate({ params: idParams.omit({ id: true }).extend({ target: cuidParam }), body: records.blockBody }),
  asyncHandler(async (req, res) => {
    await records.setBlock(ctxOf(req), (req.params as TP).target, req.body, req);
    res.status(204).end();
  }),
);

// Builds a PDF from the profile and keeps it as a new résumé version.
studentsRouter.post(
  '/students/:target/resumes/build',
  validate({ params: targetParams, body: buildResumeBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    const { pdf, dropped } = await buildResumePdf(a, req.body);
    res.status(201).json({ ...(await svc.uploadResume(ctx, a, pdf, 'resume.pdf', req.body.label || 'Built from profile')), dropped });
  }),
);

studentsRouter.post(
  '/students/:target/submit',
  validate({ params: targetParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    res.json(await svc.submitForVerification(ctx, a));
  }),
);

studentsRouter.post(
  '/students/:target/verification',
  validate({ params: targetParams, body: verifyBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'verify');
    res.json(await svc.decideVerification(ctx, a, req.body.decision, req.body.note ?? null, req));
  }),
);

studentsRouter.get(
  '/students/:target/history',
  validate({ params: targetParams, query: pageQuery }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'read');
    const q = req.query as unknown as z.infer<typeof pageQuery>;
    res.json(await svc.changeHistory(a, q.page, q.pageSize));
  }),
);

// Résumé upload: raw PDF body (max 5 MB), original name in X-File-Name (URI-encoded).
studentsRouter.post(
  '/students/:target/resumes',
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '5mb' }),
  validate({ params: targetParams, query: z.object({ label: z.string().max(80).optional() }) }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    if (!Buffer.isBuffer(req.body)) throw badRequest('Send the PDF as the request body with Content-Type: application/pdf');
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    let name: string | undefined;
    try {
      name = req.header('x-file-name') ? decodeURIComponent(req.header('x-file-name')!) : undefined;
    } catch {
      name = undefined;
    }
    res.status(201).json(await svc.uploadResume(ctx, a, req.body, name, (req.query as { label?: string }).label));
  }),
);

studentsRouter.post(
  '/students/:target/resumes/:resumeId/analyze',
  validate({ params: resumeParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof resumeParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    res.json(await resumeAi.analyzeResume(ctx, a, p.resumeId, req));
  }),
);

studentsRouter.get(
  '/students/:target/resumes/:resumeId/analysis',
  validate({ params: resumeParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof resumeParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'read');
    res.json({ analysis: await resumeAi.latestAnalysis(a, p.resumeId) });
  }),
);

studentsRouter.post(
  '/students/:target/resumes/:resumeId/analysis/apply-skills',
  validate({ params: resumeParams, body: resumeAi.applySkillsBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof resumeParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    res.json(await resumeAi.applySkills(ctx, a, p.resumeId, req.body, req));
  }),
);

studentsRouter.post(
  '/students/:target/resumes/:resumeId/primary',
  validate({ params: resumeParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof resumeParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    await svc.setPrimaryResume(ctx, a, p.resumeId);
    res.status(204).end();
  }),
);

studentsRouter.delete(
  '/students/:target/resumes/:resumeId',
  validate({ params: resumeParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const p = req.params as z.infer<typeof resumeParams>;
    const a = await svc.resolveStudent(ctx, p.target, 'write');
    await svc.deleteResume(ctx, a, p.resumeId);
    res.status(204).end();
  }),
);

studentsRouter.put(
  '/students/:target/share',
  validate({ params: targetParams, body: shareBody }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    res.json(await svc.enableShare(ctx, a, req.body.sections, req.body.expiresInDays));
  }),
);

studentsRouter.delete(
  '/students/:target/share',
  validate({ params: targetParams }),
  asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const a = await svc.resolveStudent(ctx, (req.params as TP).target, 'write');
    await svc.disableShare(ctx, a);
    res.status(204).end();
  }),
);

// ───────── Authorised file download (never a static URL) ─────────

studentsRouter.get(
  '/files/:fileId/download',
  validate({ params: z.object({ orgId: cuidParam, fileId: cuidParam }) }),
  asyncHandler(async (req, res) => {
    const file = await svc.authoriseFileDownload(ctxOf(req), req.params.fileId!, req);
    const stream = await storage.open(file.storageKey);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${file.originalName.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);
