import { PrismaClient, Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: [...(env.isProd ? ['error' as const] : ['error' as const, 'warn' as const]), ...(env.SLOW_QUERY_MS ? [{ emit: 'event' as const, level: 'query' as const }] : [])],
    ...(env.DB_POOL_SIZE && !env.DATABASE_URL.includes('connection_limit') ? { datasourceUrl: `${env.DATABASE_URL}${env.DATABASE_URL.includes('?') ? '&' : '?'}connection_limit=${env.DB_POOL_SIZE}&pool_timeout=20` } : {}),
  });

if (env.SLOW_QUERY_MS && !globalForPrisma.prisma) {
  const limit = env.SLOW_QUERY_MS;
  (prisma as unknown as { $on: (e: 'query', cb: (q: { query: string; duration: number }) => void) => void }).$on('query', (q) => {
    if (q.duration >= limit) logger.warn({ ms: q.duration, sql: q.query.replace(/\s+/g, ' ').slice(0, 600) }, 'slow query');
  });
}

if (!env.isProd) globalForPrisma.prisma = prisma;

export type Tx = Prisma.TransactionClient;
export { Prisma };
