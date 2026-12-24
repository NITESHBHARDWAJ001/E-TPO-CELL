import { z } from 'zod';
import { eligibilityRules } from './eligibility.js';
import { bondFields, bondOrder, bondOrderMessage } from './bond.js';

const id = z.string().min(10).max(40);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const url = z.string().trim().url().max(500).refine((v) => /^https?:\/\//i.test(v), 'Must start with http:// or https://');

export const EMPLOYMENT_TYPES = ['FULL_TIME', 'INTERNSHIP', 'INTERNSHIP_PPO', 'CONTRACT'] as const;
export const STAGE_KINDS = ['SCREENING', 'ASSESSMENT', 'GROUP_DISCUSSION', 'TECHNICAL_INTERVIEW', 'HR_INTERVIEW', 'OTHER'] as const;
/** Student data a company's recruiters may be shown, beyond name, department and graduation year. */
export const RELEASABLE_FIELDS = ['CONTACT', 'ACADEMICS', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'CERTIFICATIONS', 'RESUME'] as const;
export type ReleasableField = (typeof RELEASABLE_FIELDS)[number];

export const stageInput = z.object({
  id: id.optional(),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(STAGE_KINDS).default('OTHER'),
  scheduledAt: z.coerce.date().nullable().optional(),
  venue: optText(200),
});

const driveFields = {
  companyId: id,
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(20).max(20000),
  employmentType: z.enum(EMPLOYMENT_TYPES).default('FULL_TIME'),
  locations: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  ctcMinLpa: z.number().min(0).max(1000).nullable().optional(),
  ctcMaxLpa: z.number().min(0).max(1000).nullable().optional(),
  stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
  compensationNote: optText(500),
  ...bondFields,
  requiredSkills: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  openings: z.number().int().min(1).max(100000).nullable().optional(),
  applicationDeadline: z.coerce.date().nullable().optional(),
  driveDate: z.coerce.date().nullable().optional(),
  venue: optText(200),
  seasonId: id.nullable().optional(),
  eligibilityRules: eligibilityRules.default([]),
  bypassPolicy: z.boolean().default(false),
  resumeRequired: z.boolean().default(true),
  allowWithdrawal: z.boolean().default(true),
  releasedFields: z.array(z.enum(RELEASABLE_FIELDS)).max(RELEASABLE_FIELDS.length).default([]),
};

const ctcOrder = (v: { ctcMinLpa?: number | null; ctcMaxLpa?: number | null }) => v.ctcMinLpa == null || v.ctcMaxLpa == null || v.ctcMinLpa <= v.ctcMaxLpa;

export const createDriveBody = z
  .object({ ...driveFields, stages: z.array(stageInput).min(1).max(12) })
  .refine(bondOrder, bondOrderMessage)
  .refine(ctcOrder, { message: 'Minimum CTC cannot exceed maximum CTC', path: ['ctcMaxLpa'] });

export const updateDriveBody = z
  .object(driveFields)
  .omit({ companyId: true })
  .partial()
  .refine(bondOrder, bondOrderMessage)
  .refine(ctcOrder, { message: 'Minimum CTC cannot exceed maximum CTC', path: ['ctcMaxLpa'] });

export const stagesBody = z.object({ stages: z.array(stageInput).min(1).max(12) });

export const driveListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
  status: z.enum(['DRAFT', 'PROPOSED', 'PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED']).optional(),
  companyId: z.string().max(40).optional(),
  seasonId: z.string().max(40).optional(),
});

export const driveStatusBody = z.object({ status: z.enum(['PUBLISHED', 'CLOSED', 'COMPLETED', 'CANCELLED']), note: optText(500) });

export const eligibilityListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  filter: z.enum(['eligible', 'ineligible', 'all']).default('eligible'),
  q: z.string().trim().max(120).optional(),
});
export const eligibilityPreviewBody = z.object({
  eligibilityRules,
  bypassPolicy: z.boolean().default(false),
  ctcMinLpa: z.number().min(0).max(1000).nullable().optional(),
  ctcMaxLpa: z.number().min(0).max(1000).nullable().optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
});

export const ACCEPT_RULES = ['NONE', 'ONE_JOB', 'ONE_JOB_UPGRADE'] as const;
export const policyBody = z
  .object({
    rules: eligibilityRules,
    acceptRule: z.enum(ACCEPT_RULES).optional(),
    upgradeMinPercent: z.number().min(0).max(1000).nullable().optional(),
    upgradeMinCtcLpa: z.number().min(0).max(1000).nullable().optional(),
    offerReplyDays: z.number().int().min(1).max(90).nullable().optional(),
  })
  .refine((v) => v.acceptRule !== 'ONE_JOB_UPGRADE' || v.upgradeMinPercent != null || v.upgradeMinCtcLpa != null, { message: 'Say how much better the next job has to be', path: ['upgradeMinPercent'] });

export const applyBody = z.object({ resumeId: id.nullable().optional() });

export const applicationListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(120).optional(),
  stageId: z.string().max(40).optional(),
  status: z.enum(['APPLIED', 'IN_PROCESS', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'ACTIVE']).optional(),
  released: z.enum(['true', 'false']).optional(),
});

export const OUTCOMES = ['PENDING', 'PASSED', 'FAILED', 'ABSENT', 'ON_HOLD'] as const;
export const resultsBody = z.object({
  results: z
    .array(z.object({ applicationId: id, outcome: z.enum(OUTCOMES), score: z.number().min(-1000).max(100000).nullable().optional(), remarks: optText(1000) }))
    .min(1)
    .max(1000),
});

export const releaseBody = z.object({ applicationIds: z.array(id).min(1).max(2000), release: z.boolean() });

export const panelBody = z.object({
  name: z.string().trim().min(2).max(80),
  members: z
    .array(z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(254).nullable().optional(), membershipId: id.nullable().optional() }))
    .min(1)
    .max(12),
});

export const scheduleBody = z.object({
  stageId: id,
  applicationIds: z.array(id).min(1).max(300),
  startsAt: z.coerce.date(),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  /** Minutes between consecutive slots; 0 = everyone at the same time (e.g. a group round). */
  slotGapMinutes: z.number().int().min(0).max(480).default(0),
  mode: z.enum(['IN_PERSON', 'ONLINE']).default('IN_PERSON'),
  location: optText(200),
  meetingUrl: url.nullable().optional(),
  panelId: id.nullable().optional(),
});
export const interviewUpdateBody = z.object({
  status: z.enum(['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
  scheduledAt: z.coerce.date().optional(),
  panelId: id.nullable().optional(),
  location: optText(200),
  meetingUrl: url.nullable().optional(),
});
export const feedbackBody = z.object({
  rating: z.number().int().min(1).max(5),
  recommendation: z.enum(['STRONG_YES', 'YES', 'UNDECIDED', 'NO', 'STRONG_NO']),
  comments: optText(5000),
});

export const manualAttendanceBody = z.object({ applicationIds: z.array(id).min(1).max(1000), present: z.boolean() });
export const attendCodeBody = z.object({ code: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/) });

export const OFFER_STATUSES = ['EXTENDED', 'ACCEPTED', 'DECLINED', 'REVOKED', 'JOINED', 'EXPIRED'] as const;
export const OFFER_KINDS = ['JOB', 'INTERNSHIP'] as const;
const reason = z.string().trim().min(5, 'Give a short reason (5+ characters)').max(500);
export const correctionBody = z.object({ applicationId: id, outcome: z.enum(['PASSED', 'FAILED']), reason });
export const reasonBody = z.object({ reason });
export const bulkReasonBody = z.object({ applicationIds: z.array(id).min(1).max(500), reason });
export const offerBody = z.object({
  membershipId: id,
  companyId: id.optional(),
  driveId: id.nullable().optional(),
  title: z.string().trim().min(2).max(160),
  /** Worked out from the drive when left out. */
  kind: z.enum(OFFER_KINDS).optional(),
  replyBy: z.coerce.date().nullable().optional(),
  ctcLpa: z.number().min(0).max(1000).nullable().optional(),
  stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
  location: optText(120),
  joiningDate: z.coerce.date().nullable().optional(),
  isOffCampus: z.boolean().default(false),
  notes: optText(2000),
  ...bondFields,
}).refine(bondOrder, bondOrderMessage);
export const offerUpdateBody = z.object({
  status: z.enum(['REVOKED', 'JOINED', 'EXTENDED']).optional(),
  kind: z.enum(OFFER_KINDS).optional(),
  replyBy: z.coerce.date().nullable().optional(),
  ctcLpa: z.number().min(0).max(1000).nullable().optional(),
  stipendMonthly: z.number().int().min(0).max(10_000_000).nullable().optional(),
  location: optText(120),
  joiningDate: z.coerce.date().nullable().optional(),
  notes: optText(2000),
  ...bondFields,
}).refine(bondOrder, bondOrderMessage);
export const offerListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(120).optional(),
  status: z.enum(OFFER_STATUSES).optional(),
  companyId: z.string().max(40).optional(),
  driveId: z.string().max(40).optional(),
  departmentId: z.string().max(40).optional(),
  batchId: z.string().max(40).optional(),
});
export const offerRespondBody = z.object({ decision: z.enum(['ACCEPT', 'DECLINE']), /** Proves which bond terms the student read. */ bondKey: z.string().max(40).nullable().optional() });
export const statsQuery = z.object({ batchId: z.string().max(40).optional(), seasonId: z.string().max(40).optional() });

export const seasonBody = z
  .object({
    name: z.string().trim().min(3).max(60),
    graduationYears: z.array(z.number().int().min(1990).max(2100)).min(1).max(6).transform((v) => [...new Set(v)].sort()),
    startsOn: z.coerce.date().nullable().optional(),
    endsOn: z.coerce.date().nullable().optional(),
    isCurrent: z.boolean().optional(),
  })
  .refine((v) => !v.startsOn || !v.endsOn || v.startsOn <= v.endsOn, { message: 'The season cannot end before it starts', path: ['endsOn'] });
