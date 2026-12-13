/**
 * Automatic reminders, evaluated every few minutes by the job worker. Each (kind, entity, user) is logged first inside the same
 * transaction that creates the notification, so a student is never reminded twice even if two workers overlap.
 *  - interview.1h / interview.24h: scheduled interviews
 *  - deadline.24h: applications closing within a day, for students who were told about the drive and have not applied
 *  - task.24h: tasks due within a day that are not finished
 */
import { prisma } from '../lib/prisma.js';
import { notify } from './notify.js';

const HOUR = 3_600_000;

async function send(kind: string, entityId: string, userIds: string[], build: (userId: string) => Parameters<typeof notify>[0]) {
  if (!userIds.length) return 0;
  const done = new Set((await prisma.reminderLog.findMany({ where: { kind, entityId, userId: { in: userIds } }, select: { userId: true } })).map((r) => r.userId));
  const fresh = userIds.filter((u) => !done.has(u));
  let sent = 0;
  for (const userId of fresh) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.reminderLog.create({ data: { kind, entityId, userId } }); // unique key: a concurrent worker fails here and sends nothing
        await notify(build(userId), tx);
      });
      sent++;
    } catch { /* already sent by another worker */ }
  }
  return sent;
}

const when = (d: Date, now: Date) => {
  const mins = Math.max(1, Math.round((d.getTime() - now.getTime()) / 60_000));
  return mins < 90 ? `in about ${mins} minutes` : `in about ${Math.round(mins / 60)} hours`;
};

export async function runReminders(now = new Date()) {
  const counts = { interviews: 0, deadlines: 0, tasks: 0 };

  // Interviews
  const interviews = await prisma.interview.findMany({
    where: { status: 'SCHEDULED', scheduledAt: { gt: now, lte: new Date(now.getTime() + 24 * HOUR) } },
    include: { stage: { select: { name: true } }, application: { select: { driveId: true, drive: { select: { organizationId: true, title: true } }, membership: { select: { userId: true } } } } },
  });
  for (const i of interviews) {
    const soon = i.scheduledAt.getTime() - now.getTime() <= HOUR;
    if (!soon && i.scheduledAt.getTime() - now.getTime() <= 2 * HOUR) continue; // too close for a day-ahead note, the 1h one will follow
    const d = i.application.drive;
    counts.interviews += await send(soon ? 'interview.1h' : 'interview.24h', i.id, [i.application.membership.userId], () => ({
      userIds: [i.application.membership.userId], organizationId: d.organizationId, type: 'reminder.interview',
      title: `${i.stage.name} for ${d.title} ${when(i.scheduledAt, now)}`,
      body: [i.scheduledAt.toUTCString(), i.mode === 'ONLINE' ? 'Online' : i.location].filter(Boolean).join(' · '),
      link: `/app/org/${d.organizationId}/opportunities/${i.application.driveId}`, severity: 'WARNING',
    }));
  }

  // Application deadlines
  const drives = await prisma.placementDrive.findMany({
    where: { status: 'PUBLISHED', deletedAt: null, applicationDeadline: { gt: now, lte: new Date(now.getTime() + 24 * HOUR) } },
    select: { id: true, title: true, organizationId: true, applicationDeadline: true, company: { select: { name: true } } },
  });
  for (const d of drives) {
    const told = await prisma.notification.findMany({ where: { type: 'drive.published', organizationId: d.organizationId, link: { endsWith: `/opportunities/${d.id}` } }, select: { userId: true } });
    if (!told.length) continue;
    const applied = await prisma.driveApplication.findMany({ where: { driveId: d.id, membership: { userId: { in: told.map((t) => t.userId) } } }, select: { membership: { select: { userId: true } } } });
    const appliedSet = new Set(applied.map((a) => a.membership.userId));
    const targets = [...new Set(told.map((t) => t.userId))].filter((u) => !appliedSet.has(u));
    counts.deadlines += await send('deadline.24h', d.id, targets, (userId) => ({
      userIds: [userId], organizationId: d.organizationId, type: 'reminder.deadline',
      title: `Applications for ${d.title} at ${d.company.name} close ${when(d.applicationDeadline!, now)}`,
      body: 'You have not applied yet.', link: `/app/org/${d.organizationId}/opportunities/${d.id}`, severity: 'WARNING',
    }));
  }

  // Tasks
  const tasks = await prisma.taskAssignee.findMany({
    where: { status: { in: ['ASSIGNED', 'CHANGES_REQUESTED'] }, task: { status: 'ACTIVE', dueAt: { gt: now, lte: new Date(now.getTime() + 24 * HOUR) } } },
    select: { id: true, task: { select: { id: true, title: true, dueAt: true, organizationId: true } }, membership: { select: { userId: true } } },
  });
  for (const t of tasks) {
    counts.tasks += await send('task.24h', t.id, [t.membership.userId], (userId) => ({
      userIds: [userId], organizationId: t.task.organizationId, type: 'reminder.task',
      title: `Task due ${when(t.task.dueAt!, now)}: ${t.task.title}`, link: `/app/org/${t.task.organizationId}/learning/tasks/mine/${t.id}`, severity: 'WARNING',
    }));
  }
  return counts;
}
