import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { LuBadgeCheck, LuCircleCheck, LuClock, LuMailCheck } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Card } from '@/components/ui/primitives';
import { api, ApiError, errorMessage } from '@/lib/api';

const optional = z.string().trim().optional().or(z.literal(''));
const schema = z.object({
  institutionName: z.string().trim().min(3, 'Enter the institution’s full name'),
  institutionType: z.enum(['COLLEGE', 'UNIVERSITY', 'INSTITUTE', 'POLYTECHNIC', 'OTHER']),
  website: z.string().trim().url('Enter a full URL, e.g. https://college.edu.in').optional().or(z.literal('')),
  officialEmailDomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Enter a domain like college.edu.in')
    .optional()
    .or(z.literal('')),
  addressLine: optional,
  city: z.string().trim().min(2, 'Enter the city'),
  state: z.string().trim().min(2, 'Enter the state'),
  country: z.string().trim().min(2).default('India'),
  postalCode: optional,
  affiliation: optional,
  accreditation: optional,
  estimatedStudents: z.coerce.number().int().positive().optional().or(z.literal('').transform(() => undefined)),
  contactName: z.string().trim().min(2, 'Enter the contact person’s name'),
  contactDesignation: z.string().trim().min(2, 'Enter their designation'),
  contactEmail: z.string().trim().email('Enter a valid email'),
  contactPhone: z.string().trim().regex(/^[+0-9 ()-]*$/, 'Use digits, spaces, + ( ) -').optional().or(z.literal('')),
  message: z.string().trim().max(2000).optional(),
});
type Form = z.infer<typeof schema>;

const clean = (v: Form) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined));

export function RegisterOrganizationPage() {
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { institutionType: 'COLLEGE', country: 'India' },
  });
  const e = formState.errors;

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post<{ id: string }>('/public/organization-requests', clean(v));
      setSubmitted(r.id);
      window.scrollTo(0, 0);
    } catch (err) {
      if (err instanceof ApiError) for (const [k, m] of Object.entries(err.fieldErrors)) setFieldError(k as keyof Form, { message: m });
      setError(errorMessage(err));
    }
  });

  if (submitted) {
    return (
      <section className="mx-auto max-w-xl px-5 py-20 text-center">
        <LuCircleCheck className="mx-auto size-12 text-success" />
        <h1 className="mt-5 text-3xl font-bold text-primary">Request received</h1>
        <p className="mt-3 text-muted-foreground">
          Our platform team will verify your institution and email the contact person. Once approved, they’ll receive a secure invitation to set up the workspace as
          Organization Admin.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">
          Reference: <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">{submitted}</code>
        </p>
        <Button className="mt-8" variant="outline" asChild>
          <Link to="/">Back to home</Link>
        </Button>
      </section>
    );
  }

  return (
    <section className="mx-auto grid max-w-6xl gap-10 px-5 py-14 lg:grid-cols-[1fr_2fr]">
      <aside className="space-y-6">
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.16em] text-teal">Organization registration</div>
          <h1 className="mt-3 text-3xl font-extrabold text-primary">Register your college</h1>
          <p className="mt-3 text-sm text-muted-foreground">Every institution is verified before its workspace is activated.</p>
        </div>
        <ol className="space-y-4 text-sm">
          {[
            [LuClock, 'Submit details', 'Tell us about your institution and who will administer it.'],
            [LuBadgeCheck, 'Verification', 'The platform team reviews the request and may ask for more information.'],
            [LuMailCheck, 'Admin invitation', 'The contact person receives a secure link to become Organization Admin.'],
          ].map(([I, t, d], i) => {
            const Icon = I as typeof LuClock;
            return (
              <li key={t as string} className="flex gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <Icon className="size-4" />
                </span>
                <div>
                  <div className="font-medium">
                    {i + 1}. {t as string}
                  </div>
                  <div className="text-muted-foreground">{d as string}</div>
                </div>
              </li>
            );
          })}
        </ol>
      </aside>

      <Card>
        <form onSubmit={onSubmit} noValidate className="divide-y">
          <fieldset className="grid gap-4 p-6 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold sm:col-span-2">Institution</legend>
            <Field label="Institution name" htmlFor="institutionName" error={e.institutionName?.message} required className="sm:col-span-2">
              <Input id="institutionName" {...register('institutionName')} aria-invalid={!!e.institutionName} />
            </Field>
            <Field label="Type" htmlFor="institutionType" required>
              <Select id="institutionType" {...register('institutionType')}>
                <option value="COLLEGE">College</option>
                <option value="UNIVERSITY">University</option>
                <option value="INSTITUTE">Institute</option>
                <option value="POLYTECHNIC">Polytechnic</option>
                <option value="OTHER">Other</option>
              </Select>
            </Field>
            <Field label="Approximate students" htmlFor="estimatedStudents" error={e.estimatedStudents?.message}>
              <Input id="estimatedStudents" inputMode="numeric" {...register('estimatedStudents')} />
            </Field>
            <Field label="Website" htmlFor="website" error={e.website?.message}>
              <Input id="website" placeholder="https://" {...register('website')} />
            </Field>
            <Field label="Official email domain" htmlFor="officialEmailDomain" error={e.officialEmailDomain?.message} hint="Used to help verify students and staff.">
              <Input id="officialEmailDomain" placeholder="college.edu.in" {...register('officialEmailDomain')} />
            </Field>
            <Field label="Affiliation" htmlFor="affiliation">
              <Input id="affiliation" placeholder="Affiliating university" {...register('affiliation')} />
            </Field>
            <Field label="Accreditation" htmlFor="accreditation">
              <Input id="accreditation" placeholder="e.g. NAAC, NBA" {...register('accreditation')} />
            </Field>
          </fieldset>
          <fieldset className="grid gap-4 p-6 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold sm:col-span-2">Location</legend>
            <Field label="Address" htmlFor="addressLine" className="sm:col-span-2">
              <Input id="addressLine" {...register('addressLine')} />
            </Field>
            <Field label="City" htmlFor="city" error={e.city?.message} required>
              <Input id="city" {...register('city')} />
            </Field>
            <Field label="State" htmlFor="state" error={e.state?.message} required>
              <Input id="state" {...register('state')} />
            </Field>
            <Field label="Postal code" htmlFor="postalCode">
              <Input id="postalCode" {...register('postalCode')} />
            </Field>
            <Field label="Country" htmlFor="country">
              <Input id="country" {...register('country')} />
            </Field>
          </fieldset>
          <fieldset className="grid gap-4 p-6 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold sm:col-span-2">Administrator contact</legend>
            <Field label="Full name" htmlFor="contactName" error={e.contactName?.message} required>
              <Input id="contactName" {...register('contactName')} />
            </Field>
            <Field label="Designation" htmlFor="contactDesignation" error={e.contactDesignation?.message} required>
              <Input id="contactDesignation" placeholder="e.g. Training & Placement Officer" {...register('contactDesignation')} />
            </Field>
            <Field label="Official email" htmlFor="contactEmail" error={e.contactEmail?.message} required hint="The admin invitation is sent here.">
              <Input id="contactEmail" type="email" {...register('contactEmail')} />
            </Field>
            <Field label="Phone" htmlFor="contactPhone" error={e.contactPhone?.message}>
              <Input id="contactPhone" type="tel" {...register('contactPhone')} />
            </Field>
            <Field label="Anything else we should know?" htmlFor="message" className="sm:col-span-2">
              <Textarea id="message" rows={4} {...register('message')} />
            </Field>
          </fieldset>
          <div className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              By submitting you confirm you are authorised to register this institution and agree to the <Link to="/terms" className="text-primary hover:underline">terms</Link>.
            </p>
            <Button type="submit" loading={formState.isSubmitting}>
              Submit for review
            </Button>
          </div>
          {error && (
            <div className="px-6 pb-6">
              <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
                {error}
              </p>
            </div>
          )}
        </form>
      </Card>
    </section>
  );
}
