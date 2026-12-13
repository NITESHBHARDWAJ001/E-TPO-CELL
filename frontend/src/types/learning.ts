// Skill development (Phase 4): programmes, milestones, tasks, reviews, assessments.

export type PathStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type PathKind = 'LEARNING_PATH' | 'COURSE';
export type Level = 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
export type ItemKind = 'VIDEO' | 'LINK' | 'NOTE' | 'PDF' | 'ASSESSMENT';

export interface PathListItem {
  id: string;
  kind: PathKind;
  title: string;
  summary: string | null;
  category: string;
  level: Level;
  estimatedHours: number | null;
  status: PathStatus;
  allowSelfEnroll: boolean;
  departmentIds: string[];
  batchIds: string[];
  moduleCount: number;
  itemCount: number;
  milestoneCount: number;
  enrolledCount?: number;
  canEdit: boolean;
  myEnrollment: { enrolledAt: string; completedAt: string | null; progress: number } | null;
}

export interface LearningItem {
  id: string;
  moduleId: string;
  kind: ItemKind;
  title: string;
  body: string | null;
  url: string | null;
  durationMinutes: number | null;
  position: number;
  file: { id: string; originalName: string; sizeBytes: number } | null;
  assessment: { id: string; title: string; status: string; durationMinutes: number | null } | null;
  completed: boolean;
}

export interface LearningModule {
  id: string;
  title: string;
  description: string | null;
  position: number;
  items: LearningItem[];
}

export interface SubmissionRow {
  id: string;
  version: number;
  text: string | null;
  linkUrl: string | null;
  status: 'SUBMITTED' | 'APPROVED' | 'CHANGES_REQUESTED';
  feedback: string | null;
  score: number | null;
  createdAt: string;
  reviewedAt: string | null;
  file: { id: string; originalName: string; sizeBytes?: number } | null;
}

export type MilestoneState = 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'COMPLETED';

export interface Milestone {
  id: string;
  title: string;
  description: string | null;
  startAt: string | null;
  dueAt: string | null;
  requiredItemIds: string[];
  submissionRequired: boolean;
  submissionInstructions: string | null;
  completionCriteria: string | null;
  mine: {
    status: MilestoneState;
    completedAt: string | null;
    feedback: string | null;
    requiredDone: number;
    requiredTotal: number;
    submissions: SubmissionRow[];
  } | null;
}

export interface PathDetail extends Omit<PathListItem, 'moduleCount' | 'itemCount' | 'milestoneCount' | 'myEnrollment'> {
  description: string | null;
  createdById: string;
  publishedAt: string | null;
  canEnrollOthers: boolean;
  canViewProgress: boolean;
  modules: LearningModule[];
  milestones: Milestone[];
  enrollment: { source: 'SELF' | 'ASSIGNED'; enrolledAt: string; completedAt: string | null; progress: number; completedItems: number; totalItems: number } | null;
}

export interface PathProgressRow {
  membershipId: string;
  fullName: string;
  studentId: string | null;
  department: string | null;
  batch: string | null;
  source: 'SELF' | 'ASSIGNED';
  enrolledAt: string;
  completedAt: string | null;
  itemsDone: number;
  progress: number;
  milestonesDone: number;
  lastActivityAt: string | null;
}

export interface PreparationDashboard {
  enrollments: { pathId: string; title: string; kind: PathKind; category: string; status: PathStatus; source: string; completedAt: string | null; progress: number; itemsDone: number; totalItems: number; milestonesTotal: number }[];
  activeTasks: { id: string; taskId: string; title: string; dueAt: string | null; status: AssigneeStatus; completionMode: CompletionMode }[];
  deadlines: { kind: 'TASK' | 'MILESTONE' | 'ASSESSMENT'; id: string; title: string; dueAt: string; link: string }[];
  completedMilestones: { title: string; pathId: string; pathTitle: string; completedAt: string | null }[];
  scores: { attemptId: string; assessmentId: string; title: string; submittedAt: string | null; status: string; percent: number | null; passed: boolean | null; pendingReview: boolean }[];
  history: { at: string; kind: 'ITEM' | 'MILESTONE' | 'ASSESSMENT'; title: string; context: string; link: string }[];
}

export interface StaffLearningOverview {
  paths: Partial<Record<PathStatus, number>>;
  enrolledStudents: number;
  pendingReviews: number;
  activeTasks: number;
  overdueAssignments: number;
  canReview: boolean;
  canAssign: boolean;
  canCreate: boolean;
}

// ───────── Tasks ─────────
export type CompletionMode = 'SUBMISSION' | 'MARK_DONE' | 'ASSESSMENT';
export type TaskStatus = 'ACTIVE' | 'CLOSED' | 'CANCELLED';
export type AssigneeStatus = 'ASSIGNED' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'COMPLETED' | 'EXCUSED';
export type TargetType = 'INDIVIDUAL' | 'DEPARTMENT' | 'BATCH' | 'GROUP' | 'PATH';

export interface TaskListItem {
  id: string;
  title: string;
  description: string | null;
  dueAt: string | null;
  status: TaskStatus;
  completionMode: CompletionMode;
  path: { id: string; title: string } | null;
  createdByName: string | null;
  mine: boolean;
  delegatedToMe: boolean;
  assigneeCount: number;
  statusCounts: Partial<Record<AssigneeStatus, number>>;
  createdAt: string;
}

export interface TaskDetail {
  id: string;
  title: string;
  description: string | null;
  instructions: string | null;
  dueAt: string | null;
  status: TaskStatus;
  completionMode: CompletionMode;
  passPercent: number | null;
  resources: { title: string; url: string }[];
  createdById: string;
  createdByName: string;
  createdAt: string;
  path: { id: string; title: string } | null;
  assessment: { id: string; title: string; status: string } | null;
  delegations: { id: string; fromMembershipId: string; toMembershipId: string; fromName: string; toName: string; note: string | null; canRedelegate: boolean; createdAt: string }[];
  targets: { id: string; type: TargetType; label: string; matched: number; assignedByName: string; createdAt: string }[];
  statusCounts: Partial<Record<AssigneeStatus, number>>;
  permissions: { canManage: boolean; canAssign: boolean; canDelegate: boolean; canReview: boolean };
}

export interface AssigneeRow {
  id: string;
  membershipId: string;
  fullName: string;
  studentId: string | null;
  department: string | null;
  batch: string | null;
  status: AssigneeStatus;
  completedAt: string | null;
  feedback: string | null;
  assignedAt: string;
  latestSubmission: SubmissionRow | null;
}

export interface MyTaskListItem {
  id: string;
  status: AssigneeStatus;
  completedAt: string | null;
  feedback: string | null;
  task: { id: string; title: string; description: string | null; dueAt: string | null; completionMode: CompletionMode; status: TaskStatus; path: { id: string; title: string } | null };
}

export interface MyTask {
  id: string;
  status: AssigneeStatus;
  completedAt: string | null;
  feedback: string | null;
  task: { id: string; title: string; description: string | null; instructions: string | null; dueAt: string | null; completionMode: CompletionMode; passPercent: number | null; resources: { title: string; url: string }[]; status: TaskStatus };
  path: { id: string; title: string } | null;
  assessment: { id: string; title: string; status: string } | null;
  bestAttempt: { id: string; percent: number | null; passed: boolean | null; pendingReview: number } | null;
  submissions: SubmissionRow[];
  canSubmit: boolean;
  canMarkDone: boolean;
}

export interface ReviewItem {
  id: string;
  kind: 'TASK' | 'MILESTONE';
  version: number;
  text: string | null;
  linkUrl: string | null;
  file: { id: string; originalName: string; sizeBytes: number } | null;
  status: SubmissionRow['status'];
  feedback: string | null;
  score: number | null;
  submittedAt: string;
  reviewedAt: string | null;
  late: boolean;
  student: { membershipId: string; fullName: string; studentId: string | null; department: string | null };
  task: { id: string; title: string; dueAt: string | null } | null;
  milestone: { id: string; title: string; submissionInstructions: string | null; completionCriteria: string | null; path: { id: string; title: string } } | null;
}

export interface StudentGroup {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  membersInMyScope: number;
  canEdit: boolean;
}

export interface DelegateCandidate {
  membershipId: string;
  fullName: string;
  email: string;
  department: string | null;
  roles: string[];
}

// ───────── Assessments ─────────
export type QuestionType = 'MCQ_SINGLE' | 'MCQ_MULTI' | 'NUMERIC' | 'SHORT_TEXT' | 'CODING';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type AssessmentKind = 'PRACTICE' | 'QUIZ' | 'TIMED_TEST' | 'MOCK_EXAM' | 'COMPANY';
export type AssessmentStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';
export type GradingState = 'AUTO' | 'PENDING_MANUAL' | 'PENDING_SANDBOX' | 'MANUAL' | 'SANDBOX';

export interface QuestionListItem {
  id: string;
  type: QuestionType;
  prompt: string;
  category: string;
  topic: string | null;
  difficulty: Difficulty;
  marks: number;
  negativeMarks: number;
  companyId: string | null;
  archivedAt: string | null;
  createdAt: string;
  usedIn: number;
  answered: boolean;
  aiGenerated?: boolean;
  reviewedAt?: string | null;
}

export interface CodingSpec {
  languages: string[];
  starterCode: Record<string, string>;
  testCases: { input: string; expectedOutput: string; hidden: boolean }[];
}

export interface QuestionDetail extends QuestionListItem {
  options: { id: string; text: string }[];
  answer: { optionIds?: string[]; value?: number; tolerance?: number; accepted?: string[]; caseSensitive?: boolean } & Partial<CodingSpec>;
  explanation: string | null;
}

export interface QuestionMeta {
  categories: string[];
  topics: string[];
  sandbox: { enabled: boolean; provider: string };
  languages: { id: string; label: string }[];
}

export interface RandomRule {
  category: string;
  difficulty?: Difficulty | null;
  topic?: string | null;
  count: number;
  marks?: number | null;
}

export interface AssessmentListItem {
  id: string;
  title: string;
  description?: string | null;
  kind: AssessmentKind;
  status: AssessmentStatus;
  durationMinutes: number | null;
  availableFrom: string | null;
  availableUntil: string | null;
  maxAttempts: number | null;
  questionCount: number;
  // staff
  selection?: 'FIXED' | 'RANDOM';
  attemptCount?: number;
  canEdit?: boolean;
  // student
  passPercent?: number | null;
  open?: boolean;
  attemptsUsed?: number;
  inProgressAttemptId?: string | null;
  bestPercent?: number | null;
}

export interface AssessmentStaffDetail {
  id: string;
  title: string;
  description: string | null;
  kind: AssessmentKind;
  status: AssessmentStatus;
  companyId: string | null;
  company: { id: string; name: string } | null;
  durationMinutes: number | null;
  availableFrom: string | null;
  availableUntil: string | null;
  maxAttempts: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  passPercent: number | null;
  resultVisibility: 'IMMEDIATE' | 'AFTER_CLOSE' | 'HIDDEN';
  showAnswers: boolean;
  selection: 'FIXED' | 'RANDOM';
  randomRules: RandomRule[];
  departmentIds: string[];
  batchIds: string[];
  questions: (Omit<QuestionListItem, 'usedIn' | 'answered' | 'companyId' | 'createdAt'> & { position: number })[];
  questionCount: number;
  attemptCount: number;
  canEdit: boolean;
  canGrade: boolean;
  sandbox: { enabled: boolean };
}

export interface AttemptSummary {
  id: string;
  attemptNumber: number;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
  startedAt: string;
  submittedAt: string | null;
  deadlineAt?: string | null;
  score?: number | null;
  maxScore?: number | null;
  percent?: number | null;
  passed?: boolean | null;
  pendingReview?: number;
}

export interface AssessmentStudentDetail {
  id: string;
  title: string;
  description: string | null;
  kind: AssessmentKind;
  status: AssessmentStatus;
  durationMinutes: number | null;
  availableFrom: string | null;
  availableUntil: string | null;
  maxAttempts: number | null;
  passPercent: number | null;
  questionCount: number;
  open: boolean;
  resultVisibility: 'IMMEDIATE' | 'AFTER_CLOSE' | 'HIDDEN';
  attemptsUsed: number;
  canStart: boolean;
  attempts: AttemptSummary[];
}

export interface AttemptQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  marks: number;
  negativeMarks: number;
  options?: { id: string; text: string }[];
  coding?: { languages: string[]; starterCode: Record<string, string>; examples: { input: string; expectedOutput: string }[]; hiddenCases: number };
  response: Record<string, unknown> | null;
  // after submission, when results are visible
  gradingState?: GradingState;
  isCorrect?: boolean | null;
  marksAwarded?: number | null;
  feedback?: string | null;
  tests?: { passed: boolean; status: string; hidden: boolean; timeMs: number | null; message?: string }[];
  // when answers are visible
  correctAnswer?: { optionIds?: string[]; value?: number; tolerance?: number; accepted?: string[] } | null;
  explanation?: string | null;
}

export interface AttemptView {
  id: string;
  attemptNumber: number;
  status: AttemptSummary['status'];
  startedAt: string;
  deadlineAt: string | null;
  submittedAt: string | null;
  serverNow: string;
  assessment: { id: string; title: string; kind: AssessmentKind; durationMinutes: number | null; passPercent: number | null };
  resultsVisible?: boolean;
  answersVisible?: boolean;
  score?: number | null;
  maxScore?: number | null;
  percent?: number | null;
  passed?: boolean | null;
  pendingReview?: number;
  questions: AttemptQuestion[];
}

export interface ResultRow extends AttemptSummary {
  student: { membershipId: string; fullName: string; email: string; department: string | null; batch: string | null };
}

export interface StaffAttemptView {
  id: string;
  attemptNumber: number;
  status: AttemptSummary['status'];
  startedAt: string;
  deadlineAt: string | null;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  percent: number | null;
  passed: boolean | null;
  pendingReview: number;
  student: { membershipId: string; fullName: string; email: string };
  canGrade: boolean;
  questions: {
    id: string;
    type: QuestionType;
    prompt: string;
    marks: number;
    negativeMarks: number;
    options?: { id: string; text: string }[];
    correctAnswer: AttemptQuestion['correctAnswer'];
    testCases?: CodingSpec['testCases'];
    explanation: string | null;
    answer: { id: string; response: Record<string, unknown>; gradingState: GradingState; isCorrect: boolean | null; marksAwarded: number | null; feedback: string | null; details: { results?: { passed: boolean; status: string; hidden: boolean; timeMs: number | null; message?: string }[]; error?: string } | null } | null;
  }[];
}

export interface AssessmentAnalytics {
  assessment: { id: string; title: string; passPercent: number | null };
  attempts: number;
  students: number;
  pendingReview: number;
  averagePercent: number | null;
  highestPercent: number | null;
  passRate: number | null;
  averageMinutes: number | null;
  distribution: { from: number; to: number; count: number }[];
  questions: { id: string; prompt: string; type: QuestionType; category: string; difficulty: Difficulty; seen: number; answered: number; correctRate: number | null; averageMarks: number | null }[];
}

export interface MyAttemptRow extends AttemptSummary {
  assessment: { id: string; title: string; kind: AssessmentKind };
}
