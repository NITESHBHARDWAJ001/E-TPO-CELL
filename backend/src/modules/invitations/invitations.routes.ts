import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/http.js';
import { authenticate, authOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { authLimiter } from '../../middleware/security.js';
import { acceptInvitation, previewInvitation } from './invitations.service.js';

export const invitationsRouter = Router();
const tokenParams = z.object({ token: z.string().min(20).max(200) });

invitationsRouter.get(
  '/:token',
  authLimiter,
  validate({ params: tokenParams }),
  asyncHandler(async (req, res) => res.json(await previewInvitation(req.params.token!))),
);

invitationsRouter.post(
  '/:token/accept',
  authenticate,
  authLimiter,
  validate({ params: tokenParams }),
  asyncHandler(async (req, res) => res.json(await acceptInvitation(req.params.token!, authOf(req).userId, req))),
);
