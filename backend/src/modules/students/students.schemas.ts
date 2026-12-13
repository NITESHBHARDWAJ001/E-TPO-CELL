import { z } from 'zod';

const str = (max: number) => z.string().trim().max(max);
const optStr = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === '' || v == null ? null : v));
const optUrl = z
  .string()
  .trim()
  .max(300)
  .nullish()
  .transform((v) => (v === '' || v == null ? null : v))
  .refine((v) => v == null || /^https?:\/\/[^\s]+$/i.test(v), 'Enter a full URL starting with http:// or https://');
const optDate = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v, c) => {
    if (v == null || v === '') return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) {
      c.addIssue({ code: 'custom', message: 'Invalid date' });
      return z.NEVER;
    }
    return d;
  });
const reqDate = z.string().trim().min(1, 'Required').transform((v, c) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    c.addIssue({ code: 'custom', message: 'Invalid date' });
    return z.NEVER;
  }
  return d;
});
const percent = z.coerce.number().min(0).max(100).nullish();

export const careerPreferencesSchema = z.object({
  roles: z.array(str(80).min(1)).max(10).default([]),
  locations: z.array(str(80).min(1)).max(10).default([]),
  jobTypes: z.array(z.enum(['FULL_TIME', 'INTERNSHIP', 'PPO', 'CONTRACT'])).max(4).default([]),
  expectedCtcLpa: z.coerce.number().min(0).max(500).nullish(),
  willingToRelocate: z.boolean().nullish(),
});
export type CareerPreferences = z.infer<typeof careerPreferencesSchema>;

export const profileBasicsBody = z
  .object({
    headline: optStr(160),
    about: optStr(3000),
    dateOfBirth: optDate,
    gender: z.enum(['FEMALE', 'MALE', 'NON_BINARY', 'PREFER_NOT_TO_SAY']).nullish(),
    phone: optStr(20).refine((v) => v == null || /^[+0-9 ()-]{7,20}$/.test(v), 'Enter a valid phone number'),
    currentCity: optStr(100),
    hometown: optStr(100),
    linkedinUrl: optUrl,
    githubUrl: optUrl,
    portfolioUrl: optUrl,
    careerPreferences: careerPreferencesSchema.optional(),
  })
  .partial();

/** Verification-sensitive: a student editing these resets a verified profile to DRAFT. */
export const profileAcademicsBody = z
  .object({
    cgpa: z.coerce.number().min(0).max(10).nullish(),
    cgpaScale: z.coerce.number().refine((v) => v === 4 || v === 10, 'Scale must be 4 or 10').optional(),
    tenthPercent: percent,
    twelfthPercent: percent,
    diplomaPercent: percent,
    gapYears: z.coerce.number().int().min(0).max(10).optional(),
  })
  .partial()
  .refine((v) => v.cgpa == null || v.cgpaScale == null || v.cgpa <= v.cgpaScale, { message: 'CGPA cannot exceed the scale', path: ['cgpa'] });

export const ACADEMIC_FIELDS = ['cgpa', 'cgpaScale', 'tenthPercent', 'twelfthPercent', 'diplomaPercent', 'gapYears'] as const;

// ── Repeatable sections ──
export const sectionSchemas = {
  semesters: z.object({
    semester: z.coerce.number().int().min(1).max(12),
    sgpa: z.coerce.number().min(0).max(10).nullish(),
    credits: z.coerce.number().min(0).max(60).nullish(),
    resultDate: optDate,
  }),
  backlogs: z.object({
    subjectCode: optStr(30),
    subjectName: str(160).min(2),
    semester: z.coerce.number().int().min(1).max(12),
    cleared: z.boolean().default(false),
    clearedOn: optDate,
  }),
  skills: z.object({
    name: str(60).min(1),
    category: z.enum(['TECHNICAL', 'TOOL', 'SOFT', 'LANGUAGE', 'DOMAIN']).default('TECHNICAL'),
    proficiency: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT']).default('INTERMEDIATE'),
  }),
  projects: z.object({
    title: str(160).min(2),
    description: optStr(3000),
    techStack: z.array(str(40).min(1)).max(20).default([]),
    projectUrl: optUrl,
    repoUrl: optUrl,
    startDate: optDate,
    endDate: optDate,
  }),
  experiences: z.object({
    kind: z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'FREELANCE', 'RESEARCH', 'VOLUNTEER']).default('INTERNSHIP'),
    organization: str(160).min(2),
    role: str(120).min(2),
    location: optStr(120),
    startDate: reqDate,
    endDate: optDate,
    isCurrent: z.boolean().default(false),
    description: optStr(3000),
  }),
  certifications: z.object({
    name: str(160).min(2),
    issuer: str(160).min(2),
    issueDate: optDate,
    expiryDate: optDate,
    credentialId: optStr(120),
    credentialUrl: optUrl,
  }),
  achievements: z.object({
    title: str(160).min(2),
    category: z.enum(['ACADEMIC', 'COMPETITION', 'HACKATHON', 'PUBLICATION', 'SPORTS', 'CULTURAL', 'OTHER']).default('OTHER'),
    description: optStr(2000),
    date: optDate,
  }),
} as const;
export type SectionKey = keyof typeof sectionSchemas;
export const SECTION_KEYS = Object.keys(sectionSchemas) as SectionKey[];
/** Sections whose edits are verification-sensitive. */
export const ACADEMIC_SECTIONS: SectionKey[] = ['semesters', 'backlogs'];

export const SHAREABLE_SECTIONS = ['summary', 'skills', 'projects', 'experiences', 'certifications', 'achievements', 'academics'] as const;
export const shareBody = z.object({
  sections: z.array(z.enum(SHAREABLE_SECTIONS)).min(1).max(SHAREABLE_SECTIONS.length),
  expiresInDays: z.coerce.number().int().min(1).max(365).nullish(),
});

export const verifyBody = z.object({
  decision: z.enum(['VERIFY', 'REQUEST_CHANGES']),
  note: optStr(1000),
}).refine((v) => v.decision === 'VERIFY' || (v.note && v.note.length >= 5), { message: 'Explain what needs to change', path: ['note'] });

export const studentListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  departmentId: z.string().max(40).optional(),
  batchId: z.string().max(40).optional(),
  verification: z.enum(['DRAFT', 'SUBMITTED', 'VERIFIED', 'CHANGES_REQUESTED', 'NONE']).optional(),
  hasBacklogs: z.enum(['true', 'false']).optional(),
  minCgpa: z.coerce.number().min(0).max(10).optional(),
  /** "me" = only students currently assigned to the caller as mentor. */
  mentor: z.literal('me').optional(),
});

export const transitionBody = z.object({
  membershipIds: z.array(z.string().min(10).max(40)).min(1).max(500),
  dryRun: z.boolean().default(true),
});

export const mentorAssignBody = z.object({
  mentorMembershipId: z.string().min(10).max(40),
  menteeMembershipIds: z.array(z.string().min(10).max(40)).min(1).max(200),
});

export const importBody = z.object({
  csv: z.string().min(1).max(600_000),
  fileName: z.string().max(200).optional(),
  dryRun: z.boolean().default(true),
  sendEmails: z.boolean().default(false),
});
