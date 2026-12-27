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


## Update, 22 December 2026: placement flow, preparation and alumni work

Built, with backend tests passing (262 in 32 files) and frontend tests, type-check and build clean:
seasons and frozen figures, one-job rule, offer reply dates, result correction, recheck, clash checks, drive-day queue, students to check on, exports, marks import, career path, application pause, resume builder, My plan, calendar file, offer proof link, interview experiences, alumni detail confirmation, two-step sign-in, error log, CI file, operations guide.

Not checked yet:
- Browser check done on 23 December 2026 (staff, student, alumni, platform; mostly at phone width). Not seen on screen: season close, marks upload with a real sheet, offer accept, the live queue card on a student phone, and interview clash messages. These have backend tests only.
- Fixed 23 December 2026: the API refuses signed-in people who have not accepted the current terms (403 CONSENT_REQUIRED). Account and privacy routes stay open. To ask everyone again, change LEGAL_VERSION in backend/src/modules/privacy/consent.ts.
- The restore steps in docs/OPERATIONS.md, the Docker changes and the CI workflow have not been run.

Left out: email, WhatsApp and SMS (as asked), regional languages, SSO, S3 storage, virus scanning.

## Update, 23 December 2026: bonds, off-campus offers, questions

Built, with backend tests passing (271 in 33 files) and frontend tests, type-check and build clean:
- **Bond details** on drives, company proposals and offers: length, penalty, original documents kept, note. "Not stated" and "No bond" are kept apart. A drive's bond carries over to its offers. A student has to confirm the exact terms before accepting, and what they agreed to is kept in the audit log. Staff can edit an offer's bond; the student is told.
- **Off-campus offers reported by students** (My offers > Report an offer): details and letter go to staff with offer access over that student (Offers > Reported by students). Staff match or add the company, then it becomes a normal off-campus offer that the student accepts or declines. Nothing counts in any figure before that.
- **Ask the placement office** (`/ask`): private conversation between a student and the staff who cover them. Staff can share a reworded answer with every student, on the Common questions tab and on the drive's page. The student is not named.

Migration `20261223090000_bond_offer_reports_office_questions` has to be applied on every server (`npm run prisma:deploy`).

Browser check: report, approve, accept with a bond, ask, answer and share were done on screen. Not seen on screen: sending a reported offer back, the bond fields in the recruiter portal and company console, and notifications of these kinds as browser pushes.
Not built: attachments in questions, assigning a question to one staff member, reported offers from alumni.

## Update, 27 December 2026: student home, late eligibility, easier navigation

Built, with backend tests (276 in 34 files), frontend tests (9), type-check and build passing. No database change.
- **Student home** (`GET /my-home`): to do (offers, open company tests, tasks and assessments, reported offers, profile, mentorship and referral requests), coming up (interviews, rounds, drive days, events), drives to apply to, applications, profile, announcements. Replaces the old placeholder page for students and alumni. Staff keep theirs.
- **Late eligibility notice**: the job worker checks open drives every 30 minutes and tells students who have become eligible since publishing, once per drive. They then get deadline reminders and deadline changes too. Needs `npm run worker` to be running.
- **Navigation**: `/app` opens a person's only workspace directly (the list is at `/app?all=1`); students have a shorter menu with alumni pages folded, and My tasks and Learning reached from My preparation; "Opportunities" is now called "Drives"; search and sort on the drive list; drives already applied to appear only under My applications.

Seen in the browser: home (student, alumnus, staff), menu, search, workspace redirect. The late notice was checked by tests only.
Suggested, not built: round instructions, company questions when applying, help after a rejection, prompt to share an interview experience.
