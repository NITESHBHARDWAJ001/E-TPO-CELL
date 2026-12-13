/**
 * Outreach email. One recipient per message, sent from the approver's own mailbox, only to a stored company
 * contact who has not opted out. Every send is capped, logged to the company timeline and audited.
 */
import { z } from 'zod';
import type { Request } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { AppError, notFound, tooMany, badRequest } from '../../lib/errors.js';
import { audit } from '../../services/audit.js';
import type { OrgContext } from '../../rbac/context.js';
import { buildMime, gmailSend } from './google.js';

const DAY = 86_400_000;
export const sendBody = z.object({
  contactId: z.string().min(10).max(40),
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(10).max(5000),
});

const BLOCKED = ['BOUNCED', 'INVALID'];

export const FOOTER = (org: string) => `\n\n--\nSent on behalf of the placement office at ${org}. If you would rather not receive emails from us, reply and say so and we will stop.`;

export async function sendOutreach(ctx: OrgContext, companyId: string, input: z.infer<typeof sendBody>, req: Request) {
  const contact = await prisma.companyContact.findFirst({ where: { id: input.contactId, companyId, company: { organizationId: ctx.organizationId, deletedAt: null } }, include: { company: { select: { id: true, name: true } } } });
  if (!contact) throw notFound('Contact');
  if (!contact.email) throw badRequest('This contact has no email address.');
  if (contact.optedOutAt) throw new AppError(409, 'CONTACT_OPTED_OUT', 'This contact asked not to be contacted.');
  if (BLOCKED.includes(contact.verificationStatus)) throw new AppError(409, 'CONTACT_UNDELIVERABLE', 'This contact’s email is marked as bounced or invalid.');

  const since = new Date(Date.now() - DAY);
  const live = { status: { in: ['SENDING', 'SENT'] }, createdAt: { gte: since } };
  const [mine, org, last] = await Promise.all([
    prisma.outreachMessage.count({ where: { senderMembershipId: ctx.membershipId, ...live } }),
    prisma.outreachMessage.count({ where: { organizationId: ctx.organizationId, ...live } }),
    prisma.outreachMessage.findFirst({ where: { senderMembershipId: ctx.membershipId, status: { in: ['SENDING', 'SENT'] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  if (mine >= env.OUTREACH_DAILY_LIMIT_PER_USER) throw tooMany(`You have reached today’s limit of ${env.OUTREACH_DAILY_LIMIT_PER_USER} outreach emails. Try again tomorrow.`);
  if (org >= env.OUTREACH_DAILY_LIMIT_PER_ORG) throw tooMany('Your organisation has reached today’s outreach limit. Try again tomorrow.');
  const wait = last ? Math.ceil((env.OUTREACH_MIN_GAP_SECONDS * 1000 - (Date.now() - last.createdAt.getTime())) / 1000) : 0;
  if (wait > 0) throw tooMany(`Please wait ${wait} seconds before sending another email.`);

  const orgRow = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { name: true } });
  const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } });
  const text = `${input.body}${FOOTER(orgRow.name)}`;

  // Reserve the slot first so concurrent sends are counted by the caps.
  const row = await prisma.outreachMessage.create({
    data: { organizationId: ctx.organizationId, companyId, contactId: contact.id, senderMembershipId: ctx.membershipId, fromEmail: '', toEmail: contact.email, subject: input.subject, body: text, status: 'SENDING' },
  });
  try {
    const sent = await gmailSend(ctx.userId, (from) => buildMime({ from, fromName: me.fullName, to: contact.email!, toName: contact.name, subject: input.subject, text }));
    const done = await prisma.$transaction(async (tx) => {
      const m = await tx.outreachMessage.update({ where: { id: row.id }, data: { status: 'SENT', gmailMessageId: sent.id, fromEmail: sent.from, sentAt: new Date() } });
      await tx.companyActivity.create({ data: { organizationId: ctx.organizationId, companyId, kind: 'EMAIL', summary: `Email sent to ${contact.name}: ${input.subject}`, details: input.body, contactId: contact.id, actorMembershipId: ctx.membershipId, metadata: { outreachMessageId: m.id } } });
      // Audit records who, to whom and the subject, never the message body.
      await audit({ action: 'outreach.sent', entityType: 'Company', entityId: companyId, organizationId: ctx.organizationId, metadata: { contactId: contact.id, to: contact.email, subject: input.subject, outreachMessageId: m.id }, req }, tx);
      return m;
    });
    return view(done);
  } catch (e) {
    await prisma.outreachMessage.update({ where: { id: row.id }, data: { status: 'FAILED', error: (e instanceof Error ? e.message : 'Unknown error').slice(0, 300) } });
    throw e;
  }
}

function view(m: { id: string; toEmail: string; fromEmail: string; subject: string; status: string; error: string | null; createdAt: Date; sentAt: Date | null; senderMembershipId: string }) {
  return { id: m.id, to: m.toEmail, from: m.fromEmail, subject: m.subject, status: m.status, error: m.error, createdAt: m.createdAt, sentAt: m.sentAt };
}

export async function listOutreach(ctx: OrgContext, companyId: string) {
  const company = await prisma.company.findFirst({ where: { id: companyId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true } });
  if (!company) throw notFound('Company');
  const rows = await prisma.outreachMessage.findMany({ where: { organizationId: ctx.organizationId, companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
  return { items: rows.map(view) };
}

export function limits() {
  return { perUser: env.OUTREACH_DAILY_LIMIT_PER_USER, perOrganisation: env.OUTREACH_DAILY_LIMIT_PER_ORG, minGapSeconds: env.OUTREACH_MIN_GAP_SECONDS };
}
