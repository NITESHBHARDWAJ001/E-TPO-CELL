/** Company database and CRM routes. Mounted inside orgRouter (authenticate + orgContext applied). */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './companies.service.js';

export const companiesRouter = Router({ mergeParams: true });

const orgParams = z.object({ orgId: cuidParam });
const idParams = orgParams.extend({ id: cuidParam });
const contactParams = idParams.extend({ contactId: cuidParam });
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(30) });
const EDIT = ['company.update', 'company.update.assigned'];

// ───────── Pipeline configuration & board ─────────

companiesRouter.get('/crm/stages', requirePermission('company.read'), asyncHandler(async (req, res) => {
  res.json({ items: await svc.listStages(ctxOf(req)) });
}));

companiesRouter.put('/crm/stages', requirePermission('crm.pipeline.manage'), validate({ body: svc.stagesBody }), asyncHandler(async (req, res) => {
  res.json({ items: await svc.replaceStages(ctxOf(req), req.body, req) });
}));

companiesRouter.get('/crm/board', requirePermission('company.read'), validate({ query: z.object({ owner: z.literal('me').optional() }) }), asyncHandler(async (req, res) => {
  res.json(await svc.pipelineBoard(ctxOf(req), (req.query as { owner?: string }).owner));
}));

companiesRouter.get('/crm/follow-ups', requirePermission('company.read'), validate({ query: svc.followUpListQuery }), asyncHandler(async (req, res) => {
  res.json({ items: await svc.listFollowUps(ctxOf(req), req.query as unknown as z.infer<typeof svc.followUpListQuery>) });
}));

companiesRouter.patch(
  '/crm/follow-ups/:id',
  requirePermission('company.read'),
  validate({ params: idParams, body: z.object({ status: z.enum(['OPEN', 'DONE', 'CANCELLED']) }) }),
  asyncHandler(async (req, res) => {
    await svc.setFollowUpStatus(ctxOf(req), req.params.id!, req.body.status);
    res.status(204).end();
  }),
);

// ───────── Companies ─────────

companiesRouter.get('/companies', requirePermission('company.read'), validate({ query: svc.companyListQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.listCompanies(ctxOf(req), req.query as unknown as z.infer<typeof svc.companyListQuery>));
}));

companiesRouter.get(
  '/companies/duplicates',
  requirePermission('company.read'),
  validate({ query: z.object({ name: z.string().trim().min(2).max(160), website: z.string().max(500).optional(), excludeId: z.string().max(40).optional() }) }),
  asyncHandler(async (req, res) => {
    const q = req.query as { name: string; website?: string; excludeId?: string };
    res.json({ items: await svc.findDuplicates(ctxOf(req), q.name, q.website, q.excludeId) });
  }),
);

companiesRouter.post('/companies', requirePermission('company.create'), validate({ body: svc.createCompanyBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.createCompany(ctxOf(req), req.body, req));
}));

companiesRouter.get('/companies/:id', requirePermission('company.read'), validate({ params: idParams }), asyncHandler(async (req, res) => {
  res.json(await svc.getCompany(ctxOf(req), req.params.id!));
}));

companiesRouter.patch('/companies/:id', requirePermission(...EDIT), validate({ params: idParams, body: svc.updateCompanyBody }), asyncHandler(async (req, res) => {
  await svc.updateCompany(ctxOf(req), req.params.id!, req.body, req);
  res.status(204).end();
}));

companiesRouter.post(
  '/companies/:id/stage',
  requirePermission(...EDIT),
  validate({ params: idParams, body: z.object({ stageId: cuidParam, note: z.string().trim().max(1000).nullable().optional() }) }),
  asyncHandler(async (req, res) => {
    await svc.moveStage(ctxOf(req), req.params.id!, req.body.stageId, req.body.note ?? null, req);
    res.status(204).end();
  }),
);

companiesRouter.delete('/companies/:id', requirePermission('company.update'), validate({ params: idParams }), asyncHandler(async (req, res) => {
  await svc.deleteCompany(ctxOf(req), req.params.id!, req);
  res.status(204).end();
}));

// ───────── Contacts ─────────

companiesRouter.post('/companies/:id/contacts', requirePermission(...EDIT), validate({ params: idParams, body: svc.contactBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.addContact(ctxOf(req), req.params.id!, req.body));
}));

companiesRouter.patch(
  '/companies/:id/contacts/:contactId',
  requirePermission(...EDIT),
  validate({ params: contactParams, body: svc.contactBody.partial() }),
  asyncHandler(async (req, res) => {
    res.json(await svc.updateContact(ctxOf(req), req.params.id!, req.params.contactId!, req.body));
  }),
);

companiesRouter.delete('/companies/:id/contacts/:contactId', requirePermission(...EDIT), validate({ params: contactParams }), asyncHandler(async (req, res) => {
  await svc.deleteContact(ctxOf(req), req.params.id!, req.params.contactId!);
  res.status(204).end();
}));

// ───────── Activity timeline & follow-ups ─────────

companiesRouter.get('/companies/:id/activities', requirePermission('company.read'), validate({ params: idParams, query: pageQuery }), asyncHandler(async (req, res) => {
  const q = req.query as unknown as z.infer<typeof pageQuery>;
  res.json(await svc.listActivities(ctxOf(req), req.params.id!, q.page, q.pageSize));
}));

companiesRouter.post('/companies/:id/activities', requirePermission(...EDIT), validate({ params: idParams, body: svc.activityBody }), asyncHandler(async (req, res) => {
  await svc.addActivity(ctxOf(req), req.params.id!, req.body);
  res.status(201).end();
}));

companiesRouter.post('/companies/:id/follow-ups', requirePermission(...EDIT), validate({ params: idParams, body: svc.followUpBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await svc.addFollowUp(ctxOf(req), req.params.id!, req.body));
}));
