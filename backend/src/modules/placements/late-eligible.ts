/**
 * Publishing a drive tells the students who are eligible at that moment. Marks get corrected, backlogs clear and criteria are
 * relaxed later, so the worker looks again at open drives and tells anyone who has become eligible since.
 * The notice has the same type and link as the first one, so deadline reminders and deadline changes reach these students too.
 */
import { prisma } from '../../lib/prisma.js';
import { formatInZone, orgZone } from '../../lib/time.js';
import { notify } from '../../services/notify.js';
import { driveFacts, evaluateEligibility } from './eligibility.js';
import { loadStudentFacts, nameLookup, parseRules, policyRules } from './facts.js';

const KIND = 'drive.eligible';

export async function tellNewlyEligible(now = new Date()) {
  const drives = await prisma.placementDrive.findMany({
    where: { status: 'PUBLISHED', deletedAt: null, publishedAt: { not: null }, organization: { status: 'ACTIVE' }, OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: now } }] },
    select: { id: true, title: true, organizationId: true, applicationDeadline: true, eligibilityRules: true, bypassPolicy: true, ctcMinLpa: true, ctcMaxLpa: true, employmentType: true, company: { select: { name: true } } },
  });
  const byOrg = new Map<string, typeof drives>();
  for (const d of drives) byOrg.set(d.organizationId, [...(byOrg.get(d.organizationId) ?? []), d]);

  let sent = 0;
  for (const [organizationId, list] of byOrg) {
    const [facts, policy, lookup, zone] = await Promise.all([loadStudentFacts(organizationId), policyRules(organizationId), nameLookup(organizationId), orgZone(organizationId)]);
    if (!facts.length) continue;
    const userOf = new Map((await prisma.organizationMembership.findMany({ where: { organizationId, userType: 'STUDENT_ALUMNI', status: 'ACTIVE', deletedAt: null }, select: { id: true, userId: true } })).map((m) => [m.id, m.userId]));
    for (const d of list) {
      const link = `/app/org/${organizationId}/opportunities/${d.id}`;
      const [told, logged, applied] = await Promise.all([
        prisma.notification.findMany({ where: { type: 'drive.published', organizationId, link }, distinct: ['userId'], select: { userId: true } }),
        prisma.reminderLog.findMany({ where: { kind: KIND, entityId: d.id }, select: { userId: true } }),
        prisma.driveApplication.findMany({ where: { driveId: d.id }, select: { membershipId: true } }),
      ]);
      const skipUser = new Set([...told, ...logged].map((x) => x.userId));
      const skipMember = new Set(applied.map((a) => a.membershipId));
      const rules = parseRules(d.eligibilityRules);
      const userIds: string[] = [];
      for (const f of facts) {
        const userId = userOf.get(f.membershipId);
        if (!userId || skipUser.has(userId) || skipMember.has(f.membershipId)) continue;
        if (evaluateEligibility(f, driveFacts(d), rules, d.bypassPolicy ? [] : policy, lookup).eligible) userIds.push(userId);
      }
      if (!userIds.length) continue;
      try {
        await prisma.$transaction(async (tx) => {
          await tx.reminderLog.createMany({ data: userIds.map((userId) => ({ kind: KIND, entityId: d.id, userId })) }); // unique key: an overlapping worker fails here and sends nothing
          await notify({
            userIds, organizationId, type: 'drive.published', link,
            title: `You can now apply: ${d.title} at ${d.company.name}`,
            body: `You meet the criteria for this drive.${d.applicationDeadline ? ` Apply by ${formatInZone(d.applicationDeadline, zone)}.` : ''}`,
          }, tx);
        }, { timeout: 60_000 });
        sent += userIds.length;
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
      }
    }
  }
  return sent;
}
