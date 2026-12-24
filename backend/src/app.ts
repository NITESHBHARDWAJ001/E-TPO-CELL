import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { redactUrl } from './lib/redact-url.js';
import { prisma } from './lib/prisma.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { globalLimiter, networkLimiter } from './middleware/security.js';
import { googleCallbackRouter } from './modules/integrations/integrations.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { privacyAdminRouter, privacyRouter } from './modules/privacy/privacy.routes.js';
import { publicRouter } from './modules/public/public.routes.js';
import { platformRouter } from './modules/platform/platform.routes.js';
import { invitationsRouter } from './modules/invitations/invitations.routes.js';
import { recruiterInvitationsRouter, recruiterPortalRouter } from './modules/recruiters/recruiters.routes.js';
import { companyDrivePortalRouter, interviewerRouter } from './modules/company-drive/company-drive.routes.js';
import { companyNetworkRouter } from './modules/company-drive/network.routes.js';
import { membershipsRouter } from './modules/memberships/memberships.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { orgRouter } from './modules/organizations/organizations.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.isProd ? 1 : false);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Test-Session', 'X-Interviewer-Token'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  if (!env.isTest) {
    app.use(pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      serializers: {
        req: (req) => {
          const { query: _q, params: _p, ...rest } = req;
          return { ...rest, url: redactUrl(req.url), headers: { ...req.headers, referer: redactUrl(req.headers.referer) } };
        },
      },
    }));
  }
  app.use('/api', networkLimiter, globalLimiter);

  app.get('/api/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
  app.get('/api/health/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ready', database: 'ok' }); // configuration details are for platform admins only
    } catch {
      res.status(503).json({ status: 'unavailable', database: 'unreachable' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/integrations', googleCallbackRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/privacy', privacyRouter);
  app.use('/api/platform/privacy-requests', privacyAdminRouter);
  app.use('/api/platform', platformRouter);
  app.use('/api/invitations', invitationsRouter);
  app.use('/api/recruiter-invitations', recruiterInvitationsRouter);
  app.use('/api/company-network', companyNetworkRouter);
  app.use('/api/recruiter/:rid/company-drive', companyDrivePortalRouter);
  app.use('/api/recruiter', recruiterPortalRouter);
  app.use('/api/interviewer', interviewerRouter);
  app.use('/api/memberships', membershipsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/orgs/:orgId', orgRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
