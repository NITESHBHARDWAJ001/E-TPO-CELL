import { formatDateTime } from '@/lib/utils';
import type { InterviewPlan } from './interviewTypes';

/** The slots in one request, shown the same way to the company and the placement office. */
export function PlanSlots({ plan }: { plan: InterviewPlan }) {
  return (
    <div className="text-xs text-muted-foreground">
      <div>{plan.durationMinutes} min · {plan.mode === 'ONLINE' ? <span className="break-all">{plan.meetingUrl}</span> : plan.location || 'In person'}</div>
      <ul className="mt-1 space-y-0.5">
        {plan.slots.map((s, i) => <li key={i}>{formatDateTime(s.startsAt)} · {s.candidate} with {s.interviewers.join(', ')}</li>)}
      </ul>
    </div>
  );
}
