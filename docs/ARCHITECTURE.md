# E-TPO Platform — Architecture

> AI-powered, multi-organization Training & Placement Office (TPO) and career-intelligence SaaS.
> This document is the source of truth for architectural decisions. Update it when a decision changes.

---

## 1. System overview

```
                ┌──────────────────────────── Browser ────────────────────────────┐
                │  React 18 + Vite + TS · Tailwind v4 · shadcn/ui · TanStack Query │
                │  Public site  │  Auth  │  Super-Admin console │ Org workspace    │
                └───────────────┬──────────────────────────────────────────────────┘
                                │ HTTPS  (Bearer access token · HttpOnly refresh cookie)
                ┌───────────────▼──────────────────────────────────────────────────┐
                │ Express API (Node 22, TS)                                          │
                │  helmet · CORS allow-list · rate limit · pino · zod validation     │
                │  ┌───────────────┐ ┌──────────────────┐ ┌───────────────────────┐ │
                │  │ authenticate  │→│ orgContext       │→│ requirePermission(key)│ │
                │  │ (JWT verify)  │ │ (membership+RBAC)│ │ + service-level scope │ │
                │  └───────────────┘ └──────────────────┘ └───────────────────────┘ │
                │  modules/*  (routes → controller → service → prisma)              │
                │  services/  ai (Groq/Grok) · email · storage · jobs · audit            │
                └───────┬───────────────────────────────┬───────────────────────────┘
                        │ Prisma                        │ outbound (server-only)
                ┌───────▼────────┐           ┌──────────▼────────────────────────┐
                │ PostgreSQL     │           │ Groq API · Gmail · S3 · code      │
                │ shared schema, │           │ sandbox provider (all optional)   │
                │ tenant column  │           └───────────────────────────────────┘
                └────────────────┘
       Worker process (same codebase, `npm run worker`) polls BackgroundJob rows.
```

* **Monorepo** (npm workspaces): `backend/`, `frontend/`, `docs/`.
* **No Redis** in this version. Rate limiting uses the in-process store; jobs use a
  database-backed queue (`BackgroundJob` table, `SELECT … FOR UPDATE SKIP LOCKED`).
  The `JobQueue` interface (`backend/src/services/jobs`) is the seam where BullMQ can be
  introduced later without touching business modules.

## 2. Identity model — three UserTypes

| UserType | Where it lives | Examples |
|---|---|---|
| **PLATFORM** | `PlatformAdmin` table (separate from memberships) | `PLATFORM_SUPER_ADMIN` |
| **ORGANIZATION_STAFF** | `OrganizationMembership.userType` | ORGANIZATION_ADMIN, TPO_HEAD, TPO_OFFICER, PLACEMENT_COORDINATOR, DEPARTMENT_HOD, FACULTY_COORDINATOR, MENTOR, TRAINING_COORDINATOR, INTERNSHIP_COORDINATOR, custom roles |
| **STUDENT_ALUMNI** | `OrganizationMembership.userType` | STUDENT, ALUMNI |

Key decisions:

1. **`User` has no type and no role.** A person is a `User`; their relationship to a
   college is an `OrganizationMembership` (one per user per org) carrying a `userType`
   and a `status`. The same person can be staff in one org and alumni of another.
2. **Organization is an entity, not a role.**
3. **A membership has many roles** (`MembershipRole`), each with its own **scope**.
   One person can be TPO_OFFICER + PLACEMENT_COORDINATOR + TRAINING_COORDINATOR with one
   account and one membership.
4. **Platform authority is separate.** `PlatformAdmin` rows are created only by the
   bootstrap CLI (`npm run bootstrap:super-admin`). There is no HTTP endpoint that
   creates one. Platform access never derives from organization roles, and organization
   roles never derive from platform access.
5. **Student → Alumni** is a role swap on the *same* membership (`STUDENT` revoked,
   `ALUMNI` assigned, `StudentProfile` retained, `AlumniProfile` created). The account,
   membership id and every historical record survive.
6. **Recruiters** are external parties. They are modelled as `RecruiterAccess` grants
   tied to a company and to specific drives (Phase 3), not as organization staff.

## 3. RBAC engine

### 3.1 Entities

```
Permission(key, module, description, isCritical, allowedUserTypes[], scopable)
Role(id, organizationId?, key, name, userType, isSystem, isProtected)
RolePermission(roleId, permissionId)
MembershipRole(membershipId, roleId, scopeType, departmentIds[], batchIds[],
               assignedById, assignedAt, revokedAt, revokedById)
MembershipPermissionOverride(membershipId, permissionId, effect GRANT|DENY,
               scopeType, departmentIds[], batchIds[], reason, expiresAt)
RoleAssignmentAuditLog(organizationId, actorUserId, action, targetMembershipId,
               roleId, permissionId, before, after)
```

* **System roles** have `organizationId = NULL`, `isSystem = true`. They are seeded,
  shared by every organization, and cannot be edited or deleted by organizations.
* **Custom roles** have `organizationId = <org>` and are fully managed by that org.
* `Role.userType` restricts which memberships a role can be assigned to
  (a STUDENT role cannot be put on a staff membership and vice versa).

### 3.2 Scopes

`scopeType` ∈ `ORGANIZATION | DEPARTMENT | BATCH | ASSIGNED | OWN`

| Scope | Meaning |
|---|---|
| ORGANIZATION | Every resource in the organization |
| DEPARTMENT | Resources whose `departmentId ∈ departmentIds` |
| BATCH | Resources whose `batchId ∈ batchIds` |
| ASSIGNED | Resources explicitly assigned to the member (mentees, drives, companies) |
| OWN | Resources owned by the member (`ownerUserId = me`) |

Scope is attached to the **assignment**, not to the role, so the same "Placement
Coordinator" role can be given to one person for CSE and another for ECE.

### 3.3 Effective permission calculation

```
for each active MembershipRole r (not revoked):
    for each permission p in r.role:
        effective[p].merge(r.scope)            # union of scopes
for each GRANT override g (not expired):
    effective[g.permission].merge(g.scope)
for each DENY override d (not expired):
    delete effective[d.permission]             # DENY always wins
```

**Precedence policy (documented, enforced in `rbac/engine.ts`):**

1. Explicit **DENY** override — removes the permission entirely, regardless of scope or
   how many roles grant it.
2. Explicit **GRANT** override — adds the permission with the override's scope.
3. **Role permissions** — union across all assigned roles; scopes merge (an
   ORGANIZATION scope subsumes all narrower scopes).
4. Default — no access.

### 3.4 Enforcement layers

1. `authenticate` — verifies the JWT access token.
2. `orgContext` — reads `:orgId` from the URL, **loads the caller's membership from the
   database** (never trusts the client), checks membership `ACTIVE` and organization
   `ACTIVE`, computes effective permissions, attaches `req.ctx`.
3. `requirePermission('student.profile.read')` — coarse check: caller holds the key
   with *some* scope.
4. Service layer — fine check against the specific resource with
   `assertCan(ctx, key, { departmentId, batchId, ownerUserId, assigneeIds })`, and
   list queries use `scopeWhere(ctx, key)` to build a Prisma `where` that limits rows
   to the caller's scope. Every query on organization-owned data includes
   `organizationId: ctx.organizationId`.

Frontend route/button gating uses the permission list from
`GET /api/orgs/:orgId/me` and is purely cosmetic.

### 3.5 Privilege-escalation guards (`rbac/delegation.ts`)

* **Delegation ceiling** — to create/edit a role or assign/override a permission, the
  actor must themselves hold every permission involved, with a scope at least as broad
  as the one being granted.
* **Protected roles** (`ORGANIZATION_ADMIN`) can only be assigned or revoked by a
  member who holds `ORGANIZATION_ADMIN` (or a platform admin acting via the console).
* **Last-admin guard** — the last active ORGANIZATION_ADMIN cannot be revoked/suspended.
* **No self-modification** — a member cannot change their own roles or overrides.
* **Critical permissions** (`role.*`, `organization.settings.manage`,
  `membership.manage`, `audit.read`) can only be granted with ORGANIZATION scope and
  only by an actor with the same permission at ORGANIZATION scope.
* Platform permissions are not in the organization catalogue at all.
* Every change writes a `RoleAssignmentAuditLog` row inside the same transaction.

## 4. Multi-tenancy

* Shared PostgreSQL database and schema; logical isolation via `organizationId`
  on every organization-owned table, indexed (usually as the leading column of a
  composite index).
* Organization-scoped routes are mounted under `/api/orgs/:orgId/...`. The org id in the
  URL is only a *selector*; authorization comes from the membership lookup.
* Repositories/services always receive `ctx.organizationId` from the middleware, never
  from the request body.
* Cross-tenant tests (`tests/tenant-isolation.test.ts`) assert that a member of org A
  gets `403/404` for every org-B resource.
* Organization lifecycle: `PENDING → ACTIVE ⇄ SUSPENDED → DEACTIVATED`.
  Suspended/deactivated orgs reject all org-scoped requests except for platform admins.

## 5. Organization onboarding & membership verification

```
Visitor ─► POST /api/public/organization-requests  (rate-limited, validated)
            └─ OrganizationRegistrationRequest(status=PENDING)
Super Admin ─► approve | reject | request-info
   approve (transaction):
      Organization(status=ACTIVE, slug, settings)
      Invitation(email=contact, roles=[ORGANIZATION_ADMIN], token hash, 7-day expiry)
      AuditLog + email (console provider in dev)
Admin ─► accepts invitation (must sign in/up with the invited email)
      OrganizationMembership(status=ACTIVE, userType=ORGANIZATION_STAFF)
      MembershipRole(ORGANIZATION_ADMIN, scope=ORGANIZATION)
User  ─► POST /api/memberships/join  { organizationId, userType, studentId?, … }
      membership(status=PENDING_VERIFICATION); never grants access by itself
Verifier (membership.verify) ─► approve → ACTIVE + default role (STUDENT / none for staff)
```

Verification policies live in `Organization.settings.verification`:
`allowedEmailDomains[]`, `autoApproveVerifiedDomainStudents` (only when the user's email
is *verified* and matches a domain), `requireStudentId`. Invitations bypass the queue
because they are issued by an authorized member.

## 6. Authentication

* Passwords hashed with **Argon2id** (`@node-rs/argon2`).
* **Access token**: JWT (HS256), 15 min, carries `sub` and `sid` only — no roles,
  no org ids (permissions are always resolved from the DB per request).
* **Refresh token**: 256-bit random, stored as SHA-256 hash in `Session`, sent in an
  `HttpOnly; Secure; SameSite=Strict; Path=/api/auth` cookie.
  **Rotation** on every refresh; each session belongs to a `familyId`. Re-use of a
  rotated token revokes the whole family (theft detection).
* **CSRF**: cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require the
  double-submit `X-CSRF-Token` header matching the non-HttpOnly `etpo_csrf` cookie, plus
  an Origin allow-list check. All other endpoints use the Bearer header (not ambient),
  so they are not CSRF-able.
* Login rate limit (per IP + per email) and generic error messages (no user enumeration).
* Email verification and password reset tokens are single-use, hashed, expiring.

## 7. Cross-cutting services

| Service | Location | Notes |
|---|---|---|
| Audit | `services/audit.ts` | `AuditLog` for every security-relevant action; actor, org, IP, UA, before/after |
| Email | `services/email` | `EmailProvider` interface; `ConsoleEmailProvider` (dev), `SmtpEmailProvider`, Gmail OAuth provider in Phase 6 |
| Storage | `services/storage` | `StorageProvider` interface; `LocalStorageProvider` (outside web root, served only through authorized download endpoint), S3-compatible provider later |
| AI | `services/ai` | `AIProvider` interface; `OpenAICompatibleProvider` (Groq by default with key fallback, or Grok/xAI; server-side keys), JSON-schema validated outputs via zod, timeout + retry with backoff, `AIUsageLog` |
| Jobs | `services/jobs` | `JobQueue` interface; `DbJobQueue` (BackgroundJob table) + `npm run worker` |
| Notifications | `modules/notifications` | In-app first; channel adapters (email, web-push, SMS stub) |

Optional integrations report `configured: false` in `/api/health/integrations` and the
UI shows setup instructions instead of pretending they work.

## 8. Full domain model (target)

Phase 1 tables are implemented in `backend/prisma/schema.prisma`. Later-phase tables are
specified here and added by migration as each phase lands.

| Domain | Entities | Phase |
|---|---|---|
| Identity | User, PlatformAdmin, Session, VerificationToken, Organization, OrganizationRegistrationRequest, OrganizationMembership, Invitation, Role, Permission, RolePermission, MembershipRole, MembershipPermissionOverride, RoleAssignmentAuditLog | 1 ✅ |
| Academics | Department, Batch, AcademicSession ✅ · Semester, AcademicRecord | 1–2 |
| Students | StudentProfile, StudentSkill, Project, Experience, Certification, Achievement, Resume (versioned FileAsset), CareerPreference, ProfileChangeLog, ProfileShareLink | 2 |
| Alumni | AlumniProfile, Employment, Mentorship, Referral, AlumniEvent | 2 |
| Companies | Company, CompanyContact, CompanySource, Job, HiringRequirement | 3 |
| CRM | PipelineStage (configurable), CompanyActivity, OutreachCampaign, OutreachMessage (draft→approved→sent), EmailThread, FollowUp, SuppressionEntry | 3 / 5 |
| Placement | PlacementDrive, EligibilityRule (JSON rule tree), DriveApplication, RecruitmentStage, StageResult, Interview, InterviewPanelist, InterviewFeedback, Attendance, Offer, RecruiterAccess | 3 |
| Skill dev | LearningPath, Course, Module, Resource, Assignment, TaskAssignment (hierarchical delegation via parentTaskId), Milestone, StudentProgress, Submission | 4 |
| Assessments | QuestionBank, Question, Assessment, AssessmentAttempt, AttemptAnswer, CodeExecutionRequest | 4 |
| AI | AIInterviewTemplate, AIInterviewSession, AIInterviewQuestion, AIInterviewAnswer, AIInterviewFeedback, AIUsageLog | 5 |
| System | Notification ✅, NotificationPreference, Announcement, AuditLog ✅, ConsentRecord, BackgroundJob ✅, Integration, FileAsset ✅, ContactInquiry ✅ | 1–6 |

Conventions: `cuid()` string ids; `createdAt/updatedAt` everywhere; `deletedAt` soft
delete for people-centric records (users, memberships, companies, profiles); hard
delete for transient data; Postgres enums for closed sets, `String` keys for
configurable sets (pipeline stages, recruitment stages).

## 9. Security-critical decisions (summary)

1. Tenant id from URL is a selector only; membership is always re-loaded server-side.
2. Permissions resolved per request from the DB — revocations take effect immediately.
3. DENY > GRANT > role; delegation ceiling; protected roles; last-admin guard; no self-edit.
4. Platform admin only via CLI bootstrap; no public endpoint.
5. Refresh rotation with reuse detection; HttpOnly cookie; double-submit CSRF.
6. Generic auth errors; per-IP and per-account rate limits.
7. Zod validation on every body/query/param; Prisma parameterised queries only.
8. Files stored outside any static root; downloads go through permission-checked routes
   with short-lived signed URLs.
9. AI keys and OAuth secrets never leave the backend; AI output is schema-validated and
   labelled as advisory.
10. Untrusted code is never executed in the API process (external sandbox provider only).
11. Outbound email: human approval by default, per-org daily limits, suppression list,
    duplicate detection, full audit trail.
12. Student data visibility: privacy settings per section; recruiters see only data
    released for a specific drive; public profile shows only opted-in fields.

## 10. Project structure

```
E-TPO-CELL/
├─ package.json                # npm workspaces, root scripts
├─ docker-compose.yml          # postgres + api + web (no redis)
├─ docs/  ARCHITECTURE.md · IMPLEMENTATION_CHECKLIST.md · RBAC.md · API.md
├─ DEVELOPMENT_STATUS.md
├─ backend/
│  ├─ prisma/ schema.prisma · migrations/ · seed.ts
│  ├─ scripts/ bootstrap-super-admin.ts
│  ├─ src/
│  │  ├─ config/        env.ts (zod-validated) · logger.ts
│  │  ├─ lib/           prisma.ts · errors.ts · http.ts · crypto.ts · pagination.ts
│  │  ├─ middleware/    authenticate · orgContext · requirePermission · validate · error · csrf · rateLimit
│  │  ├─ rbac/          catalogue.ts · engine.ts · delegation.ts · scope.ts
│  │  ├─ services/      audit · email · storage · ai · jobs
│  │  ├─ modules/<name>/ <name>.routes.ts · .controller.ts · .service.ts · .schemas.ts
│  │  ├─ workers/       job-worker.ts
│  │  ├─ app.ts · server.ts
│  └─ tests/
└─ frontend/
   └─ src/
      ├─ app/           providers, router, query client
      ├─ components/    ui/ (shadcn) · shared/ · layouts/ · tables/ · forms/ · brand/
      ├─ modules/       public · auth · super-admin · organization · …
      ├─ lib/           api client, auth store, permissions, utils
      └─ types/
```
