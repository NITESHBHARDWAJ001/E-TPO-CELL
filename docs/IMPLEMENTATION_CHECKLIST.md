# Implementation Checklist

Legend: `[x]` done (backend + frontend + tested where noted) · `[~]` partial · `[ ]` not started.
A module is only ticked when its backend works end-to-end; UI-only work is never ticked.

## Phase 1 — Foundation
- [x] Monorepo (npm workspaces), TS configs, env validation, logging, health checks
- [x] Prisma schema for identity, tenancy, RBAC, academics core, audit, jobs, notifications
- [x] Initial migration SQL
- [x] Permission catalogue + system role templates seed
- [x] Super Admin CLI bootstrap (no HTTP path)
- [x] Auth: register, login, refresh rotation + reuse detection, logout, me, email verify, password reset
- [x] CSRF double-submit on cookie endpoints, rate limiting, helmet, CORS allow-list
- [x] Public organization registration request
- [x] Super Admin: review/approve/reject/request-info, org activate/suspend/deactivate, platform stats, audit log
- [x] Invitations (initial org admin + staff), acceptance flow
- [x] Join-organization requests + verification queue (domain / student-id / admin approval policy)
- [x] RBAC engine: multi-role, scopes, GRANT/DENY overrides, precedence, delegation ceiling, protected roles, last-admin guard
- [x] Custom role builder API + permission matrix UI
- [x] Role assignment with department/batch scopes, revoke, assignment history
- [x] Org context middleware (tenant isolation) + tests
- [x] Departments, batches, academic sessions CRUD
- [x] Public website (home, features, audience pages, AI, about, FAQ, contact, legal, auth pages)
- [x] App shell: sidebar, header, breadcrumbs, org switcher, notification bell, command palette
- [x] In-app notifications (basic)

## Phase 2 — Institutional management
- [x] Student profile (all sections) + completeness score
- [x] Academic records, backlogs
- [x] FileAsset storage provider (local; S3 adapter not yet implemented), resume versioning, authorized downloads
- [x] Profile verification workflow, change history
- [x] Privacy settings, public profile URL, QR code
- [x] Student → alumni transition (transactional, per student)
- [x] Alumni profiles, directory, mentorship, referrals, events
- [x] Bulk student import (CSV) with validation report
- [ ] S3 storage adapter
- [ ] Orphaned-file sweep (a file written to disk whose DB transaction then fails is not cleaned up)

## Phase 3 — CRM & Placement
- [x] Company database, contacts, sources, duplicate detection
- [x] Configurable CRM pipeline, activities, follow-ups
- [x] Placement drives, eligibility rule engine, eligible list generation
- [x] Applications, recruitment stages (custom), shortlisting, interviews, panels, feedback
- [x] QR attendance, results publication, offers (multi-offer; offers vs unique placed)
- [x] Recruiter portal + drive-scoped data release
- [x] Browser walkthrough of staff, student and recruiter flows

## Phase 4 — Skill development
- [x] Learning paths / modules / items (links, text, PDF resources) with publish workflow and audience
- [x] Hierarchical task assignment (individual / department / batch / group / path), scope-intersected, delegation with re-delegation and revoke chain
- [x] Milestones, submissions (text/link/PDF), versioned reviews (approve / request changes), progress and preparation dashboard
- [x] Question bank (MCQ single/multi, numeric, short text, coding), assessments (practice, quiz, timed, mock, company), server-enforced timer, shuffle, random selection, result visibility, analytics, manual grading
- [x] Coding questions via external sandbox provider (Judge0 adapter; manual grading when none is configured)
- [ ] Judge0 adapter verified against a live Judge0 instance (only unit/integration-tested with a stub)
- [x] Browser walkthrough of the core Phase 4 flows (including delegation; manual grading and PDF upload not covered)
- [ ] S3 storage adapter (deliberately skipped; local storage only)

## Phase 5 — AI & Intelligence
- [x] AI provider abstraction: Groq (default, multi-key fallback) or Grok; now used by the features below
- [x] AI guard layer: configured check, per-user daily quota, usage log (no prompts stored), untrusted-text fencing, zod-validated output
- [x] AI question generation (drafts only; `aiGenerated` + mandatory human review before an assessment can be published)
- [x] AI feedback drafts for submissions (reviewer edits and decides)
- [x] AI programme outline drafts ("Draft with AI" on Learning creates a DRAFT programme with modules and notes; tested; walked live)
- [x] AI mock interviews (text + browser dictation and read-aloud; no audio stored): templates, assignment, student chat, follow-ups, timer, structured feedback, faculty review, history
- [x] Resume parsing & feedback (PDF text extraction, rule checks, AI review, student-approved skill import; scanned/image PDFs and non-English résumés not handled)
- [x] Company discovery (own-data sources only: opt-in alumni directory, in-scope student experience, CRM history; AI ideas labelled unverified; no web scraping)
- [x] Student–job skill fit and gap analysis (deterministic, student-facing; no staff ranking of students; no AI)
- [x] Outreach drafts (AI draft in the compose dialog; human edits and sends)
- [ ] Reply classification (needs reading replies: restricted Gmail scope)

## Phase 6 — Production
- [x] Organisation and department analytics + CSV/PDF export (aggregates only). Platform-wide (Super Admin) analytics not built
- [ ] Notification channels & preferences, announcements
- [~] Gmail OAuth integration: connect, encrypted tokens, one-to-one approved sending with caps (tested against a stand-in for Google; NOT yet run against real Google). Reply reading and calendar not built
- [~] Docker / deployment docs (compose + Dockerfiles written, not exercised here)
- [ ] Security test pass, performance work

- [~] Browser push notifications (Web Push + service worker + per-category preferences). Built and tested against a mocked push service; not yet seen delivered in a real browser

- [x] Staff announcements (scope-limited, preview and count check, rate limit, audited)
- [x] Automatic reminders: interviews, application deadlines, task due dates

- [x] Security audit and fixes (not an independent penetration test)
- [~] Legal compliance: pages, consent, data rights built; operator details and legal review outstanding

## Company drive add-on (`docs/COMPANY_DRIVE_ADDON_PLAN.md`)
- [x] Phase 1: off-by-default switch, per-drive company access, updates with approval, company console, student progress
- [x] Phase 2: shortlisting filters, saved filters, bulk and CSV selection with preview
- [x] Phase 3: online test run by the company (Basic safeguards; no coding questions yet)
- [~] Phase 4: Standard level built (photos, face count, review, auto-deletion). Legal review needed before use; Strict level not built
- [x] Phase 5: interview scheduling, meet links, interviewer access
- [x] Phase 6: company offers with letter, office approval, reply tracking
- [x] Phase 7: one company across many colleges (grouped drives, propose to several, copy a test)
- [x] Phase 8: campus visit requests and shared calendar
