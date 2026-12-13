export type InterviewKind = 'TECHNICAL' | 'HR' | 'DSA' | 'PROJECT' | 'ROLE_SPECIFIC' | 'COMPANY_SPECIFIC' | 'BEHAVIOURAL';
export type InterviewStatus = 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'EXPIRED';

export interface AiStatus {
  configured: boolean;
  provider: string | null;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
}

export interface InterviewTemplate {
  id: string;
  title: string;
  kind: InterviewKind;
  role: string | null;
  companyName: string | null;
  skills: string[];
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  questionCount: number;
  durationMinutes: number | null;
  instructions: string | null;
  departmentIds: string[];
  batchIds: string[];
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  sessionCount: number;
  averageScore?: number | null;
  scoredSessions?: number;
}

export interface InterviewSessionSummary {
  id: string;
  templateId: string | null;
  title: string | null;
  status: InterviewStatus;
  kind: InterviewKind;
  role: string | null;
  companyName: string | null;
  skills: string[];
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  questionCount: number;
  questionIndex: number;
  durationMinutes: number | null;
  dueAt: string | null;
  startedAt: string;
  deadlineAt: string | null;
  endedAt: string | null;
  feedbackStatus: 'PENDING' | 'READY' | 'FAILED';
  overallScore: number | null;
  assigned?: boolean;
  reviewCount?: number;
  student?: { fullName: string; studentId: string | null; department: string | null };
}

export interface InterviewTurn {
  id: string;
  seq: number;
  speaker: 'INTERVIEWER' | 'CANDIDATE';
  kind: 'QUESTION' | 'FOLLOW_UP' | 'ANSWER';
  content: string;
  modality?: 'TEXT' | 'VOICE';
  createdAt: string;
  evaluation?: { score: number; strengths: string[]; gaps: string[] } | null;
}

export interface InterviewDimension { score: number; comment: string }
export interface InterviewFeedback {
  summary: string;
  dimensions: Record<'technicalAccuracy' | 'conceptualUnderstanding' | 'problemSolving' | 'communication' | 'clarity' | 'completeness', InterviewDimension>;
  strengths: string[];
  improvements: string[];
  preparationTopics: string[];
}

export interface InterviewReview { id: string; comment: string; rating: number | null; createdAt: string; reviewerName: string }

export interface InterviewView {
  session: InterviewSessionSummary;
  serverNow?: string;
  turns: InterviewTurn[];
  feedback: InterviewFeedback | null;
  disclaimer: string;
  reviews: InterviewReview[];
  relatedProgrammes?: { id: string; title: string }[];
  timedOut?: boolean;
  student?: { fullName: string; email: string; studentId: string | null; department: string | null; batch: string | null };
}

export interface DraftQuestion {
  type: string;
  prompt: string;
  category: string;
  topic?: string | null;
  difficulty: string;
  explanation?: string | null;
  options?: { text: string; correct: boolean }[];
  numeric?: { value: number; tolerance: number };
  shortText?: { accepted: string[]; caseSensitive: boolean };
  coding?: { languages: string[]; starterCode: Record<string, string>; testCases: { input: string; expectedOutput: string; hidden: boolean }[] };
  [k: string]: unknown;
}
