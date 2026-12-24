/** Finds double bookings before an interview slot is saved: the same student anywhere in the college, or the same panel. */
import type { Tx } from '../../lib/prisma.js';
import { conflict } from '../../lib/errors.js';
import { formatInZone } from '../../lib/time.js';

export interface SlotToCheck { membershipId: string; at: Date }

export async function assertNoClash(tx: Tx, input: { slots: SlotToCheck[]; durationMinutes: number; panelId?: string | null; stageId: string; ignoreInterviewIds: string[]; zone: string }) {
  const { slots, zone } = input;
  if (!slots.length) return;
  const length = input.durationMinutes * 60_000;
  const first = Math.min(...slots.map((s) => s.at.getTime()));
  const last = Math.max(...slots.map((s) => s.at.getTime())) + length;
  const booked = await tx.interview.findMany({
    where: {
      status: 'SCHEDULED',
      id: { notIn: input.ignoreInterviewIds },
      scheduledAt: { gt: new Date(first - 8 * 3_600_000), lt: new Date(last) }, // no slot is longer than 8 hours
      OR: [{ application: { membershipId: { in: slots.map((s) => s.membershipId) } } }, ...(input.panelId ? [{ panelId: input.panelId }] : [])],
    },
    select: { panelId: true, stageId: true, scheduledAt: true, durationMinutes: true, application: { select: { membershipId: true, membership: { select: { user: { select: { fullName: true } } } }, drive: { select: { title: true, company: { select: { name: true } } } } } } },
  });
  const overlaps = (at: number, b: (typeof booked)[number]) => b.scheduledAt.getTime() < at + length && b.scheduledAt.getTime() + b.durationMinutes * 60_000 > at;
  const byStudent = new Map<string, typeof booked>();
  for (const b of booked) byStudent.set(b.application.membershipId, [...(byStudent.get(b.application.membershipId) ?? []), b]);
  const students = slots.flatMap((s) => (byStudent.get(s.membershipId) ?? []).filter((b) => overlaps(s.at.getTime(), b)).slice(0, 1));
  if (students.length) {
    const list = students.slice(0, 3).map((b) => `${b.application.membership.user.fullName} (${b.application.drive.company.name}, ${formatInZone(b.scheduledAt, zone)})`).join('; ');
    throw conflict(`${students.length} student${students.length === 1 ? ' already has' : 's already have'} an interview at that time: ${list}${students.length > 3 ? ` and ${students.length - 3} more` : ''}`);
  }
  // A group round puts several students in front of one panel at the same moment, which is not a clash.
  const panel = input.panelId && booked.find((b) => b.panelId === input.panelId && slots.some((s) => overlaps(s.at.getTime(), b) && !(b.stageId === input.stageId && b.scheduledAt.getTime() === s.at.getTime())));
  if (panel) throw conflict(`This panel is already interviewing at ${formatInZone(panel.scheduledAt, zone)} (${panel.application.drive.company.name}: ${panel.application.drive.title})`);
}
