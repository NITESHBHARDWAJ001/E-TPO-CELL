# E-TPO — Multi-organization Career Intelligence Platform

Monorepo (npm workspaces):

| Path | What |
|---|---|
| `backend/` | Express + TypeScript + Prisma (PostgreSQL) API, DB-backed job worker |
| `frontend/` | React + Vite + Tailwind v4 + TanStack Query web app |
| `docs/ARCHITECTURE.md` | Architecture, identity/RBAC model, tenancy, security decisions |
| `docs/IMPLEMENTATION_CHECKLIST.md` | Module checklist by phase |
| `DEVELOPMENT_STATUS.md` | What is built, verified, and still open |

## Requirements

- Node.js 22+
- PostgreSQL 15+ (17 tested for schema generation)
- No Redis. Background jobs live in the `BackgroundJob` table.

## Local setup

```powershell
npm install
Copy-Item backend/.env.example backend/.env
```

Edit `backend/.env`:

- `DATABASE_URL`: your PostgreSQL connection string.
- `JWT_ACCESS_SECRET`: at least 32 random characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- `CORS_ORIGINS` / `APP_URL`: the web origin (default `http://localhost:5173`). Add each extra dev origin, comma-separated.

Then create the schema, seed permissions and system roles, and create the first Super Admin:

```powershell
npm run prisma:deploy -w backend
npm run db:seed -w backend
npm run bootstrap:super-admin -w backend
```

The bootstrap script is the **only** way to create a platform admin. There is no HTTP endpoint for it. It refuses to run if an admin exists, unless you pass `-- --add`.

Run:

```powershell
npm run dev:api
npm run dev:web
npm run worker -w backend
```

The web app is on http://localhost:5173 and proxies `/api` to http://localhost:4000.

To try placement flows locally, create a test student in an organization (dev only; needs `DEV_TEST_STUDENT2_EMAIL` with a `.localhost` address and `DEV_TEST_STUDENT2_PASSWORD` in `backend/.env`):

```powershell
cd backend; npx tsx scripts/dev/create-test-student.ts <orgId> 8.1
```

Recruiters are invited from a company's **Recruiters** tab. With `EMAIL_PROVIDER=console` the invitation link is printed in the API log. Recruiters are not organization members: they use the portal at `/app/recruiter/:id` and see only the candidates and fields the placement office releases for each drive.

## Environment variables

All backend variables are documented in [`backend/.env.example`](backend/.env.example). The ones you must set:

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL |
| `JWT_ACCESS_SECRET` | yes | ≥ 32 chars |
| `CORS_ORIGINS`, `APP_URL` | yes | Browser origin(s); also used by the CSRF origin check and in email links |
| `COOKIE_SECURE` | prod | `true` behind HTTPS |
| `EMAIL_PROVIDER`, `SMTP_*` | no | `console` logs emails instead of sending them |
| `AI_PROVIDER`, `GROQ_API_KEY`, `GROQ_FALLBACK_KEYS`, `GROQ_DEFAULT_MODEL` | no | Server-side only. Groq by default (`AI_PROVIDER=grok` + `GROK_API_KEY` switches to xAI). Fallback keys are tried when a key is rejected or rate limited. Without a key, AI features report "not configured". Check connectivity with `npm run ai:ping -w backend`. |
| `STORAGE_PROVIDER`, `STORAGE_LOCAL_DIR` | no | Where uploaded files (résumés) are kept. Only `local` is implemented. The directory must not be served statically; files are streamed only through authorised API endpoints. |
| `TEST_DATABASE_URL` | tests | A **disposable** database. The integration tests truncate every table. |

The frontend needs no env vars. AI keys never reach the browser.

## Tests

```powershell
npm test
```

- RBAC engine unit tests always run.
- Integration tests (auth, tenancy, RBAC delegation) run only when `TEST_DATABASE_URL` is set. Apply the migrations to that database first: `$env:DATABASE_URL=$env:TEST_DATABASE_URL; npm run prisma:deploy -w backend`.

Typecheck everything with `npm run typecheck`.

## Docker

Create a root `.env` (not committed):

```
POSTGRES_PASSWORD=<strong password>
JWT_ACCESS_SECRET=<48+ random chars>
APP_URL=http://localhost:8080
```

Then:

```powershell
docker compose up -d --build
docker compose exec api npx tsx scripts/bootstrap-super-admin.ts
```

- Services: `db` (Postgres 17), `api` (runs migrations and the idempotent seed on start), `worker` (job runner), `web` (nginx serving the SPA and proxying `/api`, port 8080).
- The SPA and API share one origin, so the refresh cookie stays `SameSite=Strict`.
- For production, put TLS in front of `web`, set `APP_URL` to the https origin, and set `COOKIE_SECURE=true`.
- Uploaded files live in the `storage` volume and are never served as public static files.

> The Docker files have not been built in this environment (Docker was not installed). Treat them as unverified until `docker compose up --build` succeeds.

## Security notes

See `docs/ARCHITECTURE.md` §Security decisions. In short:

- Authorization is enforced on the backend for every request. Frontend `can()` checks only hide UI.
- Organization IDs in URLs are always re-validated against the caller's membership.
- Refresh tokens rotate, with reuse detection.
- AI calls happen server-side only.
- Bulk email has safeguards. A student CSV import is a dry run first. Emails go out only when the importer explicitly asks, as background jobs spaced 2 seconds apart with a dedupe key, so a retry never double-sends. Nothing is emailed unless the worker is running.
- Uploaded documents are private. Access is checked on every download, and downloads by anyone other than the owner are audited. Public share links never include contact details or files.
- Student code is never executed in the API process.
