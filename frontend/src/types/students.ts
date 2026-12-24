export type VerificationStatus = 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'CHANGES_REQUESTED';
export type SectionKey = 'semesters' | 'backlogs' | 'skills' | 'projects' | 'experiences' | 'certifications' | 'achievements';
export type ShareSection = 'summary' | 'skills' | 'projects' | 'experiences' | 'certifications' | 'achievements' | 'academics';

export type CareerPath = 'SEEKING' | 'HIGHER_STUDIES' | 'OWN_BUSINESS' | 'GOVT_EXAMS' | 'NOT_INTERESTED';
export const CAREER_PATH_LABEL: Record<CareerPath, string> = { SEEKING: 'Looking for a job', HIGHER_STUDIES: 'Higher studies', OWN_BUSINESS: 'Own business', GOVT_EXAMS: 'Preparing for government exams', NOT_INTERESTED: 'Not looking for a campus job' };

export interface CareerPreferences {
  roles?: string[];
  locations?: string[];
  jobTypes?: ('FULL_TIME' | 'INTERNSHIP' | 'PPO' | 'CONTRACT')[];
  expectedCtcLpa?: number | null;
  willingToRelocate?: boolean | null;
}

export type SectionItem = { id: string } & Record<string, unknown>;

export interface ResumeEntry {
  id: string;
  version: number;
  label: string | null;
  isPrimary: boolean;
  createdAt: string;
  file: { id: string; originalName: string; sizeBytes: number; createdAt: string };
}

export interface StudentProfile {
  id: string;
  headline: string | null;
  about: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phone: string | null;
  currentCity: string | null;
  hometown: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  cgpa: number | null;
  cgpaScale: number;
  tenthPercent: number | null;
  twelfthPercent: number | null;
  diplomaPercent: number | null;
  gapYears: number;
  /** Set when the college loaded or confirmed the marks; the student can then only fill blanks. */
  marksLockedAt: string | null;
  officialActiveBacklogs: number | null;
  officialTotalBacklogs: number | null;
  careerPath: CareerPath;
  careerPathDetail: string | null;
  placementBlockedAt: string | null;
  placementBlockedUntil: string | null;
  placementBlockReason: string | null;
  careerPreferences: CareerPreferences;
  verificationStatus: VerificationStatus;
  submittedAt: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
  completeness: number;
  activeBacklogs: number;
  totalBacklogs: number;
  share: { enabled: boolean; sections: ShareSection[]; expiresAt: string | null };
  semesters: SectionItem[];
  backlogs: SectionItem[];
  skills: SectionItem[];
  projects: SectionItem[];
  experiences: SectionItem[];
  certifications: SectionItem[];
  achievements: SectionItem[];
  resumes: ResumeEntry[];
}

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  done: boolean;
}

export interface ProfileResponse {
  membership: {
    id: string;
    studentId: string | null;
    status: string;
    user: { id: string; fullName: string; email: string };
    department: { id: string; code: string; name: string } | null;
    batch: { id: string; name: string; graduationYear: number } | null;
    roles: { key: string; name: string }[];
    mentors: { assignmentId: string; membershipId: string; fullName: string }[];
    isAlumni: boolean;
  };
  profile: StudentProfile | null;
  completeness: { score: number; items: CompletenessItem[] };
  access: { self: boolean; canEdit: boolean; canVerify: boolean };
}

export interface StudentRow {
  membershipId: string;
  studentId: string | null;
  fullName: string;
  email: string;
  department: { code: string; name: string } | null;
  batch: { name: string } | null;
  stage: 'STUDENT' | 'ALUMNI' | 'OTHER';
  completeness: number;
  verificationStatus: VerificationStatus | null;
  cgpa: number | null;
  cgpaScale: number | null;
  activeBacklogs: number;
  resumes: number;
}

export interface ChangeLogEntry {
  id: string;
  actorKind: 'SELF' | 'STAFF' | 'SYSTEM';
  actorName: string | null;
  section: string;
  action: string;
  changes: unknown;
  note: string | null;
  createdAt: string;
}

export interface ImportRow {
  row: number;
  email: string;
  studentId: string | null;
  status: 'VALID' | 'INVITED' | 'SKIPPED' | 'ERROR';
  messages: string[];
}
export interface ImportResult {
  dryRun: boolean;
  importId: string | null;
  emailsQueued?: boolean;
  totalRows: number;
  valid: number;
  errors: number;
  skipped: number;
  rows: ImportRow[];
}
export interface ImportSummary {
  id: string;
  fileName: string | null;
  totalRows: number;
  validRows: number;
  invitedRows: number;
  skippedRows: number;
  emailsQueued: boolean;
  createdAt: string;
}

export interface TransitionResult {
  dryRun: boolean;
  ready: number;
  transitioned: number;
  skipped: number;
  rows: { membershipId: string; fullName: string | null; status: 'READY' | 'TRANSITIONED' | 'SKIPPED'; reason?: string }[];
}

// ── Alumni ──
export interface AlumniProfile {
  id: string;
  graduationYear: number | null;
  currentCompany: string | null;
  currentTitle: string | null;
  industry: string | null;
  location: string | null;
  linkedinUrl: string | null;
  bio: string | null;
  openToMentor: boolean;
  openToReferrals: boolean;
  mentorshipTopics: string[];
  directoryVisible: boolean;
  confirmedAt?: string | null;
  employments: { id: string; company: string; title: string; location: string | null; startDate: string; endDate: string | null; isCurrent: boolean }[];
}

export interface DirectoryEntry {
  membershipId: string;
  fullName: string;
  graduationYear: number | null;
  currentCompany: string | null;
  currentTitle: string | null;
  industry: string | null;
  location: string | null;
  linkedinUrl: string | null;
  bio: string | null;
  openToMentor: boolean;
  openToReferrals: boolean;
  mentorshipTopics: string[];
  department: { code: string; name: string } | null;
  isSelf: boolean;
}

export type MentorshipStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'COMPLETED' | 'CANCELLED';
export interface Mentorship {
  id: string;
  topic: string;
  message: string;
  status: MentorshipStatus;
  responseNote: string | null;
  createdAt: string;
  respondedAt: string | null;
  closedAt: string | null;
  counterpartEmail: string | null;
  mentor: { id: string; user: { fullName: string }; alumniProfile: { currentCompany: string | null; currentTitle: string | null; linkedinUrl: string | null } | null };
  mentee: { id: string; user: { fullName: string }; department: { code: string } | null; batch: { name: string } | null };
}

export interface Referral {
  id: string;
  company: string;
  title: string;
  location: string | null;
  description: string;
  jobUrl: string | null;
  closesAt: string | null;
  status: 'OPEN' | 'CLOSED';
  createdAt: string;
  isMine: boolean;
  postedBy: { id: string; user: { fullName: string }; alumniProfile: { currentTitle: string | null; currentCompany: string | null } | null };
  _count?: { requests: number };
  myRequest: { id: string; status: string } | null;
}
export interface ReferralDetail extends Referral {
  requests: {
    id: string;
    note: string;
    status: 'PENDING' | 'REFERRED' | 'DECLINED' | 'WITHDRAWN';
    responseNote: string | null;
    createdAt: string;
    requester: { id: string; user: { fullName: string; email: string }; department: { code: string } | null; batch: { name: string } | null };
    resume: { id: string; fileId: string; version: number } | null;
  }[];
}

export interface AlumniEvent {
  id: string;
  title: string;
  description: string;
  kind: 'TALK' | 'WEBINAR' | 'WORKSHOP' | 'MEETUP' | 'REUNION' | 'OTHER';
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  onlineUrl: string | null;
  capacity: number | null;
  audience: 'ALL' | 'STUDENTS' | 'ALUMNI';
  status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  registered: number;
  myRegistration: 'REGISTERED' | 'CANCELLED' | null;
}

export interface PublicProfile {
  fullName: string;
  organization: string;
  department: string | null;
  batch: string | null;
  graduationYear: number | null;
  verified: boolean;
  headline: string | null;
  about: string | null;
  links: { linkedinUrl: string | null; githubUrl: string | null; portfolioUrl: string | null } | null;
  academics: { cgpa: number | null; cgpaScale: number; activeBacklogs: number } | null;
  skills: SectionItem[] | null;
  projects: SectionItem[] | null;
  experiences: SectionItem[] | null;
  certifications: SectionItem[] | null;
  achievements: SectionItem[] | null;
}
