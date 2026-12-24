import type { Request } from 'express';
import { beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import { rateKey } from '../src/middleware/security.js';
import { addMember, createOrg, createUser, hasDb, login, resetDb } from './helpers.js';

const asReq = (authorization: string | undefined, ip = '10.0.0.1') => ({ headers: { authorization }, ip }) as unknown as Request;

describe.skipIf(!hasDb)('rate limit keys', () => {
  let token: string, other: string, userId: string;
  beforeAll(async () => {
    await resetDb();
    const org = await createOrg('Rate College');
    const a = await createUser(); const b = await createUser();
    await addMember(org.id, a.id, [{ key: 'ORGANIZATION_ADMIN' }]);
    userId = a.id;
    token = await login(a.email); other = await login(b.email);
  });

  it('counts a signed-in person on their own, even behind a shared address', () => {
    expect(rateKey(asReq(`Bearer ${token}`))).toBe(`u:${userId}`);
    expect(rateKey(asReq(`Bearer ${token}`, '10.0.0.1'))).toBe(rateKey(asReq(`Bearer ${token}`, '10.0.0.2')));
    expect(rateKey(asReq(`Bearer ${token}`))).not.toBe(rateKey(asReq(`Bearer ${other}`)));
  });

  it('counts the address when there is no valid token, so a forged one buys nothing', () => {
    expect(rateKey(asReq(undefined))).toBe('ip:10.0.0.1');
    expect(rateKey(asReq('Bearer not-a-token'))).toBe('ip:10.0.0.1');
    const forged = jwt.sign({ sid: 'x', typ: 'access' }, 'a-different-secret', { algorithm: 'HS256', subject: 'victim', issuer: 'etpo-api', audience: 'etpo-web' });
    expect(rateKey(asReq(`Bearer ${forged}`))).toBe('ip:10.0.0.1');
    void env;
  });
});
