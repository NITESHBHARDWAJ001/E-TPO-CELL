/** Service agreement ("bond") details: how they are entered, summed up in a line, and shown to a student in full. */
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { cn } from '@/lib/utils';
import type { FieldDef } from '../students/form';

export interface Bond { bondMonths: number | null; bondAmount: number | null; bondDocuments: string | null; bondNote: string | null }
export interface BondForm { choice: '' | 'NONE' | 'YES'; months: string; amount: string; documents: string; note: string }

export const emptyBond: BondForm = { choice: '', months: '', amount: '', documents: '', note: '' };
export const fromBond = (b: Bond): BondForm => ({
  choice: b.bondMonths === 0 && !b.bondDocuments ? 'NONE' : b.bondMonths || b.bondAmount || b.bondDocuments ? 'YES' : '',
  months: b.bondMonths ? String(b.bondMonths) : '', amount: b.bondAmount?.toString() ?? '', documents: b.bondDocuments ?? '', note: b.bondNote ?? '',
});
export function toBond(f: BondForm): Bond {
  if (f.choice !== 'YES') return { bondMonths: f.choice === 'NONE' ? 0 : null, bondAmount: null, bondDocuments: null, bondNote: null };
  return { bondMonths: f.months ? Number(f.months) : null, bondAmount: f.amount ? Number(f.amount) : null, bondDocuments: f.documents.trim() || null, bondNote: f.note.trim() || null };
}
export const bondProblem = (f: BondForm) => (f.choice === 'YES' && !Number(f.months) && !Number(f.amount) && !f.documents.trim() ? 'Fill in the length, the penalty or the documents kept' : null);

const length = (months: number) => (months % 12 === 0 ? `${months / 12}-year` : `${months}-month`);
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const binds = (b: Bond) => Boolean(b.bondMonths || b.bondAmount || b.bondDocuments);

/** One line for lists. null when the company has said nothing. */
export function bondLine(b: Bond) {
  if (!binds(b)) return b.bondMonths === 0 ? 'No bond' : null;
  return [b.bondMonths ? `${length(b.bondMonths)} bond` : 'Bond', b.bondAmount ? `${rupees(b.bondAmount)} for leaving early` : null, b.bondDocuments ? `keeps ${b.bondDocuments}` : null].filter(Boolean).join(', ');
}

/** The student's view, in full. Says so when nothing is known, because silence is easily read as "no bond". */
export function BondDetails({ b, className }: { b: Bond; className?: string }) {
  if (!binds(b)) return <p className={cn('text-sm', className)}><span className="font-medium">Bond: </span>{b.bondMonths === 0 ? 'none, according to the company.' : 'not stated. Ask before you accept.'}{b.bondNote ? ` ${b.bondNote}` : ''}</p>;
  return (
    <div className={cn('rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-sm', className)}>
      <div className="font-medium">{b.bondMonths ? `You agree to stay for ${b.bondMonths % 12 === 0 ? `${b.bondMonths / 12} year${b.bondMonths === 12 ? '' : 's'}` : `${b.bondMonths} months`}` : 'This job has a bond'}</div>
      <ul className="mt-1 list-inside list-disc space-y-0.5">
        <li>{b.bondAmount ? `Leaving early costs ${rupees(b.bondAmount)}.` : 'The penalty for leaving early is not stated.'}</li>
        {b.bondDocuments && <li>The company keeps: {b.bondDocuments}. Speak to the placement office before you hand over an original.</li>}
      </ul>
      {b.bondNote && <p className="mt-1 whitespace-pre-line">{b.bondNote}</p>}
    </div>
  );
}

const CHOICES = [['', 'Not stated'], ['NONE', 'No bond'], ['YES', 'There is a bond']] as const;

export function BondInputs({ value, onChange, id, error }: { value: BondForm; onChange: (v: BondForm) => void; id: string; error?: string }) {
  const set = (k: keyof BondForm) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <>
      <Field label="Bond or service agreement" htmlFor={`${id}-bond`} error={error} hint="Students see this before they apply and again before they accept."><Select id={`${id}-bond`} value={value.choice} onChange={set('choice')}>{CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      {value.choice === 'YES' && <>
        <Field label="Length (months)" htmlFor={`${id}-bm`}><Input id={`${id}-bm`} type="number" min={1} max={120} value={value.months} onChange={set('months')} /></Field>
        <Field label="Penalty for leaving early (₹)" htmlFor={`${id}-ba`}><Input id={`${id}-ba`} type="number" min={0} value={value.amount} onChange={set('amount')} /></Field>
        <Field label="Original documents kept" htmlFor={`${id}-bd`} hint="Leave blank if none"><Input id={`${id}-bd`} maxLength={300} value={value.documents} onChange={set('documents')} placeholder="e.g. degree certificate" /></Field>
        <Field label="Anything else about the bond" htmlFor={`${id}-bn`} className="sm:col-span-2"><Textarea id={`${id}-bn`} rows={2} maxLength={500} value={value.note} onChange={set('note')} /></Field>
      </>}
    </>
  );
}

/** The same questions for config-driven dialogs. Pair with `bondFromPayload`. */
const yes = (v: Record<string, unknown>) => v.bondChoice === 'YES';
export const bondFieldDefs = (blank = 'Not stated'): FieldDef[] => [
  { name: 'bondChoice', label: 'Bond or service agreement', type: 'select', options: [{ value: 'NONE', label: 'No bond' }, { value: 'YES', label: 'There is a bond' }], hint: `Blank: ${blank}` },
  { name: 'bondMonths', label: 'Length (months)', type: 'number', min: 1, max: 120, showIf: yes },
  { name: 'bondAmount', label: 'Penalty for leaving early (₹)', type: 'number', min: 0, showIf: yes },
  { name: 'bondDocuments', label: 'Original documents kept', type: 'text', placeholder: 'e.g. degree certificate', showIf: yes },
  { name: 'bondNote', label: 'Anything else about the bond', type: 'textarea', showIf: yes },
];
export const bondInitial = (b: Bond) => ({ ...b, bondMonths: b.bondMonths || null, bondChoice: fromBond(b).choice });
/** Splits the dialog's answers into the bond and everything else. Throws a readable error if "yes" has no details. */
export function bondFromPayload(p: Record<string, unknown>) {
  const { bondChoice, bondMonths, bondAmount, bondDocuments, bondNote, ...rest } = p;
  const s = (v: unknown) => (v == null ? '' : String(v));
  const form: BondForm = { choice: s(bondChoice) as BondForm['choice'], months: s(bondMonths), amount: s(bondAmount), documents: s(bondDocuments), note: s(bondNote) };
  const problem = bondProblem(form);
  if (problem) throw new Error(problem);
  return { bond: toBond(form), rest };
}
