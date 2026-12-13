import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { LuCircleCheck, LuMail, LuShieldCheck } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Card } from '@/components/ui/primitives';
import { api, ApiError, errorMessage } from '@/lib/api';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter your name'),
  email: z.string().trim().email('Enter a valid email'),
  organization: z.string().trim().max(200).optional(),
  role: z.string().optional(),
  subject: z.string().trim().min(3, 'Add a subject'),
  message: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(4000),
});
type Form = z.infer<typeof schema>;

export function ContactPage() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<Form>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api.post('/public/contact', values);
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors)) setFieldError(k as keyof Form, { message: m });
      setError(errorMessage(e));
    }
  });

  return (
    <section className="mx-auto grid max-w-6xl gap-12 px-5 py-16 lg:grid-cols-[1fr_1.2fr]">
      <div>
        <div className="text-xs font-bold uppercase tracking-[0.16em] text-teal">Contact</div>
        <h1 className="mt-3 text-4xl font-extrabold text-primary">Talk to us</h1>
        <p className="mt-4 text-muted-foreground">
          Questions about onboarding your institution, recruiter access or data handling? Send a message and the team will reply by email.
        </p>
        <ul className="mt-8 space-y-4 text-sm">
          <li className="flex gap-3">
            <LuMail className="mt-0.5 size-4 text-primary" /> Replies go to the email address you enter.
          </li>
          <li className="flex gap-3">
            <LuShieldCheck className="mt-0.5 size-4 text-primary" /> To register a college, use the dedicated registration form so it can be verified.
          </li>
        </ul>
      </div>
      <Card className="p-6">
        {done ? (
          <div className="flex flex-col items-center py-10 text-center">
            <LuCircleCheck className="size-10 text-success" />
            <h2 className="mt-4 text-lg font-bold">Message sent</h2>
            <p className="mt-1 text-sm text-muted-foreground">Thank you — we’ll reply to the email address you provided.</p>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name" htmlFor="name" error={formState.errors.name?.message} required>
                <Input id="name" autoComplete="name" {...register('name')} aria-invalid={!!formState.errors.name} />
              </Field>
              <Field label="Email" htmlFor="email" error={formState.errors.email?.message} required>
                <Input id="email" type="email" autoComplete="email" {...register('email')} aria-invalid={!!formState.errors.email} />
              </Field>
              <Field label="Organization" htmlFor="organization">
                <Input id="organization" {...register('organization')} />
              </Field>
              <Field label="I am a…" htmlFor="role">
                <Select id="role" {...register('role')}>
                  <option value="">Select</option>
                  <option>Placement officer</option>
                  <option>College administrator</option>
                  <option>Faculty</option>
                  <option>Student</option>
                  <option>Recruiter</option>
                  <option>Other</option>
                </Select>
              </Field>
            </div>
            <Field label="Subject" htmlFor="subject" error={formState.errors.subject?.message} required>
              <Input id="subject" {...register('subject')} aria-invalid={!!formState.errors.subject} />
            </Field>
            <Field label="Message" htmlFor="message" error={formState.errors.message?.message} required>
              <Textarea id="message" rows={6} {...register('message')} aria-invalid={!!formState.errors.message} />
            </Field>
            <input type="text" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden name="companyFax" />
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            <Button type="submit" loading={formState.isSubmitting} className="w-full sm:w-auto">
              Send message
            </Button>
          </form>
        )}
      </Card>
    </section>
  );
}
