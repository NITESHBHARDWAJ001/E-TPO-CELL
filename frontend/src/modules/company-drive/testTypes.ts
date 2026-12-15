export type TestQuestionType = 'MCQ_SINGLE' | 'MCQ_MULTI' | 'NUMERIC' | 'SHORT_TEXT';
export interface StoredQuestion {
  id: string; type: TestQuestionType; prompt: string; options: { id: string; text: string }[];
  answer: { optionIds?: string[]; value?: number; accepted?: string[] }; marks: number; negativeMarks: number;
}
export interface TestResult {
  id: string; applicationId: string; name: string; status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
  startedAt: string; submittedAt: string | null; score: number | null; maxScore: number | null; percent: number | null;
  flags: Record<string, number>; events: { kind: string; at: string }[];
  /** Null when this attempt did not have to send photos. */
  photos: { camera: number; screen: number } | null; holdEvidence: boolean;
}
export interface CompanyTest {
  id: string; stageId: string; title: string; instructions: string | null; durationMinutes: number; opensAt: string; closesAt: string;
  level: 'BASIC' | 'STANDARD'; questions: StoredQuestion[]; status: 'DRAFT' | 'SUBMITTED' | 'APPROVED'; decisionNote: string | null;
}
export const FLAG_LABEL: Record<string, string> = {
  TAB_HIDDEN: 'Left the tab', WINDOW_BLUR: 'Left the window', FULLSCREEN_EXIT: 'Left full screen', COPY: 'Tried to copy',
  PASTE: 'Tried to paste', CONTEXT_MENU: 'Right-clicked', REOPENED: 'Reopened the test',
  CAMERA_STOPPED: 'Camera stopped', SCREEN_STOPPED: 'Screen sharing stopped', SECOND_SCREEN: 'Second screen connected',
  NO_FACE: 'No face visible', MANY_FACES: 'More than one face', FACE_CHECK_UNAVAILABLE: 'Face check did not run',
};
export const photoSummary = (p: TestResult['photos']) => (p ? `${p.camera} camera, ${p.screen} screen` : 'None required');
export const flagLabel = (kind: string) => FLAG_LABEL[kind] ?? kind;
export const flagSummary = (flags: Record<string, number>) => Object.entries(flags).map(([k, n]) => `${flagLabel(k)} ×${n}`).join(', ') || 'None';
