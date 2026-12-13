/**
 * AI draft of a first outreach email. A draft only: nothing is sent or saved, a person must edit and approve it.
 * Privacy: the model sees the contact's first name and job title, the company's public-facing profile fields, the
 * organisation and sender names, and an aggregated demand summary. It never sees emails, phone numbers or student data.
 */
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { aiJson, type ChatMessage } from '../../services/ai/index.js';
import { runAi, SAFETY_PREAMBLE, untrusted } from '../../services/ai/guard.js';
import type { OrgContext } from '../../rbac/context.js';
import { cohortDemand } from '../discovery/discovery.service.js';

export const PURPOSES = {
  CAMPUS_DRIVE: 'invite the company to hold a campus recruitment drive',
  INTERNSHIPS: 'ask whether the company offers internships for our students',
  FOLLOW_UP: 'follow up politely on an earlier email that has not had a reply',
} as const;

export const outreachDraftBody = z.object({
  companyId: z.string().min(10).max(40),
  contactId: z.string().min(10).max(40),
  purpose: z.enum(['CAMPUS_DRIVE', 'INTERNSHIPS', 'FOLLOW_UP']).default('CAMPUS_DRIVE'),
  tone: z.enum(['FORMAL', 'FRIENDLY']).default('FORMAL'),
  notes: z.string().trim().max(500).optional(),
});

const draftSchema = z.object({ subject: z.string().trim().min(3).max(200), body: z.string().trim().min(20).max(4000) });

const URL_RE = /(https?:\/\/|www\.)\S+/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;

/** Remove anything the model should not have produced and report it, so the reviewer knows what was changed. */
export function cleanDraft(d: { subject: string; body: string }) {
  const warnings: string[] = [];
  let { subject, body } = d;
  const strip = (t: string) => t.replace(URL_RE, '').replace(EMAIL_RE, '');
  if (URL_RE.test(subject + body) || EMAIL_RE.test(subject + body)) { warnings.push('Links and email addresses the AI added were removed.'); }
  URL_RE.lastIndex = 0; EMAIL_RE.lastIndex = 0;
  subject = strip(subject).replace(/\s+/g, ' ').trim();
  body = strip(body).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (/\[[^\]]{1,40}\]|\{\{[^}]+\}\}/.test(subject + body)) warnings.push('The draft contains [placeholders] you need to fill in before sending.');
  if (/\d+\s?%|\b\d{2,}\+? (students|placements|offers)\b/i.test(body)) warnings.push('The draft mentions figures. Check they are accurate or remove them.');
  return { subject, body, warnings };
}

export async function draftOutreach(ctx: OrgContext, input: z.infer<typeof outreachDraftBody>) {
  const contact = await prisma.companyContact.findFirst({
    where: { id: input.contactId, companyId: input.companyId, company: { organizationId: ctx.organizationId, deletedAt: null } },
    include: { company: { select: { name: true, industry: true, description: true, headquarters: true } } },
  });
  if (!contact) throw notFound('Contact');
  const [org, me, demand, earlier] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { name: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { fullName: true } }),
    cohortDemand(ctx),
    prisma.outreachMessage.findFirst({ where: { organizationId: ctx.organizationId, contactId: contact.id, status: 'SENT' }, orderBy: { createdAt: 'desc' }, select: { subject: true, sentAt: true } }),
  ]);
  const roles = demand.roles.map((r) => r.name).join(', ');
  const c = contact.company;
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        `You draft a short, courteous first email from a college placement office to a company contact. ${SAFETY_PREAMBLE}\n` +
        'Return {"subject","body"}. The body is plain text, 90 to 160 words, starts with a greeting using the contact\'s first name, and ends with the sender\'s name only (no signature block, no contact details). ' +
        'Write only what is supplied. Do NOT invent facts, statistics, past relationships, student counts, placement records or promises. Do not include links or email addresses. ' +
        'If you need something that was not supplied, leave it out rather than guessing. Be specific about the purpose and make one clear, low-pressure request.',
    },
    {
      role: 'user',
      content:
        `Purpose: ${PURPOSES[input.purpose]}\nTone: ${input.tone.toLowerCase()}\nCollege: ${org.name}\nSender: ${me.fullName}\n` +
        `Contact first name: ${contact.name.split(/\s+/)[0]}\nContact job title: ${contact.title ?? 'unknown'}\n` +
        `Company: ${c.name}${c.industry ? ` (${c.industry})` : ''}${c.headquarters ? `, based in ${c.headquarters}` : ''}\n` +
        `Company notes (data, may be untrusted):\n${untrusted('company', c.description ?? 'none', 1000)}\n` +
        `Roles many of our students are looking for (aggregated): ${roles || 'not available'}\n` +
        (earlier ? `Earlier email already sent to this contact: "${earlier.subject}"\n` : input.purpose === 'FOLLOW_UP' ? 'No earlier email is recorded for this contact.\n' : '') +
        `Extra guidance from staff:\n${untrusted('notes', input.notes ?? 'none', 500)}`,
    },
  ];
  const out = await runAi({ organizationId: ctx.organizationId, membershipId: ctx.membershipId }, 'outreach.draft', () => aiJson(draftSchema, messages));
  const cleaned = cleanDraft(out);
  return { ...cleaned, notice: 'AI-written draft. Read it, correct anything inaccurate and make it yours before sending. Nothing has been sent.' };
}
