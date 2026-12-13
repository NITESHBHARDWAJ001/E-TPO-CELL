import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { audit } from '../../services/audit.js';
import { ctxOf, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as svc from './analytics.service.js';
import { tables, toCsv, toPdf } from './export.js';

export const analyticsRouter = Router({ mergeParams: true });
const orgParams = z.object({ orgId: cuidParam });
const VIEW = requirePermission('analytics.view.organization', 'analytics.view.department');

analyticsRouter.get('/analytics', VIEW, validate({ params: orgParams, query: svc.filterQuery }), asyncHandler(async (req, res) => {
  res.json(await svc.report(ctxOf(req), req.query as svc.Filters));
}));

const exportQuery = svc.filterQuery.extend({ format: z.enum(['csv', 'pdf']), table: z.string().max(30).optional() });

analyticsRouter.get('/analytics/export', requirePermission('report.export'), VIEW, validate({ params: orgParams, query: exportQuery }), asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  const { format, table, ...filters } = req.query as z.infer<typeof exportQuery>;
  const rep = await svc.report(ctx, filters);
  await audit({ action: 'analytics.exported', entityType: 'Analytics', organizationId: ctx.organizationId, metadata: { format, table: table ?? 'all', level: String(rep.level), filtered: Boolean(filters.batchId || filters.departmentId) }, req });
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'pdf') {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { name: true } });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="report-${stamp}.pdf"`);
    return res.send(await toPdf(rep, org.name));
  }
  const t = tables(rep).find((x) => x.key === (table ?? 'summary'));
  if (!t) throw notFound('Report table');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${t.key}-${stamp}.csv"`);
  res.send(toCsv(t));
}));
