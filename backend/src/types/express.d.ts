import type { OrgContext } from '../rbac/context.js';

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; sessionId: string };
      ctx?: OrgContext;
      platformAdmin?: { id: string; userId: string };
    }
  }
}

export {};
