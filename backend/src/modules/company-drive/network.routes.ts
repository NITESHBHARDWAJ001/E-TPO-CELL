/** Company side across colleges (/api/company-network). Scoped to the signed-in person's own recruiter accounts. */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, cuidParam } from '../../lib/http.js';
import { authenticate, authOf } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as network from './network.service.js';

export const companyNetworkRouter = Router();
companyNetworkRouter.use(authenticate);

const group = z.object({ groupId: cuidParam });

companyNetworkRouter.get('/', asyncHandler(async (req, res) => {
  res.json(await network.overview(authOf(req).userId));
}));
companyNetworkRouter.post('/drives', validate({ body: network.createBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await network.createAcross(authOf(req).userId, req.body, req));
}));
companyNetworkRouter.post('/groups', validate({ body: network.groupBody }), asyncHandler(async (req, res) => {
  res.status(201).json(await network.createGroup(authOf(req).userId, req.body));
}));
companyNetworkRouter.post('/groups/:groupId/drives', validate({ params: group, body: network.memberBody }), asyncHandler(async (req, res) => {
  res.json(await network.addToGroup(authOf(req).userId, req.params.groupId!, req.body));
}));
companyNetworkRouter.delete('/groups/:groupId/drives/:driveId', validate({ params: group.extend({ driveId: cuidParam }) }), asyncHandler(async (req, res) => {
  res.json(await network.removeFromGroup(authOf(req).userId, req.params.groupId!, req.params.driveId!));
}));
companyNetworkRouter.post('/groups/:groupId/copy-test', validate({ params: group, body: network.copyBody }), asyncHandler(async (req, res) => {
  res.json(await network.copyTest(authOf(req).userId, req.params.groupId!, req.body));
}));
