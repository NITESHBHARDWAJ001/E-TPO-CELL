/** The student's (and alumnus's) home page: what needs an answer, what is coming up, what they can apply to. Own records only. */
import { prisma } from '../../lib/prisma.js';
import type { OrgContext } from '../../rbac/context.js';
import { myDashboard } from '../learning/paths.service.js';
import { studentList } from '../company-drive/test.service.js';
import { listOpportunities } from './applications.service.js';
import { ACTIVE_APPLICATION } from './drives.service.js';

interface Todo { kind: string; id: string; title: string; detail: string | null; at: Date | null; link: string }
interface Coming { kind: string; id: string; title: string; detail: string | null; at: Date; link: string }
const DAY = 86_400_000;

export async function myHome(ctx: OrgContext) {
  const now = new Date();
  const mine = { membershipId: ctx.membershipId };
  const applies = ctx.permissions.has('placement.application.apply');
  const prepares = ctx.permissions.has('preparation.program.read');
  const [profile, offers, reports, applications, open, prep, mentoring, referrals, events, news] = await Promise.all([
    prisma.studentProfile.findUnique({ where: { membershipId: ctx.membershipId }, select: { completeness: true, verificationStatus: true, _count: { select: { resumes: true } } } }),
    prisma.offer.findMany({ where: { ...mine, status: 'EXTENDED', OR: [{ replyBy: null }, { replyBy: { gt: now } }] }, select: { id: true, title: true, replyBy: true, company: { select: { name: true } } } }),
    prisma.offerReport.findMany({ where: { ...mine, status: { in: ['NEEDS_LETTER', 'REJECTED'] } }, select: { id: true, companyName: true, status: true } }),
    prisma.driveApplication.findMany({
      where: { ...mine, status: { in: ACTIVE_APPLICATION }, drive: { deletedAt: null, status: { in: ['PUBLISHED', 'CLOSED'] } } },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true, status: true, releasedToRecruiterAt: true,
        currentStage: { select: { id: true, name: true, scheduledAt: true, venue: true } },
        drive: { select: { id: true, title: true, driveDate: true, venue: true, company: { select: { name: true } } } },
        interviews: { where: { status: 'SCHEDULED', scheduledAt: { gt: new Date(now.getTime() - DAY) } }, select: { id: true, stageId: true, scheduledAt: true, durationMinutes: true, mode: true, location: true, stage: { select: { name: true } } } },
      },
    }),
    applies ? listOpportunities(ctx, 'open') : [],
    prepares ? myDashboard(ctx) : null,
    ctx.permissions.has('alumni.mentor') ? prisma.mentorshipRequest.count({ where: { mentorMembershipId: ctx.membershipId, status: 'PENDING' } }) : 0,
    ctx.permissions.has('alumni.referral.post') ? prisma.referralRequest.count({ where: { status: 'PENDING', opportunity: { postedByMembershipId: ctx.membershipId } } }) : 0,
    prisma.eventRegistration.findMany({ where: { ...mine, status: 'REGISTERED', event: { status: 'PUBLISHED', startsAt: { gt: now } } }, orderBy: { event: { startsAt: 'asc' } }, take: 5, select: { event: { select: { id: true, title: true, startsAt: true, location: true } } } }),
    prisma.announcement.findMany({ where: { organizationId: ctx.organizationId, recipients: { some: { userId: ctx.userId } } }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, title: true, createdAt: true } }),
  ]);

  const todo: Todo[] = [];
  for (const o of offers) todo.push({ kind: 'OFFER', id: o.id, title: `Answer your ${o.company.name} offer`, detail: o.title, at: o.replyBy, link: '/my-offers' });
  for (const r of reports) todo.push({ kind: 'REPORT', id: r.id, title: r.status === 'REJECTED' ? `Fix the ${r.companyName} offer you reported` : `Add the letter for your ${r.companyName} offer`, detail: null, at: null, link: '/my-offers' });
  for (const a of applications.filter((x) => x.releasedToRecruiterAt)) {
    const tests = await studentList(ctx, a.drive.id).catch(() => ({ items: [] })); // 404 when the college does not use company tests
    for (const t of tests.items) if (t.state === 'OPEN' || t.state === 'IN_PROGRESS') todo.push({ kind: 'TEST', id: t.id, title: `Take the ${a.drive.company.name} test`, detail: t.title, at: t.closesAt, link: `/opportunities/${a.drive.id}` });
  }
  if (prep) {
    const returned = new Set(prep.activeTasks.filter((t) => t.status === 'CHANGES_REQUESTED').map((t) => t.id));
    const soon = new Date(now.getTime() + 7 * DAY);
    for (const d of prep.deadlines) if (d.dueAt <= soon && !returned.has(d.id)) todo.push({ kind: d.kind, id: d.id, title: d.title, detail: null, at: d.dueAt, link: d.link });
    for (const t of prep.activeTasks) if (returned.has(t.id)) todo.push({ kind: 'TASK', id: t.id, title: t.title, detail: 'Your reviewer asked for changes', at: t.dueAt, link: `/learning/tasks/mine/${t.id}` });
  }
  if (applies) {
    if (!profile?._count.resumes) todo.push({ kind: 'PROFILE', id: 'resume', title: 'Upload a résumé', detail: 'Most drives ask for one', at: null, link: '/profile' });
    if (!profile || ['DRAFT', 'CHANGES_REQUESTED'].includes(profile.verificationStatus)) todo.push({ kind: 'PROFILE', id: 'verify', title: profile?.verificationStatus === 'CHANGES_REQUESTED' ? 'Fix your profile and submit it again' : 'Submit your profile for verification', detail: 'Some drives accept verified profiles only', at: null, link: '/profile' });
  }
  if (mentoring) todo.push({ kind: 'MENTORING', id: 'mentoring', title: `${mentoring} mentorship request${mentoring === 1 ? '' : 's'} to answer`, detail: null, at: null, link: '/alumni/mentorship' });
  if (referrals) todo.push({ kind: 'REFERRAL', id: 'referrals', title: `${referrals} referral request${referrals === 1 ? '' : 's'} to answer`, detail: null, at: null, link: '/alumni/referrals' });
  todo.sort((a, b) => (a.at?.getTime() ?? Infinity) - (b.at?.getTime() ?? Infinity) || 0);

  const coming: Coming[] = events.map(({ event: e }) => ({ kind: 'EVENT', id: e.id, title: e.title, detail: e.location, at: e.startsAt, link: '/alumni/events' }));
  for (const { drive: d, currentStage: s, interviews } of applications) {
    const link = `/opportunities/${d.id}`;
    for (const i of interviews) if (i.scheduledAt.getTime() + i.durationMinutes * 60_000 > now.getTime()) coming.push({ kind: 'INTERVIEW', id: i.id, title: `${i.stage.name}, ${d.company.name}`, detail: i.mode === 'ONLINE' ? 'Online' : i.location, at: i.scheduledAt, link });
    // A round or drive date stands in only while the student has no time slot of their own.
    if (interviews.some((i) => i.stageId === s?.id)) continue;
    if (s?.scheduledAt && s.scheduledAt > now) coming.push({ kind: 'ROUND', id: s.id, title: `${s.name}, ${d.company.name}`, detail: s.venue, at: s.scheduledAt, link });
    else if (d.driveDate && d.driveDate > now) coming.push({ kind: 'DRIVE', id: d.id, title: `${d.company.name} drive`, detail: d.venue, at: d.driveDate, link });
  }
  coming.sort((a, b) => a.at.getTime() - b.at.getTime());

  const canApply = open.filter((o) => o.eligible);
  return {
    todo: todo.slice(0, 10), todoCount: todo.length,
    coming: coming.slice(0, 6),
    drives: canApply.slice(0, 4).map((o) => ({ id: o.id, title: o.title, company: o.company.name, ctcMinLpa: o.ctcMinLpa, ctcMaxLpa: o.ctcMaxLpa, stipendMonthly: o.stipendMonthly, deadline: o.applicationDeadline })),
    drivesCount: canApply.length,
    applications: applications.slice(0, 5).map((a) => ({ driveId: a.drive.id, title: a.drive.title, company: a.drive.company.name, status: a.status, stage: a.currentStage?.name ?? null })),
    applicationsCount: applications.length,
    profile: profile ? { completeness: profile.completeness, status: profile.verificationStatus } : null,
    news,
  };
}
