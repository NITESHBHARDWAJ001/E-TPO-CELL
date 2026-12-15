# Company Drive add-on: plan

Status: phases 1 to 8 built (13 Dec 2026), except the Strict test level. Phase 4 needs legal review before use. No coding questions yet.

## Goal
A company runs a whole campus drive, in one or many colleges, from one place. Colleges stay in control
of their students' data, and every student sees where they stand.

## A real drive, start to finish
Example: Acme Systems wants 20 software engineers from three colleges.

| # | Step | Company | Placement office (each college) | Student |
|---|---|---|---|---|
| 1 | Onboard | Accepts invitations; one company account links its colleges | Invites the company, approves the link | |
| 2 | Create the drive | Writes it once: role, pay, seats, criteria, rounds, test rules, dates | Edits if needed, approves, publishes | |
| 3 | Apply | Sees counts only | Watches applications | Applies, consents to sharing the listed fields |
| 4 | Release | Receives released applicants | Releases them | Notified |
| 5 | Shortlist | Filters, ticks or uploads CSV; previews, then confirms | Can see and override | Timeline updates after publish |
| 6 | Online test | Sets the test, window and strictness | Approves the rules, arranges labs if wanted | Does a system check, consents, takes the test |
| 7 | Review | Reads scores and integrity flags, confirms results | Publishes | Sees result |
| 8 | Interviews | Builds panels and slots, adds meet links, invites interviewers | Handles clashes and rooms | Sees slot and link |
| 9 | Interview day | Interviewers rate their own slots and mark attendance | Tracks no-shows and delays | Sees "waiting / done" |
| 10 | Final list | Proposes selections | Publishes; checks placement policy | Sees result |
| 11 | Offers | Uploads offer letters, tracks replies | Records, verifies | Accepts or declines, later joins |

### When things go wrong
| Situation | What happens |
|---|---|
| Internet drops during the test | Answers are already saved; the student rejoins with the remaining time; the gap is logged |
| Camera or screen share stops | Test pauses with a warning; repeated stops are flagged |
| Exam clash or illness | Student asks for another slot; office approves; company offers one |
| Student already placed | Placement policy blocks or warns, per college |
| Company changes a date or cancels | Office approves; affected students are notified |
| Student disputes a flag | A person reviews the evidence; the decision and reason are recorded |

## Company console
| Section | Contents |
|---|---|
| Overview | Every drive in every linked college: stage, counts, what needs action today |
| Drives | Create, rounds, criteria, updates |
| Candidates | Search, filter, shortlist, compare, notes private to the company |
| Tests | Question bank, test setup, live monitor, results and flags |
| Interviews | Panels, slots, links, interviewers, feedback |
| Offers | Offer letters, acceptance, joining |
| Team | Company users and roles: admin, recruiter, interviewer |

Each college sees only its own students and drives. No college sees another's data.

## Safe online test
| Level | Adds |
|---|---|
| Basic | Full screen; tab or window switches logged; copy, paste and right-click blocked; one active session; server timer; shuffled questions |
| Standard | Basic, plus camera on with periodic photos, whole-screen sharing required, second monitor warning |
| Strict | Standard, inside Safe Exam Browser (a free locked-down browser the student installs) |

The company picks a level; the college approves it.

### Honest limits
- A website cannot see which other programs are open. Only Strict restricts that.
- Nothing here detects a second phone or a person out of camera view reliably.
- Copy-paste blocking and detection can be defeated by a determined, skilled person.
- Standard needs desktop Chrome or Edge. Phones cannot share their screen.
- Flags never fail a student by themselves. A person decides.

### Privacy rules (required before camera or screen capture ships)
- Separate consent before each test, stating what is captured, who sees it and for how long.
- Photos, not continuous video. No face recognition.
- Private storage, access limited to named reviewers, every view logged.
- Deleted automatically after 90 days unless a dispute is open.
- A supervised lab alternative for students without a suitable device or with accessibility needs.
- Legal review of the notice and retention period.

Storage estimate at one camera and one screen photo every 30 seconds: about 11 GB per 500 students per one-hour test.

## Additive rules
1. Off by default, switched on per college; when off the new routes answer "not found".
2. New tables and new modules only. No existing column is changed, renamed or removed.
3. Existing eligibility, assessment, result and publish logic is called, not rewritten.
4. Existing tests pass unedited. Switching off restores today's behaviour and keeps the data.

Small edits to existing files: register routers, add the setting, menu items and the student timeline card.
Today's `Company` and recruiter records are per college; a new company account links them without changing them.

## Phases
| Phase | Delivers |
|---|---|
| 1. Console and status | Switch, per-drive grant, company console for one college, student timeline, updates |
| 2. Shortlisting | Filters, saved criteria, bulk and CSV shortlist with preview |
| 3. Online test | Company question bank and tests, Basic level, results confirmed by a person |
| 4. Proctoring | Standard level with consent, review screen and auto-deletion; Strict after that |
| 5. Interviews | Panels, slots, meet links, interviewer access limited to their own slots |
| 6. Offers | Offer letters and tracking in the console |
| 7. Many colleges | Linked company account, one drive and one test across colleges |
| 8. Campus visits | Date requests and shared calendar |

Not included: campus level under a university (changes student scoping), automatic meet-link creation
(needs a calendar integration), face recognition.

## Needed before real use
- Judge0 configured and verified for coding questions.
- A load test at the expected number of simultaneous test takers.
- Legal review of camera and screen capture.

## Done means (each phase)
- Tests for: switch off, company without a grant, another company, another college, unreleased student.
- Existing tests unchanged and passing.
- Checked in the browser as company, office, interviewer and student.
- `DEVELOPMENT_STATUS.md` and the checklist updated.

## Also to correct
The public "For recruiters" page says recruiters can schedule interviews and manage offers. Today they cannot.
The wording was corrected in phase 1; restore each claim when its phase ships.
