/**
 * Code execution sandbox. Untrusted student code is NEVER executed in the API or worker process:
 * it is sent to an external, isolated execution service. With CODE_SANDBOX_PROVIDER=none coding
 * answers are stored and graded manually by staff.
 */
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface SandboxTestCase {
  input: string;
  expectedOutput: string;
}
export interface SandboxCaseResult {
  passed: boolean;
  /** ACCEPTED | WRONG_ANSWER | COMPILE_ERROR | RUNTIME_ERROR | TIME_LIMIT | ERROR */
  status: string;
  timeMs: number | null;
  /** Short message for compile/runtime errors; never the expected output of hidden cases. */
  message?: string;
}
export interface CodeSandbox {
  readonly name: string;
  readonly enabled: boolean;
  supportedLanguages(): string[];
  run(language: string, code: string, cases: SandboxTestCase[]): Promise<SandboxCaseResult[]>;
}

/** Judge0 language ids (Judge0 CE). */
const JUDGE0_LANGS: Record<string, number> = { python: 71, javascript: 63, java: 62, cpp: 54, c: 50 };
export const LANGUAGE_LABELS: Record<string, string> = { python: 'Python 3', javascript: 'JavaScript (Node.js)', java: 'Java', cpp: 'C++', c: 'C' };

const normalise = (s: string) => s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();

class Judge0Sandbox implements CodeSandbox {
  readonly name = 'judge0';
  readonly enabled = true;
  constructor(private baseUrl: string, private apiKey: string | undefined, private authHeader: string, private timeoutMs: number) {}
  supportedLanguages() {
    return Object.keys(JUDGE0_LANGS);
  }
  async run(language: string, code: string, cases: SandboxTestCase[]) {
    const languageId = JUDGE0_LANGS[language];
    if (!languageId) throw new Error(`Unsupported language: ${language}`);
    const results: SandboxCaseResult[] = [];
    for (const c of cases) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
      try {
        const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/submissions?base64_encoded=true&wait=true`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { [this.authHeader]: this.apiKey } : {}) },
          body: JSON.stringify({
            language_id: languageId,
            source_code: Buffer.from(code).toString('base64'),
            stdin: Buffer.from(c.input).toString('base64'),
            cpu_time_limit: 5,
            memory_limit: 256000,
          }),
        });
        if (!res.ok) throw new Error(`Sandbox responded ${res.status}`);
        const body = (await res.json()) as { stdout?: string | null; time?: string | null; status?: { id: number; description: string }; compile_output?: string | null; stderr?: string | null };
        const out = body.stdout ? Buffer.from(body.stdout, 'base64').toString('utf8') : '';
        const sid = body.status?.id ?? 0;
        const timeMs = body.time ? Math.round(Number(body.time) * 1000) : null;
        // Judge0 status ids: 3 accepted, 4 wrong answer (only with expected_output), 5 TLE, 6 compile error, 7-12 runtime errors
        let status = 'ERROR';
        if (sid === 3) status = normalise(out) === normalise(c.expectedOutput) ? 'ACCEPTED' : 'WRONG_ANSWER';
        else if (sid === 5) status = 'TIME_LIMIT';
        else if (sid === 6) status = 'COMPILE_ERROR';
        else if (sid >= 7 && sid <= 12) status = 'RUNTIME_ERROR';
        const msg = sid === 6 && body.compile_output ? Buffer.from(body.compile_output, 'base64').toString('utf8') : sid >= 7 && body.stderr ? Buffer.from(body.stderr, 'base64').toString('utf8') : undefined;
        results.push({ passed: status === 'ACCEPTED', status, timeMs, message: msg?.slice(0, 500) });
        if (status === 'COMPILE_ERROR') {
          // Same source fails every case; don't spend more sandbox calls.
          while (results.length < cases.length) results.push({ passed: false, status, timeMs: null });
          break;
        }
      } finally {
        clearTimeout(t);
      }
    }
    return results;
  }
}

class NoSandbox implements CodeSandbox {
  readonly name = 'none';
  readonly enabled = false;
  supportedLanguages() {
    return Object.keys(JUDGE0_LANGS);
  }
  async run(): Promise<SandboxCaseResult[]> {
    throw new Error('No code sandbox is configured');
  }
}

function create(): CodeSandbox {
  if (env.CODE_SANDBOX_PROVIDER === 'judge0') {
    if (!env.JUDGE0_URL) {
      logger.warn('CODE_SANDBOX_PROVIDER=judge0 but JUDGE0_URL is not set; coding answers will be graded manually');
      return new NoSandbox();
    }
    return new Judge0Sandbox(env.JUDGE0_URL, env.JUDGE0_API_KEY, env.JUDGE0_AUTH_HEADER, env.CODE_SANDBOX_TIMEOUT_MS);
  }
  return new NoSandbox();
}

export let sandbox: CodeSandbox = create();
/** Tests only. */
export function setSandboxForTests(s: CodeSandbox) {
  sandbox = s;
}
