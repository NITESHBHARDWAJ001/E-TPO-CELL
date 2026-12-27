/** Phase 3 API shapes: CRM, placement drives, applications, offers, recruiter portal. */

export type StageOutcome = 'OPEN' | 'WON' | 'LOST';
export interface CrmStage { id: string; key: string | null; name: string; outcome: StageOutcome; position: number; companies: number }

export interface CompanyListItem {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  headquarters: string | null;
  tags: string[];
  nextFollowUpAt: string | null;
  updatedAt: string;
  stage: { id: string; name: string; outcome: StageOutcome } | null;
  owner: { id: string; user: { fullName: string } } | null;
  _count: { contacts: number; drives: number };
  offers: number;
  canEdit: boolean;
}

export interface DuplicateCandidate { id: string; name: string; domain: string | null; reason?: string }

export interface CompanyContact {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  isPrimary: boolean;
  verificationStatus: 'UNVERIFIED' | 'VERIFIED' | 'BOUNCED' | 'INVALID';
  optedOut: boolean;
  notes: string | null;
}

export interface FollowUp {
  id: string;
  title: string;
  dueAt: string;
  status: 'OPEN' | 'DONE' | 'CANCELLED';
  overdue?: boolean;
  company?: { id: string; name: string };
  assignee: { id: string; user: { fullName: string } } | null;
}

export interface CompanyDetail {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  careersUrl: string | null;
  linkedinUrl: string | null;
  industry: string | null;
  sizeBand: string | null;
  headquarters: string | null;
  description: string | null;
  recruitmentChannels: string[];
  tags: string[];
  notes: string | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  updatedAt: string;
  stage: { id: string; name: string; outcome: StageOutcome } | null;
  owner: { id: string; user: { fullName: string } } | null;
  contacts: CompanyContact[];
  sources: { id: string; kind: string; detail: string | null; url: string | null; createdAt: string }[];
  followUps: FollowUp[];
  drives: { id: string; title: string; status: DriveStatus; employmentType: string; ctcMinLpa: number | null; ctcMaxLpa: number | null; applicationDeadline: string | null; createdAt: string; _count: { applications: number } }[];
  recruiters: { id: string; status: string; title: string | null; user: { fullName: string; email: string } }[];
  canEdit: boolean;
  placementHistory: { totalOffers: number; uniqueStudents: number; highestCtcLpa: number | null; averageCtcLpa: number | null; byYear: { year: number; offers: number; students: number }[] };
  alumniConnections: { membershipId: string; fullName: string; department: string | null; graduationYear: number | null; title: string | null; current: boolean; linkedinUrl: string | null }[];
}

export interface Activity { id: string; kind: string; summary: string; details: string | null; occurredAt: string; actorName: string | null; contactName: string | null }

export interface Board {
  stages: { id: string; name: string; outcome: StageOutcome; companies: { id: string; name: string; industry: string | null; nextFollowUpAt: string | null; ownerName: string | null; canEdit: boolean }[] }[];
  unstaged: number;
  truncated: boolean;
}

// ───────── Eligibility ─────────

export type EligibilityRule =
  | { type: 'MIN_CGPA'; value: number; label?: string }
  | { type: 'MAX_ACTIVE_BACKLOGS'; value: number; label?: string }
  | { type: 'MAX_TOTAL_BACKLOGS'; value: number; label?: string }
  | { type: 'DEPARTMENTS'; departmentIds: string[]; label?: string }
  | { type: 'BATCHES'; batchIds: string[]; label?: string }
  | { type: 'GRADUATION_YEARS'; years: number[]; label?: string }
  | { type: 'MIN_TENTH_PERCENT'; value: number; label?: string }
  | { type: 'MIN_TWELFTH_PERCENT'; value: number; label?: string }
  | { type: 'MAX_GAP_YEARS'; value: number; label?: string }
  | { type: 'REQUIRED_SKILLS'; skills: string[]; minMatch?: number; label?: string }
  | { type: 'VERIFIED_PROFILE'; label?: string }
  | { type: 'MAX_OFFERS'; value: number; label?: string }
  | { type: 'NO_ACCEPTED_OFFER'; label?: string }
  | { type: 'ONE_JOB'; minIncreasePercent?: number; minCtcLpa?: number; label?: string }
  | { type: 'PACKAGE_UPGRADE'; minIncreasePercent?: number; minCtcLpa?: number; label?: string };
export type RuleType = EligibilityRule['type'];

export interface EligibilityCheck { type: string; source: 'POLICY' | 'DRIVE'; label: string; passed: boolean; reason: string }
export interface EligibilityVerdict { eligible: boolean; checks: EligibilityCheck[] }

// ───────── Drives ─────────

export type DriveStatus = 'DRAFT' | 'PROPOSED' | 'PUBLISHED' | 'CLOSED' | 'COMPLETED' | 'CANCELLED';
export type EmploymentType = 'FULL_TIME' | 'INTERNSHIP' | 'INTERNSHIP_PPO' | 'CONTRACT';
export type StageKind = 'SCREENING' | 'ASSESSMENT' | 'GROUP_DISCUSSION' | 'TECHNICAL_INTERVIEW' | 'HR_INTERVIEW' | 'OTHER';
export type ReleasableField = 'CONTACT' | 'ACADEMICS' | 'SKILLS' | 'PROJECTS' | 'EXPERIENCE' | 'CERTIFICATIONS' | 'RESUME';
export type Outcome = 'PENDING' | 'PASSED' | 'FAILED' | 'ABSENT' | 'ON_HOLD';
export type ApplicationStatus = 'APPLIED' | 'IN_PROCESS' | 'SELECTED' | 'REJECTED' | 'WITHDRAWN';

export interface DriveListItem {
  id: string;
  title: string;
  status: DriveStatus;
  employmentType: EmploymentType;
  ctcMinLpa: number | null;
  ctcMaxLpa: number | null;
  stipendMonthly: number | null;
  applicationDeadline: string | null;
  driveDate: string | null;
  openings: number | null;
  createdAt: string;
  publishedAt: string | null;
  company: { id: string; name: string };
  applications: number;
  selected: number;
  offers: number;
}

export interface DriveStage {
  id: string;
  name: string;
  kind: StageKind;
  scheduledAt: string | null;
  venue: string | null;
  position: number;
  resultsPublishedAt: string | null;
  active: number;
  attendance: number;
  outcomes: Partial<Record<Outcome, number>>;
}

export interface Panel { id: string; name: string; members: { name: string; email?: string | null; membershipId?: string | null }[] }

export interface DriveDetail {
  id: string;
  title: string;
  description: string;
  status: DriveStatus;
  employmentType: EmploymentType;
  locations: string[];
  ctcMinLpa: number | null;
  ctcMaxLpa: number | null;
  stipendMonthly: number | null;
  compensationNote: string | null;
  bondMonths: number | null;
  bondAmount: number | null;
  bondDocuments: string | null;
  bondNote: string | null;
  requiredSkills: string[];
  openings: number | null;
  applicationDeadline: string | null;
  driveDate: string | null;
  venue: string | null;
  bypassPolicy: boolean;
  resumeRequired: boolean;
  allowWithdrawal: boolean;
  season: { id: string; name: string } | null;
  releasedFields: ReleasableField[];
  publishedAt: string | null;
  createdAt: string;
  company: { id: string; name: string; website: string | null };
  eligibilityRules: EligibilityRule[];
  policyRules: EligibilityRule[];
  lookup: { departments: Record<string, string>; batches: Record<string, string> };
  stages: DriveStage[];
  panels: Panel[];
  counts: Partial<Record<ApplicationStatus, number>>;
  offers: number;
  activeRecruiters: number;
  proposedBy: { name: string; email: string } | null;
  access: { manage: boolean; publishResults: boolean; interviews: boolean; offers: boolean; recruiters: boolean; applications: boolean };
}

export interface EligibilityRow {
  membershipId: string;
  fullName: string;
  studentId: string | null;
  department: string | null;
  batch: string | null;
  eligible: boolean;
  failed: { label: string; reason: string }[];
  applicationStatus: ApplicationStatus | null;
}

export interface ApplicationRow {
  id: string;
  membershipId: string;
  fullName: string;
  email: string;
  studentId: string | null;
  department: string | null;
  batch: string | null;
  cgpa: number | null;
  cgpaScale: number | null;
  activeBacklogs: number;
  marksVerified: boolean;
  closedReason: string | null;
  closedNote: string | null;
  status: ApplicationStatus;
  currentStage: { id: string; name: string } | null;
  results: { stageId: string; outcome: Outcome; score: number | null; remarks: string | null; decidedByKind: string }[];
  attendedStageIds: string[];
  interviews: { id: string; stageId: string; scheduledAt: string; status: string; _count: { feedback: number } }[];
  offers: { id: string; status: OfferStatus }[];
  resume: { id: string; fileId: string; version: number } | null;
  releasedToRecruiterAt: string | null;
  appliedAt: string;
}

export interface InterviewRow {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  mode: 'IN_PERSON' | 'ONLINE';
  location: string | null;
  meetingUrl: string | null;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  stage: { id: string; name: string };
  panel: { id: string; name: string } | null;
  application: { id: string; membership: { studentId: string | null; user: { fullName: string } } };
  feedback: { id: string; authorName: string; authorKind: string; rating: number; recommendation: string; comments: string | null; createdAt: string }[];
}

export interface EligibilityPreview { students: number; eligible: number; rules: { label: string; source: string; failed: number }[] }

export interface Season { id: string; name: string; graduationYears: number[]; startsOn: string | null; endsOn: string | null; isCurrent: boolean; closedAt: string | null; drives: number }
export interface SeasonList { items: Season[]; batchYears: number[] }
export interface PlacementPolicy { rules: EligibilityRule[]; acceptRule: 'NONE' | 'ONE_JOB' | 'ONE_JOB_UPGRADE'; upgradeMinPercent: number | null; upgradeMinCtcLpa: number | null; offerReplyDays: number | null; updatedAt: string | null }

export interface PlacementStats {
  students: number;
  /** Students still looking for a campus job: the base of the placement rate. */
  looking: number;
  otherPlans: Record<string, number>;
  /** Set when these are a closed season's saved figures. */
  frozenAt: string | null;
  offeredStudents: number;
  waitingForAnswer: number;
  joined: number;
  internshipOffers: number;
  internshipStudents: number;
  totalOffers: number;
  uniquePlaced: number;
  placementRate: number | null;
  multipleOfferStudents: number;
  accepted: number;
  offCampus: number;
  highestCtcLpa: number | null;
  averageCtcLpa: number | null;
  medianCtcLpa: number | null;
  drives: Partial<Record<DriveStatus, number>>;
  byDepartment: { department: string; students: number; looking: number; offered: number; placed: number; offers: number; internships: number; rate: number | null }[];
}

// ───────── Offers ─────────

export type OfferStatus = 'EXTENDED' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'JOINED' | 'EXPIRED';
export interface Offer {
  id: string;
  title: string;
  kind: 'JOB' | 'INTERNSHIP';
  replyBy: string | null;
  verifyCode?: string | null;
  closedReason: string | null;
  /** Student view only: what accepting would close. */
  ifAccepted?: { blockedBy: string | null; offers: string[]; applications: string[] } | null;
  ctcLpa: number | null;
  stipendMonthly: number | null;
  location: string | null;
  joiningDate: string | null;
  bondMonths: number | null;
  bondAmount: number | null;
  bondDocuments: string | null;
  bondNote: string | null;
  /** Student view: identifies the bond terms shown, sent back when accepting. null = nothing to confirm. */
  bondKey?: string | null;
  status: OfferStatus;
  isOffCampus: boolean;
  notes?: string | null;
  createdAt: string;
  respondedAt: string | null;
  company: { id: string; name: string };
  drive: { id: string; title: string } | null;
  membership: { id: string; studentId: string | null; user: { fullName: string }; department: { code: string } | null; batch: { name: string } | null };
  offerLetter: { id: string; originalName: string; sizeBytes: number } | null;
}

// ───────── Student side ─────────

export interface SkillFit { percent: number; level: 'STRONG' | 'PARTIAL' | 'LOW'; matched: string[]; missing: string[] }
export interface FitResponse {
  drive: { id: string; title: string; company: string };
  fit: SkillFit | null;
  gaps: { skill: string; onResumeNotProfile: boolean; programmes: { id: string; title: string; level: string; category: string }[] }[];
  note: string;
}

export interface OpportunityListItem {
  id: string;
  title: string;
  status: DriveStatus;
  employmentType: EmploymentType;
  locations: string[];
  ctcMinLpa: number | null;
  ctcMaxLpa: number | null;
  stipendMonthly: number | null;
  bondMonths: number | null;
  publishedAt: string | null;
  applicationDeadline: string | null;
  driveDate: string | null;
  requiredSkills: string[];
  company: { id: string; name: string };
  eligible: boolean;
  failedChecks: string[];
  fit: SkillFit | null;
  application: { status: ApplicationStatus; stage: string | null } | null;
  deadlinePassed: boolean;
}

export interface Opportunity {
  id: string;
  title: string;
  description: string;
  status: DriveStatus;
  employmentType: EmploymentType;
  locations: string[];
  ctcMinLpa: number | null;
  ctcMaxLpa: number | null;
  stipendMonthly: number | null;
  compensationNote: string | null;
  bondMonths: number | null;
  bondAmount: number | null;
  bondDocuments: string | null;
  bondNote: string | null;
  requiredSkills: string[];
  openings: number | null;
  applicationDeadline: string | null;
  driveDate: string | null;
  venue: string | null;
  resumeRequired: boolean;
  allowWithdrawal: boolean;
  company: { id: string; name: string; website: string | null; careersUrl: string | null; industry: string | null; headquarters: string | null; description: string | null };
  stages: { id: string; name: string; kind: StageKind; scheduledAt: string | null; venue: string | null; position: number; resultsPublished: boolean }[];
  eligibility: EligibilityVerdict;
  canApply: boolean;
  application: {
    id: string;
    status: ApplicationStatus;
    resumeId: string | null;
    currentStageId: string | null;
    appliedAt: string;
    withdrawnAt: string | null;
    closedReason: string | null;
    closedNote: string | null;
    canWithdraw: boolean;
    results: { stageId: string; outcome: Outcome }[];
    interviews: { id: string; stageId: string; scheduledAt: string; durationMinutes: number; mode: string; location: string | null; meetingUrl: string | null; status: string }[];
    attendance: { stageId: string; createdAt: string }[];
    offers: { id: string; status: OfferStatus; title: string; ctcLpa: number | null }[];
  } | null;
}

// ───────── Recruiters ─────────

export interface RecruiterAccount { id: string; organization: { id: string; name: string }; company: { id: string; name: string } }

export interface RecruiterOverview {
  organization: { id: string; name: string };
  company: { id: string; name: string; website: string | null; careersUrl: string | null; industry: string | null; sizeBand: string | null; headquarters: string | null; description: string | null };
  drives: { id: string; title: string; status: DriveStatus; employmentType: EmploymentType; ctcMinLpa: number | null; ctcMaxLpa: number | null; applicationDeadline: string | null; driveDate: string | null; createdAt: string; releasedCandidates: number }[];
  history: { offers: number; studentsHired: number };
}

export interface RecruiterCandidate {
  id: string;
  fullName: string;
  department: string | null;
  graduationYear: number | null;
  status: ApplicationStatus;
  currentStageId: string | null;
  contact: { email: string; phone: string | null } | null;
  academics: { cgpa: number | null; cgpaScale: number; tenthPercent: number | null; twelfthPercent: number | null; diplomaPercent: number | null; activeBacklogs: number } | null;
  skills: { name: string; proficiency: string | null }[] | null;
  projects: { title: string; description: string | null; techStack: string[]; projectUrl: string | null; repoUrl: string | null }[] | null;
  experiences: { role: string; organization: string; kind: string; startDate: string; endDate: string | null; isCurrent: boolean; description: string | null }[] | null;
  certifications: { name: string; issuer: string | null; issueDate: string | null; credentialUrl: string | null }[] | null;
  resumeAvailable: boolean;
  results: { stageId: string; outcome: Outcome; score: number | null; decidedByKind: string }[];
  interviews: { id: string; stageId: string; scheduledAt: string; durationMinutes: number; mode: string; location: string | null; meetingUrl: string | null; status: string; feedback: { authorName: string; authorKind: string; rating: number; recommendation: string; comments: string | null; mine: boolean }[] }[];
}

export interface RecruiterDrive {
  id: string;
  title: string;
  description: string;
  status: DriveStatus;
  employmentType: EmploymentType;
  locations: string[];
  ctcMinLpa: number | null;
  ctcMaxLpa: number | null;
  applicationDeadline: string | null;
  driveDate: string | null;
  eligibilityRules: EligibilityRule[];
  releasedFields: ReleasableField[];
  proposedByMe: boolean;
  stages: { id: string; name: string; kind: StageKind; scheduledAt: string | null; venue: string | null; position: number; resultsPublishedAt: string | null }[];
  candidates: RecruiterCandidate[];
  total: number;
  totalShared: number;
  page: number;
  pageSize: number;
}

export interface RecruiterOffer {
  id: string;
  title: string;
  ctcLpa: number | null;
  stipendMonthly: number | null;
  location: string | null;
  joiningDate: string | null;
  status: OfferStatus;
  createdAt: string;
  drive: { id: string; title: string } | null;
  candidate: string;
  department: string | null;
}
