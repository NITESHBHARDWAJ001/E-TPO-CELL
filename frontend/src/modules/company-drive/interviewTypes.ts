export interface Interviewer { id: string; name: string; email: string | null; expiresAt: string; active: boolean }
export interface InterviewPlan {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'; decisionNote: string | null; createdAt: string; stageName: string;
  durationMinutes: number; mode: 'IN_PERSON' | 'ONLINE'; location: string | null; meetingUrl: string | null;
  slots: { startsAt: string; candidate: string; interviewers: string[] }[];
}
export const RECOMMENDATIONS = { STRONG_YES: 'Strong yes', YES: 'Yes', UNDECIDED: 'Undecided', NO: 'No', STRONG_NO: 'Strong no' } as const;
export type Recommendation = keyof typeof RECOMMENDATIONS;
export const PLAN_STATUS = { PENDING: 'Waiting for the placement office', APPROVED: 'Booked', REJECTED: 'Not approved', WITHDRAWN: 'Withdrawn' } as const;
