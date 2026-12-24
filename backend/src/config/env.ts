import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /// Interface to listen on. Defaults to this machine only in development, all interfaces in production (containers).
  HOST: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  APP_URL: z.string().url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Database connections per API process. Unset keeps Prisma's default (2 x CPU cores + 1). Multiply by the number of processes when sizing Postgres. */
  /** Log any database query slower than this many milliseconds (statement only, never values). Unset = off. */
  SLOW_QUERY_MS: z.coerce.number().int().min(1).optional(),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(200).optional(),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  COOKIE_SECURE: bool,

  EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
  EMAIL_FROM: z.string().default('E-TPO Platform <no-reply@localhost>'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),

  STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./storage'),

  // AI: any OpenAI-compatible chat-completions provider. Groq is the default; Grok (xAI) is supported.
  AI_PROVIDER: z.enum(['groq', 'grok']).default('groq'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_FALLBACK_KEYS: z.string().optional(),
  GROQ_API_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GROQ_DEFAULT_MODEL: z.string().default('openai/gpt-oss-120b'),
  GROK_API_KEY: z.string().optional(),
  GROK_API_BASE_URL: z.string().url().default('https://api.x.ai/v1'),
  GROK_MODEL: z.string().default('grok-3-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30000),
  /// Per-person cap on AI calls in any rolling 24 hours (every AI feature counts). Protects the provider key and budget.
  AI_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(1).default(80),
  /// Cap on AI calls per organisation in any rolling 24 hours, so one college cannot exhaust the shared provider key.
  AI_DAILY_LIMIT_PER_ORG: z.coerce.number().int().min(1).default(1000),
  /// Per-student cap on AI mock interviews started in any rolling 24 hours.
  INTERVIEW_MAX_SESSIONS_PER_DAY: z.coerce.number().int().min(1).default(5),

  // Coding questions: student code is only ever run by an external sandbox, never in this process.
  // none = coding answers are graded manually by staff. judge0 = Judge0 CE / RapidAPI-compatible endpoint.
  CODE_SANDBOX_PROVIDER: z.enum(['none', 'judge0']).default('none'),
  JUDGE0_URL: z.string().url().optional(),
  JUDGE0_API_KEY: z.string().optional(),
  /// Header name for the key: X-Auth-Token (self-hosted Judge0) or X-RapidAPI-Key (RapidAPI).
  JUDGE0_AUTH_HEADER: z.string().default('X-Auth-Token'),
  // Gmail (per-user OAuth, send-only). Leave unset to disable the integration.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().url().default('http://localhost:4000/api/integrations/google/callback'),
  GOOGLE_AUTH_URL: z.string().url().default('https://accounts.google.com/o/oauth2/v2/auth'),
  GOOGLE_TOKEN_URL: z.string().url().default('https://oauth2.googleapis.com/token'),
  GOOGLE_REVOKE_URL: z.string().url().default('https://oauth2.googleapis.com/revoke'),
  GMAIL_API_URL: z.string().url().default('https://gmail.googleapis.com/gmail/v1'),
  /// 32 random bytes, base64 (openssl rand -base64 32). Encrypts stored OAuth tokens. Required when Gmail is enabled.
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  /// Outreach safeguards: emails a person / an organisation may send in any rolling 24 hours, and the minimum gap between one person's sends.
  OUTREACH_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(1).default(20),
  OUTREACH_DAILY_LIMIT_PER_ORG: z.coerce.number().int().min(1).default(100),
  OUTREACH_MIN_GAP_SECONDS: z.coerce.number().int().min(0).default(30),
  // Web Push (VAPID). Generate with: npx web-push generate-vapid-keys. Push is disabled when unset.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@localhost'),
  // Operator identity published on the legal pages (required before real users sign up).
  LEGAL_ENTITY_NAME: z.string().optional(),
  LEGAL_ENTITY_ADDRESS: z.string().optional(),
  GRIEVANCE_OFFICER_NAME: z.string().optional(),
  GRIEVANCE_OFFICER_EMAIL: z.string().email().optional().or(z.literal('')),
  CODE_SANDBOX_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast with a readable message; never print secret values.
  const issues = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nInvalid environment configuration:\n${issues}\n\nSee backend/.env.example\n`);
  process.exit(1);
}

// Production refuses unsafe settings instead of starting with them.
if (parsed.data.NODE_ENV === 'production') {
  const problems: string[] = [];
  const app = new URL(parsed.data.APP_URL);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(app.hostname);
  if (/change[-_ ]?me|replace|example|your[-_]/i.test(parsed.data.JWT_ACCESS_SECRET)) problems.push('JWT_ACCESS_SECRET is still a placeholder');
  if (!local && app.protocol !== 'https:') problems.push('APP_URL must use https outside localhost');
  if (!local && !parsed.data.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true outside localhost');
  if (!local && !(parsed.data.LEGAL_ENTITY_NAME && parsed.data.GRIEVANCE_OFFICER_NAME && parsed.data.GRIEVANCE_OFFICER_EMAIL)) {
    problems.push('LEGAL_ENTITY_NAME, GRIEVANCE_OFFICER_NAME and GRIEVANCE_OFFICER_EMAIL must be set (published grievance contact)');
  }
  if (problems.length) {
    // eslint-disable-next-line no-console
    console.error(`\nUnsafe production configuration:\n${problems.map((p) => `  • ${p}`).join('\n')}\n`);
    process.exit(1);
  }
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
};

export type Env = typeof env;
