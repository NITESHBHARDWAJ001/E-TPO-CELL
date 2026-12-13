# Security audit

Date: 13 December 2026. Scope: backend API, worker, web app, Docker files and dependencies in this repository.
Method: code review, static searches, dependency audit, and an automated sweep of every organisation and platform route.
This was done by the same AI assistant that wrote the code. **It is not an independent penetration test**; get one before real student data goes in.

## Verified by test (`tests/security.int.test.ts` and others)
- Every organisation route returns 401 to anonymous callers and 404 to an administrator of another organisation.
- A plain student gets no server error on any route and succeeds only on a reviewed list of read routes.
- Platform routes are closed to organisation users.

## Reviewed, no change needed
Argon2 password hashing; refresh-token rotation with reuse detection; CSRF double-submit plus SameSite=strict; session checked on every request;
login lockout and rate limits; parameterised queries only (Prisma); no `dangerouslySetInnerHTML`; uploads checked by content, stored under random keys, never public;
CSV formula protection; push endpoints restricted to real push services; OAuth uses PKCE and single-use state; tokens encrypted at rest; AI keys server-side.

## Found and fixed
| Severity | Finding | Fix |
|---|---|---|
| High | OAuth codes, states and invitation/profile tokens were written to request logs | `lib/redact-url.ts` removes them |
| Medium | Organisation website accepted `javascript:` URLs (stored XSS when clicked) | http/https only |
| Medium | Production would start with a placeholder JWT secret, plain HTTP or insecure cookies | Startup refuses these outside localhost |
| Medium | Web app (nginx) sent no security headers | CSP, HSTS, frame, referrer and permissions headers |
| Low | Public readiness endpoint listed which integrations were configured | Removed |
| High | Vulnerable dependencies (14 advisories) | Upgraded nodemailer, react-router-dom, vitest; 5 advisories remain, below |
| Gap | No server-side proof of consent, no export or erasure | Added (see COMPLIANCE.md) |

## Remaining risks (accepted or still to do)
- `zod` 3 advisory (memory use on very large inputs): request bodies are capped at 1 MB (uploads are raw and size-capped). Upgrading to zod 4 is a large rewrite.
- `deepmerge-ts`/`effect` via the Prisma CLI: build and migration tooling, not request handling. The offered fix is a downgrade.
- Registration reveals that an email already has an account; lockout message differs after repeated failures.
- Rate limits are in memory: use a shared store if you run more than one API instance.
- Uploaded PDFs are not virus-scanned. Files and database are not encrypted by the app (enable disk encryption).
- No multi-factor authentication. Add it for Super Admin and organisation admins before production.
- Existing accounts are asked for consent by the web app; the API does not block them until they accept.
- Docker images and nginx headers have never been built or run.
- Rotate the Groq API keys and database password that were shared in chat.

- Browser-side exposure (13 Dec 2026): production bundle has no source maps or secrets. Fixed: alumni event join links and interview-template instructions were sent to students and only hidden by the screen; the dev server served backend files (including the local test logins) by path; the dev API listened on all network interfaces.
