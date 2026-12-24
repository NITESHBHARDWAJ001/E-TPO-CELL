import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[a-z]/i, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');

export const registerBody = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(120),
  email: emailSchema,
  password: passwordSchema,
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms and privacy notice' }) }),
  /** DPDP Act: under-18s need verifiable parental consent, which self-registration cannot provide. */
  isAdult: z.literal(true, { errorMap: () => ({ message: 'You must be 18 or older to create an account yourself' }) }),
});

export const loginBody = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  /** 6 digits from the authenticator app, or a recovery code. */
  code: z.string().trim().min(6).max(20).optional(),
});

export const passwordOnlyBody = z.object({ password: z.string().min(1).max(128) });
export const codeOnlyBody = z.object({ code: z.string().trim().min(6).max(20) });
export const passwordAndCodeBody = passwordOnlyBody.merge(codeOnlyBody);

export const tokenBody = z.object({ token: z.string().min(20).max(200) });

export const forgotBody = z.object({ email: emailSchema });

export const resetBody = z.object({ token: z.string().min(20).max(200), password: passwordSchema });

export const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export const updateMeBody = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(20).regex(/^[+0-9 ()-]*$/, 'Invalid phone number').optional().nullable(),
});
