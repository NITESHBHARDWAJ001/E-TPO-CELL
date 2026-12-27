# E-TPO project audit

Date: 22 December 2026. Covers the current working tree, including uncommitted work.

**How it was checked.** I read the placement, offer, notification, analytics, import and deployment code, and searched for commonly expected features. The main flow problems were then reproduced with a temporary test against the test database (since deleted).

- **Proven**: I ran it and saw it happen.
- **Read**: clear from the code, but not run.

This audit was done by the same AI assistant that wrote much of the code. It does not replace an independent review or a trial with a real placement office. "Needed" in section 3 is my judgement of how Indian colleges run placements, not user research.

## 1. Verdict

The product is broad: drives, eligibility, tests, interviews, offers, company CRM, learning, alumni and company-run drives all exist. **It is not ready for a live placement season**, for three reasons:

1. Students are never emailed about shortlists, interviews or offers.
2. The placement percentage becomes wrong once students graduate.
3. Offers do not enforce "one student, one job", and published results cannot be corrected.

Fix these before adding features.

## 2. Problems in the current flow

### Critical

| # | Problem | Evidence | Fix |
|---|---|---|---|
| C1 | **No placement email.** Shortlists, interviews, results and offers go only to the in-app bell and browser push. Push has never been seen working on a real device. A student who doesn't open the site misses an interview. | Proven: 0 emails across apply, interview, result, offer and graduation. `services/notify.ts` | Send important notices by email through the job queue, with a user preference |
| C2 | **Placement rate is wrong after graduation.** Graduates leave the student count, but their offers stay in the placed count. | Proven: rate rose from 50% to **200%** when 3 of 4 students graduated. `drives.service.ts` `buildPlacementStats`, `analytics.service.ts` `buildReport` | Count by batch or season, including graduates |
| C3 | **A student can accept several offers**, and their other applications stay active. | Proven: two offers accepted, a third application still live. `offers.service.ts` `respondToOffer` | College setting: accepting one offer closes other offers and applications |
| C4 | **Published results can't be corrected.** One wrong click rejects a student for good. | Proven: 409 error when correcting a rejected student. `applications.service.ts` `recordResults` | "Correct result" action with a reason, an audit entry and a notice to the student |

### High

| # | Problem | Evidence | Fix |
|---|---|---|---|
| H1 | **"Placed" is too generous.** It counts offers not yet accepted, and internship-only offers. | Proven | Show offered, accepted and joined separately; count internships apart |
| H2 | **Office scheduling allows clashes.** The same student can be booked in two drives at once. Company-run interviews do check. | Proven: both bookings accepted | Reuse the company-side clash check |
| H3 | **Reminders show GMT, not IST.** | Proven: "13:20:09 GMT" for an interview at 6:50 pm IST. `services/reminders.ts` | Format in the college's time zone |
| H4 | **Offers have no reply-by date**, so an unanswered offer stays open for ever. | Read: no such field on `Offer` | Add a deadline, a reminder and automatic expiry |
| H5 | **Policy is checked only when applying.** A student placed later stays in every other process. | Proven with C3 | Recheck before each round and flag to staff |
| H6 | **Marks can't be imported.** The CSV carries only email, roll number, department and batch, so eligibility depends on CGPA typed by each student. The "verified profile" rule is optional. | Read: `import.service.ts` | Import CGPA, backlogs, 10th and 12th; lock those fields for students |
| H7 | **Changing a drive tells nobody.** A new date, venue or deadline sends no notice to applicants. | Read: `updateDrive` | Notify applicants when these fields change |

### Medium

| # | Problem | Evidence | Fix |
|---|---|---|---|
| M1 | A rescheduled interview may get no new reminder, because reminders are logged once per interview. | Read | Include the time in the log key |
| M2 | A student who withdraws by mistake can never apply again; a declined offer can't be reopened. | Read | Let staff reinstate, with an audit entry |
| M3 | No offers or placement figures by season. Without a batch filter, all years are mixed. | Read | Add a placement season |
| M4 | Bulk import and recording a large round may exceed the 5-second database limit. | Read, not load tested | Split into batches or a background job |
| M5 | The office can't export a drive's applicant list. Only totals can be exported; the company shortlist screen has a CSV. | Read | Add an applicant export with chosen columns, recorded in the audit log |

## 3. Features worth adding

None of these were found in the code.

### Needed for a real season

| Feature | Why it matters | Size |
|---|---|---|
| **Email, then WhatsApp or SMS, for key events** | Students check their phones, not portals. WhatsApp and SMS need a paid provider and message approval | M |
| **Placement seasons with a policy engine** | "One job", dream-company and upgrade rules, applied through the whole process, not only at apply time | L |
| **Student placement status** | Seeking, higher studies, own business, not interested. Without it the percentage includes people who never wanted a job | S |
| **NAAC, NIRF and AICTE style reports** | Colleges rebuild these in Excel every year | M |
| **Excel import and export** | Offices and companies work in Excel; today it is CSV only | S |
| **Resume bundle (ZIP) for a drive** | Often the first thing a company asks for | S |

### Would make it stand out

| Feature | Why it stands out | Size |
|---|---|---|
| **"Why not me?" planner** | You already explain failed eligibility rules. Extend it: "0.3 more CGPA opens 6 more drives", with matching practice | M |
| **At-risk list** | Final-year students with no applications or repeated round-one failures, so staff can step in early. Plain rules, not an AI score | M |
| **Interview experience bank** | Seniors record the questions asked, by company and round. Moderated, and grows more useful each year | M |
| **Drive-day mode** | One live screen: who has arrived, who is in which room, who is next. Builds on the QR attendance | L |
| **Offer letter verification** | A QR code or link that lets anyone confirm an offer is recorded by the college | M |
| **Resume builder** | Makes a clean resume from the verified profile; complements the existing resume feedback | M |
| **Calendar sync** | A calendar file or link for interviews and campus visits | S |
| **Hindi and regional languages** | Helps parents and first-generation students | L |

**If you pick only two:** the "Why not me?" planner and drive-day mode. Both build on what you have.

## 4. Security, operations and quality

| Area | Gap | Priority |
|---|---|---|
| Sign-in | No two-step sign-in, even for Super Admin and college admins. No college single sign-on | High |
| Backups | No backup or restore process in the repository | High |
| Deployment | Docker images have never been built or run. The worker container has no access to the shared file storage, so its clean-up would delete the record of a test photo but **leave the photo itself on disk** (Read) | High |
| Monitoring | No error tracking or alerts | High |
| Automated checks | No build pipeline, no frontend tests and no end-to-end tests. The backend has 238 tests | High |
| Files | Local disk only (S3 is not implemented); uploads are not virus-scanned | Medium |
| Scale | Rate limits are per process; the multi-core start has never been run | Medium |
| Privacy | Personal data export leaves out company test records and photos. Test photos need legal review before use | Medium |
| Untested with real services | Gmail, Judge0 code running, browser push, camera and screen capture | Medium |
| Dependencies | 5 high-severity advisories (`zod` and Prisma tooling), previously reviewed and accepted | Low |
| Secrets | Groq keys and the database password were shared in chat earlier. Replace them if you haven't | High |

## 5. What is already strong

- Eligibility gives a reason for every rule.
- College data is kept separate and tested; roles can be limited to a department.
- Results stay hidden until published, and staff remarks never reach students.
- AI drafts, and people approve.
- Total offers and unique students placed are counted separately.
- Main screens were measured with 30,000 students and work on phones.

## 6. Suggested order

1. **Make it correct:** C1 to C4, H1 to H3. These are mostly contained changes to existing code.
2. **Make it safe to run:** backups, two-step sign-in for admins, worker storage, error alerts, automated tests on every push.
3. **Make it fit a season:** seasons and policy, student status, marks import, offer deadlines, drive-change notices, Excel and ZIP.
4. **Pilot** with one department and one real drive, and adjust from what the office says.
5. **Make it stand out:** "Why not me?" planner, drive-day mode, interview experience bank.

Sizes: S is a contained change, M touches several screens, L is a module of its own.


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
