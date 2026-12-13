import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

/** Wrap async handlers so rejected promises reach the error middleware. */
export const asyncHandler =
  <R extends Request = Request>(fn: (req: R, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req as R, res, next).catch(next);
  };

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(50).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type PaginationQuery = z.infer<typeof paginationQuery>;

export const toSkipTake = (p: { page: number; pageSize: number }) => ({
  skip: (p.page - 1) * p.pageSize,
  take: p.pageSize,
});

export const paged = <T>(items: T[], total: number, p: { page: number; pageSize: number }) => ({
  items,
  page: p.page,
  pageSize: p.pageSize,
  total,
  totalPages: Math.max(1, Math.ceil(total / p.pageSize)),
});

export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? undefined;

export const cuidParam = z.string().min(10).max(40).regex(/^[a-z0-9]+$/i, 'Invalid id');
