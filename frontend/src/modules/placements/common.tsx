import { useState } from 'react';
import { LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form-controls';
import { Badge } from '@/components/ui/primitives';
import { humanize } from '@/lib/utils';
import type { ApplicationStatus, DriveStatus, EligibilityRule, EmploymentType, OfferStatus, Outcome, RuleType } from '@/types/placements';

export const EMPLOYMENT_TYPES: EmploymentType[] = ['FULL_TIME', 'INTERNSHIP', 'INTERNSHIP_PPO', 'CONTRACT'];
export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = { FULL_TIME: 'Full-time', INTERNSHIP: 'Internship', INTERNSHIP_PPO: 'Internship + PPO', CONTRACT: 'Contract' };
export const STAGE_KINDS = ['SCREENING', 'ASSESSMENT', 'GROUP_DISCUSSION', 'TECHNICAL_INTERVIEW', 'HR_INTERVIEW', 'OTHER'] as const;
export const STAGE_KIND_LABEL: Record<(typeof STAGE_KINDS)[number], string> = { SCREENING: 'Screening', ASSESSMENT: 'Assessment / test', GROUP_DISCUSSION: 'Group discussion', TECHNICAL_INTERVIEW: 'Technical interview', HR_INTERVIEW: 'HR interview', OTHER: 'Other' };
export const RELEASABLE = [
  { value: 'CONTACT', label: 'Email and phone' },
  { value: 'ACADEMICS', label: 'CGPA, 10th/12th marks, backlogs' },
  { value: 'SKILLS', label: 'Skills' },
  { value: 'PROJECTS', label: 'Projects' },
  { value: 'EXPERIENCE', label: 'Internships and experience' },
  { value: 'CERTIFICATIONS', label: 'Certifications' },
  { value: 'RESUME', label: 'Résumé submitted with the application' },
] as const;

const driveTone: Record<DriveStatus, 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'teal'> = {
  DRAFT: 'neutral', PROPOSED: 'warning', PUBLISHED: 'success', CLOSED: 'primary', COMPLETED: 'teal', CANCELLED: 'danger',
};
export const DriveStatusBadge = ({ status }: { status: DriveStatus }) => <Badge tone={driveTone[status]}>{humanize(status)}</Badge>;

const appTone: Record<ApplicationStatus, 'neutral' | 'primary' | 'success' | 'warning' | 'danger'> = {
  APPLIED: 'primary', IN_PROCESS: 'warning', SELECTED: 'success', REJECTED: 'danger', WITHDRAWN: 'neutral',
};
export const AppStatusBadge = ({ status }: { status: ApplicationStatus }) => <Badge tone={appTone[status]}>{humanize(status)}</Badge>;

const outcomeTone: Record<Outcome, 'neutral' | 'success' | 'danger' | 'warning'> = { PENDING: 'neutral', PASSED: 'success', FAILED: 'danger', ABSENT: 'danger', ON_HOLD: 'warning' };
export const OutcomeBadge = ({ outcome }: { outcome: Outcome }) => <Badge tone={outcomeTone[outcome]}>{outcome === 'ON_HOLD' ? 'On hold' : humanize(outcome)}</Badge>;

const offerTone: Record<OfferStatus, 'primary' | 'success' | 'neutral' | 'danger' | 'teal'> = { EXTENDED: 'primary', ACCEPTED: 'success', DECLINED: 'neutral', REVOKED: 'danger', JOINED: 'teal', EXPIRED: 'neutral' };
export const OfferStatusBadge = ({ status }: { status: OfferStatus }) => <Badge tone={offerTone[status]}>{humanize(status)}</Badge>;

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
export function formatCtc(min: number | null | undefined, max: number | null | undefined, stipend?: number | null) {
  const parts: string[] = [];
  if (min != null && max != null && min !== max) parts.push(`${num(min)}–${num(max)} LPA`);
  else if (max != null || min != null) parts.push(`${num((max ?? min)!)} LPA`);
  if (stipend != null) parts.push(`₹${stipend.toLocaleString('en-IN')}/month stipend`);
  return parts.join(' · ') || 'Not disclosed';
}

// ───────── Rules ─────────

export const RULE_TYPES: { type: RuleType; label: string; recruiter: boolean }[] = [
  { type: 'MIN_CGPA', label: 'Minimum CGPA', recruiter: true },
  { type: 'MAX_ACTIVE_BACKLOGS', label: 'Maximum active backlogs', recruiter: true },
  { type: 'MAX_TOTAL_BACKLOGS', label: 'Maximum backlogs ever', recruiter: true },
  { type: 'DEPARTMENTS', label: 'Departments', recruiter: false },
  { type: 'BATCHES', label: 'Batches', recruiter: false },
  { type: 'GRADUATION_YEARS', label: 'Graduation years', recruiter: true },
  { type: 'MIN_TENTH_PERCENT', label: 'Minimum 10th %', recruiter: true },
  { type: 'MIN_TWELFTH_PERCENT', label: 'Minimum 12th / diploma %', recruiter: true },
  { type: 'MAX_GAP_YEARS', label: 'Maximum education gap (years)', recruiter: true },
  { type: 'REQUIRED_SKILLS', label: 'Required skills', recruiter: true },
  { type: 'VERIFIED_PROFILE', label: 'Verified profile', recruiter: false },
  { type: 'MAX_OFFERS', label: 'Maximum offers already held', recruiter: false },
  { type: 'NO_ACCEPTED_OFFER', label: 'Has not accepted another offer', recruiter: false },
  { type: 'PACKAGE_UPGRADE', label: 'Package upgrade for placed students', recruiter: false },
];

export function defaultRule(type: RuleType): EligibilityRule {
  switch (type) {
    case 'MIN_CGPA': return { type, value: 7 };
    case 'MAX_ACTIVE_BACKLOGS': case 'MAX_TOTAL_BACKLOGS': case 'MAX_GAP_YEARS': return { type, value: 0 };
    case 'DEPARTMENTS': return { type, departmentIds: [] };
    case 'BATCHES': return { type, batchIds: [] };
    case 'GRADUATION_YEARS': return { type, years: [new Date().getFullYear() + 1] };
    case 'MIN_TENTH_PERCENT': case 'MIN_TWELFTH_PERCENT': return { type, value: 60 };
    case 'REQUIRED_SKILLS': return { type, skills: [] };
    case 'MAX_OFFERS': return { type, value: 1 };
    case 'PACKAGE_UPGRADE': return { type, minIncreasePercent: 50 };
    default: return { type } as EligibilityRule;
  }
}

/** Mirrors the server's wording so previews read the same as the students' view. */
export function describeRule(r: EligibilityRule, lookup?: { departments?: Record<string, string>; batches?: Record<string, string> }): string {
  if (r.label) return r.label;
  const names = (ids: string[], m?: Record<string, string>) => ids.map((i) => m?.[i] ?? 'Unknown').join(', ') || '—';
  switch (r.type) {
    case 'MIN_CGPA': return `CGPA at least ${num(r.value)} / 10`;
    case 'MAX_ACTIVE_BACKLOGS': return r.value === 0 ? 'No active backlogs' : `At most ${r.value} active backlog${r.value === 1 ? '' : 's'}`;
    case 'MAX_TOTAL_BACKLOGS': return r.value === 0 ? 'No backlog history' : `At most ${r.value} backlog${r.value === 1 ? '' : 's'} ever`;
    case 'DEPARTMENTS': return `Department: ${names(r.departmentIds, lookup?.departments)}`;
    case 'BATCHES': return `Batch: ${names(r.batchIds, lookup?.batches)}`;
    case 'GRADUATION_YEARS': return `Graduating in ${r.years.join(', ')}`;
    case 'MIN_TENTH_PERCENT': return `10th at least ${num(r.value)}%`;
    case 'MIN_TWELFTH_PERCENT': return `12th / diploma at least ${num(r.value)}%`;
    case 'MAX_GAP_YEARS': return r.value === 0 ? 'No education gap' : `Education gap of at most ${r.value} year${r.value === 1 ? '' : 's'}`;
    case 'REQUIRED_SKILLS': {
      const need = Math.min(r.minMatch ?? r.skills.length, r.skills.length);
      return need === r.skills.length ? `Skills: ${r.skills.join(', ')}` : `At least ${need} of: ${r.skills.join(', ')}`;
    }
    case 'VERIFIED_PROFILE': return 'Profile verified by the placement office';
    case 'MAX_OFFERS': return r.value === 0 ? 'Not already placed' : `Holding at most ${r.value} offer${r.value === 1 ? '' : 's'}`;
    case 'NO_ACCEPTED_OFFER': return 'Has not accepted another offer';
    case 'ONE_JOB': {
      const more = [];
      if (r.minIncreasePercent != null) more.push(`${num(r.minIncreasePercent)}% more`);
      if (r.minCtcLpa != null) more.push(`at least ${num(r.minCtcLpa)} LPA`);
      return more.length ? `After accepting a job, only roles paying ${more.join(' and ')}` : 'One job per student';
    }
    case 'PACKAGE_UPGRADE': {
      const parts = [];
      if (r.minIncreasePercent != null) parts.push(`${num(r.minIncreasePercent)}% more than the best offer held`);
      if (r.minCtcLpa != null) parts.push(`at least ${num(r.minCtcLpa)} LPA`);
      return `If already placed, the role must pay ${parts.join(' and ') || 'more'}`;
    }
  }
}

/** Client-side completeness check, so empty multi-selects never reach the API. */
export function ruleProblem(r: EligibilityRule): string | null {
  if (r.type === 'DEPARTMENTS' && !r.departmentIds.length) return 'Choose at least one department';
  if (r.type === 'BATCHES' && !r.batchIds.length) return 'Choose at least one batch';
  if (r.type === 'GRADUATION_YEARS' && !r.years.length) return 'Enter at least one year';
  if (r.type === 'REQUIRED_SKILLS' && !r.skills.length) return 'Enter at least one skill';
  if (r.type === 'PACKAGE_UPGRADE' && r.minIncreasePercent == null && r.minCtcLpa == null) return 'Set a percentage or a minimum CTC';
  return null;
}

function NumberInput({ value, onChange, step = '1', min = 0, max, ariaLabel }: { value: number | undefined; onChange: (v: number | undefined) => void; step?: string; min?: number; max?: number; ariaLabel: string }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  return (
    <Input
      className="h-8 w-28"
      type="number"
      inputMode="decimal"
      aria-label={ariaLabel}
      step={step}
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value === '' ? undefined : Number(e.target.value));
      }}
    />
  );
}

function ListInput({ value, onChange, placeholder, ariaLabel }: { value: string[]; onChange: (v: string[]) => void; placeholder: string; ariaLabel: string }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <Input
      className="h-8 min-w-48 flex-1"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean));
      }}
    />
  );
}

function MultiPick({ options, value, onChange }: { options: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return <span className="text-xs text-muted-foreground">Nothing set up yet. Add it under Academic structure.</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}
            className={`rounded-md border px-2 py-0.5 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Editor for a list of eligibility rules. `allowed` limits the rule types offered
 * (recruiters may only state academic requirements).
 */
export function RuleBuilder({
  rules,
  onChange,
  departments = [],
  batches = [],
  allowed,
}: {
  rules: EligibilityRule[];
  onChange: (r: EligibilityRule[]) => void;
  departments?: { id: string; label: string }[];
  batches?: { id: string; label: string }[];
  allowed?: RuleType[];
}) {
  const types = RULE_TYPES.filter((t) => !allowed || allowed.includes(t.type));
  const [adding, setAdding] = useState<RuleType>(types[0]!.type);
  const set = (i: number, r: EligibilityRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  return (
    <div className="space-y-2">
      {!rules.length && <p className="text-sm text-muted-foreground">No criteria. Every enrolled student will be eligible (plus any organization policy).</p>}
      {rules.map((r, i) => {
        const problem = ruleProblem(r);
        const meta = RULE_TYPES.find((t) => t.type === r.type);
        return (
          <div key={`${r.type}-${i}`} className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-40 text-sm font-medium">{meta?.label ?? r.type}</span>
              {(r.type === 'MIN_CGPA') && <NumberInput ariaLabel="Minimum CGPA" step="0.01" max={10} value={r.value} onChange={(v) => set(i, { ...r, value: v ?? 0 })} />}
              {(r.type === 'MAX_ACTIVE_BACKLOGS' || r.type === 'MAX_TOTAL_BACKLOGS' || r.type === 'MAX_GAP_YEARS' || r.type === 'MAX_OFFERS') && (
                <NumberInput ariaLabel={meta?.label ?? ''} max={50} value={r.value} onChange={(v) => set(i, { ...r, value: Math.round(v ?? 0) })} />
              )}
              {(r.type === 'MIN_TENTH_PERCENT' || r.type === 'MIN_TWELFTH_PERCENT') && <NumberInput ariaLabel={meta?.label ?? ''} step="0.1" max={100} value={r.value} onChange={(v) => set(i, { ...r, value: v ?? 0 })} />}
              {r.type === 'GRADUATION_YEARS' && (
                <ListInput ariaLabel="Graduation years" placeholder="e.g. 2026, 2027" value={r.years.map(String)} onChange={(v) => set(i, { ...r, years: v.map(Number).filter((n) => Number.isInteger(n) && n >= 1990 && n <= 2100) })} />
              )}
              {r.type === 'REQUIRED_SKILLS' && (
                <>
                  <ListInput ariaLabel="Required skills" placeholder="e.g. Java, SQL, React" value={r.skills} onChange={(v) => set(i, { ...r, skills: v })} />
                  <span className="text-xs text-muted-foreground">need</span>
                  <NumberInput ariaLabel="Minimum matching skills" min={1} max={30} value={r.minMatch} onChange={(v) => set(i, { ...r, minMatch: v ? Math.round(v) : undefined })} />
                  <span className="text-xs text-muted-foreground">(blank = all)</span>
                </>
              )}
              {r.type === 'PACKAGE_UPGRADE' && (
                <>
                  <span className="text-xs text-muted-foreground">at least</span>
                  <NumberInput ariaLabel="Minimum increase percent" max={1000} value={r.minIncreasePercent} onChange={(v) => set(i, { ...r, minIncreasePercent: v })} />
                  <span className="text-xs text-muted-foreground">% more, and/or ≥</span>
                  <NumberInput ariaLabel="Minimum CTC" step="0.1" max={1000} value={r.minCtcLpa} onChange={(v) => set(i, { ...r, minCtcLpa: v })} />
                  <span className="text-xs text-muted-foreground">LPA</span>
                </>
              )}
              <Button type="button" size="icon-sm" variant="ghost" className="ml-auto" aria-label="Remove criterion" onClick={() => onChange(rules.filter((_, j) => j !== i))}><LuTrash2 /></Button>
            </div>
            {r.type === 'DEPARTMENTS' && <div className="mt-2"><MultiPick options={departments} value={r.departmentIds} onChange={(v) => set(i, { ...r, departmentIds: v })} /></div>}
            {r.type === 'BATCHES' && <div className="mt-2"><MultiPick options={batches} value={r.batchIds} onChange={(v) => set(i, { ...r, batchIds: v })} /></div>}
            <p className={`mt-1.5 text-xs ${problem ? 'text-destructive' : 'text-muted-foreground'}`}>{problem ?? `Students see: “${describeRule(r, { departments: Object.fromEntries(departments.map((d) => [d.id, d.label])), batches: Object.fromEntries(batches.map((b) => [b.id, b.label])) })}”`}</p>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Select className="h-8 w-full sm:w-64" aria-label="Criterion to add" value={adding} onChange={(e) => setAdding(e.target.value as RuleType)}>
          {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
        </Select>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rules, defaultRule(adding)])}><LuPlus /> Add criterion</Button>
      </div>
    </div>
  );
}

export function RuleList({ rules, lookup, empty = 'No criteria' }: { rules: EligibilityRule[]; lookup?: { departments?: Record<string, string>; batches?: Record<string, string> }; empty?: string }) {
  if (!rules.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="list-inside list-disc space-y-1 text-sm">
      {rules.map((r, i) => <li key={i}>{describeRule(r, lookup)}</li>)}
    </ul>
  );
}
