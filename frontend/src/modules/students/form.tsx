/**
 * Small config-driven form used by every profile section (and alumni forms), so each section is
 * declared as data rather than as a hand-written form.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { ApiError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'select' | 'checkbox' | 'tags' | 'url' | 'tel';
export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  hint?: ReactNode;
  step?: string;
  min?: number;
  max?: number;
  full?: boolean;
  /** Hide this field when the predicate is false (e.g. end date when "current"). */
  showIf?: (values: Record<string, unknown>) => boolean;
}

const toDateInput = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 10) : '');
const toDateTimeInput = (v: unknown) => {
  if (typeof v !== 'string' || !v) return '';
  const d = new Date(v);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Turn stored values into form strings. */
export function toFormValues(fields: FieldDef[], source: Record<string, unknown> | null | undefined) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = source?.[f.name];
    if (f.type === 'checkbox') out[f.name] = Boolean(v);
    else if (f.type === 'tags') out[f.name] = Array.isArray(v) ? (v as string[]).join(', ') : '';
    else if (f.type === 'date') out[f.name] = toDateInput(v);
    else if (f.type === 'datetime') out[f.name] = toDateTimeInput(v);
    else out[f.name] = v == null ? '' : String(v);
  }
  return out;
}

/** Turn form strings into the API payload (empty → null, numbers parsed, tags split). */
export function toPayload(fields: FieldDef[], values: Record<string, unknown>, onlyVisible = true) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (onlyVisible && f.showIf && !f.showIf(values)) continue;
    const v = values[f.name];
    if (f.type === 'checkbox') out[f.name] = Boolean(v);
    else if (f.type === 'tags') out[f.name] = String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (f.type === 'number') out[f.name] = v === '' || v == null ? null : Number(v);
    else if (f.type === 'datetime') out[f.name] = v ? new Date(String(v)).toISOString() : null;
    else out[f.name] = v === '' || v == null ? null : String(v).trim();
  }
  return out;
}

export function FormFields({ fields, values, onChange, errors, idPrefix }: { fields: FieldDef[]; values: Record<string, unknown>; onChange: (name: string, v: unknown) => void; errors: Record<string, string>; idPrefix: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((f) => {
        if (f.showIf && !f.showIf(values)) return null;
        const id = `${idPrefix}-${f.name}`;
        const common = { id, 'aria-invalid': Boolean(errors[f.name]) || undefined };
        const val = values[f.name];
        if (f.type === 'checkbox') {
          return (
            <label key={f.name} className={cn('flex items-center gap-2 text-sm', 'sm:col-span-2')}>
              <input type="checkbox" id={id} className="size-4 accent-[var(--primary)]" checked={Boolean(val)} onChange={(e) => onChange(f.name, e.target.checked)} />
              {f.label}
            </label>
          );
        }
        let control: ReactNode;
        if (f.type === 'textarea') control = <Textarea {...common} rows={4} value={String(val ?? '')} placeholder={f.placeholder} onChange={(e) => onChange(f.name, e.target.value)} />;
        else if (f.type === 'select')
          control = (
            <Select {...common} value={String(val ?? '')} onChange={(e) => onChange(f.name, e.target.value)}>
              {/* A required select with no value shows a placeholder, so the browser never displays an option the form state doesn't hold. */}
              {!f.required ? <option value="">—</option> : !f.options?.some((o) => o.value === String(val ?? '')) && <option value="" disabled>{f.options?.length ? 'Choose…' : 'No options available'}</option>}
              {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          );
        else
          control = (
            <Input
              {...common}
              type={f.type === 'tags' ? 'text' : f.type === 'datetime' ? 'datetime-local' : f.type}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              step={f.step}
              min={f.min}
              max={f.max}
              value={String(val ?? '')}
              placeholder={f.placeholder ?? (f.type === 'tags' ? 'Comma separated' : undefined)}
              onChange={(e) => onChange(f.name, e.target.value)}
            />
          );
        return (
          <Field key={f.name} label={f.label} htmlFor={id} required={f.required} error={errors[f.name]} hint={f.hint} className={f.full || f.type === 'textarea' ? 'sm:col-span-2' : undefined}>
            {control}
          </Field>
        );
      })}
    </div>
  );
}

/** Dialog wrapping FormFields; `onSubmit` receives the API payload. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  fields,
  initial,
  submitLabel = 'Save',
  onSubmit,
  notice,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  fields: FieldDef[];
  initial?: Record<string, unknown> | null;
  submitLabel?: string;
  onSubmit: (payload: Record<string, unknown>) => Promise<unknown>;
  notice?: ReactNode;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => toFormValues(fields, initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setValues(toFormValues(fields, initial));
      setErrors({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing = fields.filter((f) => f.required && (!f.showIf || f.showIf(values)) && String(values[f.name] ?? '').trim() === '');
    if (missing.length) {
      setErrors(Object.fromEntries(missing.map((f) => [f.name, 'Required'])));
      return;
    }
    setBusy(true);
    try {
      await onSubmit(toPayload(fields, values));
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <DialogBody className="max-h-[50vh] sm:max-h-[65vh] overflow-y-auto">
            {notice && <div className="mb-4 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-[13px]">{notice}</div>}
            <FormFields fields={fields} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} idPrefix={title.replace(/\W+/g, '-').toLowerCase()} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={busy}>{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
