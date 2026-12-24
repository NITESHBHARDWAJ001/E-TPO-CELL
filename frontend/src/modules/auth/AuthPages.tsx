import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { LuCircleCheck, LuCircleX, LuLoaderCircle } from 'react-icons/lu';
import { Logo } from '@/components/brand/logo';
import { LifecycleDiagram } from '@/components/brand/illustrations';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { useAuth } from '@/lib/auth';
import { api, ApiError, errorMessage } from '@/lib/api';

export const passwordRule = z
  .string()
  .min(10, 'Use at least 10 characters')
  .regex(/[a-z]/i, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.05fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link to="/" aria-label="Home">
          <Logo />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-bold text-primary">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-6 text-sm text-muted-foreground">{footer}</div>}
        </div>
      </div>
      <div className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-12 text-white lg:flex">
        <div className="bg-grid absolute inset-0 opacity-[0.07]" aria-hidden />
        <div className="relative max-w-md">
          <p className="font-display text-2xl font-bold leading-snug">One verified account, from your first semester to your alumni years.</p>
          <p className="mt-3 text-sm text-white/65">Your institution verifies your membership before granting access — so the data you see is data you’re meant to see.</p>
        </div>
        <div className="relative rounded-xl bg-white p-4">
          <LifecycleDiagram />
        </div>
      </div>
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  return message ? (
    <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
      {message}
    </div>
  ) : null;
}

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : null);

// ── Login ──
const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const { register, handleSubmit, formState } = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      const me = await login(v.email, v.password, needsCode ? code.trim() : undefined);
      navigate(safeNext(params.get('next')) ?? (me.isPlatformAdmin ? '/app/platform' : '/app'), { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TWO_FACTOR_REQUIRED') return setNeedsCode(true);
      setCode('');
      setError(errorMessage(e));
    }
  });

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back. Use the email address registered with your institution."
      footer={
        <>
          New here? <Link to={`/register${params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : ''}`} className="font-medium text-primary hover:underline">Create an account</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" autoFocus {...register('email')} aria-invalid={!!formState.errors.email} />
        </Field>
        <Field label="Password" htmlFor="password" error={formState.errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" {...register('password')} aria-invalid={!!formState.errors.password} />
        </Field>
        {needsCode && (
          <Field label="Code from your authenticator app" htmlFor="code" hint="Lost your phone? Type one of your recovery codes.">
            <Input id="code" autoFocus autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        )}
        <div className="flex justify-end">
          <Link to="/forgot-password" className="text-[13px] font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={formState.isSubmitting} disabled={needsCode && code.trim().length < 6}>
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}

// ── Register ──
const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name'),
    email: z.string().trim().email('Enter a valid email'),
    password: passwordRule,
    confirm: z.string(),
    accept: z.literal(true, { errorMap: () => ({ message: 'Please accept the terms to continue' }) }),
    adult: z.literal(true, { errorMap: () => ({ message: 'You must be 18 or older to register yourself' }) }),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function RegisterPage() {
  const { register: signUp } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema) });

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await signUp(v.fullName, v.email, v.password);
      navigate(safeNext(params.get('next')) ?? '/app/join', { replace: true });
    } catch (e) {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors)) setFieldError(k as 'email', { message: m });
      setError(errorMessage(e));
    }
  });

  return (
    <AuthShell
      title="Create your account"
      subtitle="Students, alumni and staff start here. You’ll join your institution in the next step."
      footer={
        <>
          Already have an account? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Full name" htmlFor="fullName" error={formState.errors.fullName?.message}>
          <Input id="fullName" autoComplete="name" autoFocus {...register('fullName')} />
        </Field>
        <Field label="Email" htmlFor="email" error={formState.errors.email?.message} hint="Use your college email if you have one — it can speed up verification.">
          <Input id="email" type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={formState.errors.password?.message} hint="At least 10 characters, with letters and numbers.">
          <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={formState.errors.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} />
        </Field>
        <label className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <input
            id="accept"
            type="checkbox"
            className="mt-0.5 accent-[var(--primary)]"
            aria-label="I agree to the terms and privacy policy"
            aria-invalid={Boolean(formState.errors.accept)}
            aria-describedby={formState.errors.accept ? 'accept-error' : undefined}
            {...register('accept')}
          />
          <span>
            I agree to the <Link to="/terms" className="text-primary hover:underline" target="_blank">terms</Link> and{' '}
            <Link to="/privacy" className="text-primary hover:underline" target="_blank">privacy policy</Link>.
          </span>
        </label>
        {formState.errors.accept && <p id="accept-error" role="alert" className="text-xs text-destructive">{formState.errors.accept.message}</p>}
        <label className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <input type="checkbox" className="mt-0.5 accent-[var(--primary)]" {...register('adult')} />
          <span>I am 18 years of age or older.</span>
        </label>
        {formState.errors.adult && <p role="alert" className="text-xs text-destructive">{formState.errors.adult.message}</p>}
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}

// ── Forgot / reset ──
export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })) });
  const [error, setError] = useState<string | null>(null);
  return (
    <AuthShell title="Reset your password" subtitle="We’ll email you a link to choose a new password." footer={<Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>}>
      {sent ? (
        <div className="rounded-lg border bg-muted/40 p-4 text-sm">If an account exists for that address, a reset link is on its way. The link expires in 30 minutes.</div>
      ) : (
        <form
          onSubmit={handleSubmit(async (v) => {
            setError(null);
            try {
              await api.post('/auth/forgot-password', v);
              setSent(true);
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
          className="space-y-4"
          noValidate
        >
          <FormError message={error} />
          <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="email" autoFocus {...register('email')} />
          </Field>
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

const resetSchema = z.object({ password: passwordRule, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema) });
  return (
    <AuthShell title="Choose a new password" subtitle="This signs you out of all other devices.">
      {!token ? (
        <FormError message="This link is missing its token. Request a new reset link." />
      ) : (
        <form
          onSubmit={handleSubmit(async (v) => {
            setError(null);
            try {
              await api.post('/auth/reset-password', { token, password: v.password });
              navigate('/login', { replace: true, state: { notice: 'Password updated. Sign in with your new password.' } });
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
          className="space-y-4"
          noValidate
        >
          <FormError message={error} />
          <Field label="New password" htmlFor="password" error={formState.errors.password?.message}>
            <Input id="password" type="password" autoComplete="new-password" autoFocus {...register('password')} />
          </Field>
          <Field label="Confirm password" htmlFor="confirm" error={formState.errors.confirm?.message}>
            <Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} />
          </Field>
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Update password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

// ── Verify email ──
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { status, reload } = useAuth();
  const [state, setState] = useState<'working' | 'ok' | 'error'>('working');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const token = params.get('token');
    if (!token) {
      setState('error');
      setMessage('This link is missing its token.');
      return;
    }
    api
      .post('/auth/verify-email', { token })
      .then(() => {
        setState('ok');
        if (status === 'authenticated') void reload();
      })
      .catch((e) => {
        setState('error');
        setMessage(errorMessage(e));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <AuthShell title="Email verification">
      <div className="flex flex-col items-center rounded-xl border p-8 text-center">
        {state === 'working' && <LuLoaderCircle className="size-8 animate-spin text-muted-foreground" />}
        {state === 'ok' && <LuCircleCheck className="size-9 text-success" />}
        {state === 'error' && <LuCircleX className="size-9 text-destructive" />}
        <p className="mt-4 text-sm">{state === 'working' ? 'Verifying…' : state === 'ok' ? 'Your email address is verified.' : message}</p>
        <Button className="mt-6" asChild>
          <Link to={status === 'authenticated' ? '/app' : '/login'}>Continue</Link>
        </Button>
      </div>
    </AuthShell>
  );
}

// ── Invitation acceptance ──
interface InvitationPreview {
  organization: { id: string; name: string };
  emailHint: string;
  userType: 'ORGANIZATION_STAFF' | 'STUDENT_ALUMNI';
  roles: string[];
  expiresAt: string;
}

export function AcceptInvitationPage({ token }: { token: string }) {
  const { status, user, reload, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<InvitationPreview>(`/invitations/${token}`).then(setPreview).catch((e) => setLoadError(errorMessage(e)));
  }, [token]);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ organizationId: string }>(`/invitations/${token}/accept`);
      await reload();
      navigate(`/app/org/${r.organizationId}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const next = encodeURIComponent(location.pathname);
  return (
    <AuthShell title="You’re invited" subtitle={preview ? `Join ${preview.organization.name} on E-TPO.` : undefined}>
      {loadError ? (
        <FormError message={loadError} />
      ) : !preview ? (
        <LuLoaderCircle className="size-6 animate-spin text-muted-foreground" />
      ) : (
        <div className="space-y-5">
          <dl className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Organization</dt><dd className="text-right font-medium">{preview.organization.name}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Invited email</dt><dd className="font-medium">{preview.emailHint}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Membership</dt><dd className="font-medium">{preview.userType === 'ORGANIZATION_STAFF' ? 'Staff' : 'Student / Alumni'}</dd></div>
            {preview.roles.length > 0 && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Roles</dt><dd className="text-right font-medium">{preview.roles.join(', ')}</dd></div>}
          </dl>
          <FormError message={error} />
          {status === 'authenticated' ? (
            <>
              <p className="text-sm text-muted-foreground">
                Signed in as <span className="font-medium text-foreground">{user?.email}</span>. The invitation must match this address.
              </p>
              <Button className="w-full" onClick={accept} loading={busy}>
                Accept invitation
              </Button>
              <button className="w-full text-center text-[13px] text-muted-foreground hover:text-foreground cursor-pointer" onClick={() => logout()}>
                Use a different account
              </button>
            </>
          ) : (
            <div className="grid gap-2">
              <Button asChild>
                <Link to={`/register?next=${next}`}>Create an account to accept</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link to={`/login?next=${next}`}>I already have an account</Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </AuthShell>
  );
}
