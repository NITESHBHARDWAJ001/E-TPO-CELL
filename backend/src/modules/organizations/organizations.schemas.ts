import { z } from 'zod';
import { DEFAULT_ZONE, isZone } from '../../lib/time.js';
import { emailSchema } from '../auth/auth.schemas.js';

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Enter a domain like college.edu.in');

export const verificationPolicySchema = z.object({
  allowedEmailDomains: z.array(domain).max(10).default([]),
  /** Students whose VERIFIED email matches an allowed domain are approved automatically. */
  autoApproveVerifiedDomainStudents: z.boolean().default(false),
  requireStudentId: z.boolean().default(true),
  allowStaffJoinRequests: z.boolean().default(true),
});

export const orgSettingsSchema = z.object({
  verification: verificationPolicySchema.default({}),
  /** Used for every date the platform writes into a message. */
  timeZone: z.string().max(60).refine(isZone, 'Unknown time zone').default(DEFAULT_ZONE),
});
export type OrgSettings = z.infer<typeof orgSettingsSchema>;

export const parseSettings = (raw: unknown): OrgSettings => {
  const r = orgSettingsSchema.safeParse(raw ?? {});
  return r.success ? r.data : orgSettingsSchema.parse({});
};

const optionalUrl = z
  .string()
  .trim()
  .url('Enter a full URL, e.g. https://college.edu')
  .max(300)
  .regex(/^https?:\/\//i, 'Must start with http:// or https://')
  .optional()
  .or(z.literal('').transform(() => undefined));

export const registrationRequestBody = z.object({
  institutionName: z.string().trim().min(3).max(200),
  institutionType: z.enum(['COLLEGE', 'UNIVERSITY', 'INSTITUTE', 'POLYTECHNIC', 'OTHER']),
  website: optionalUrl,
  officialEmailDomain: domain.optional().or(z.literal('').transform(() => undefined)),
  addressLine: z.string().trim().max(300).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  country: z.string().trim().min(2).max(100).default('India'),
  postalCode: z.string().trim().max(12).optional(),
  affiliation: z.string().trim().max(200).optional(),
  accreditation: z.string().trim().max(200).optional(),
  estimatedStudents: z.coerce.number().int().min(1).max(500000).optional(),
  contactName: z.string().trim().min(2).max(120),
  contactDesignation: z.string().trim().min(2).max(120),
  contactEmail: emailSchema,
  contactPhone: z.string().trim().max(20).regex(/^[+0-9 ()-]*$/).optional(),
  message: z.string().trim().max(2000).optional(),
  // Honeypot — real users never fill it.
  companyFax: z.string().max(0).optional(),
});

export const contactBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  organization: z.string().trim().max(200).optional(),
  role: z.string().trim().max(100).optional(),
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(10).max(4000),
  companyFax: z.string().max(0).optional(),
});

export const updateOrgBody = z.object({
  name: z.string().trim().min(3).max(200).optional(),
  shortName: z.string().trim().max(30).optional().nullable(),
  website: z.string().trim().url().max(300).regex(/^https?:\/\//i, 'Must start with http:// or https://').optional().nullable(),
  contactEmail: emailSchema.optional(),
  contactPhone: z.string().trim().max(20).optional().nullable(),
  addressLine: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  postalCode: z.string().trim().max(12).optional().nullable(),
  affiliation: z.string().trim().max(200).optional().nullable(),
  accreditation: z.string().trim().max(200).optional().nullable(),
  settings: orgSettingsSchema.optional(),
});
