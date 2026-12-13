/**
 * AI service layer (Groq by default, or Grok / xAI; both OpenAI-compatible chat completions APIs).
 * The key never leaves the server. Structured outputs are validated with zod;
 * callers receive typed data or an AIError — never unvalidated model text.
 */
import type { ZodType } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../config/logger.js';

export class AIError extends AppError {
  constructor(code: string, message: string) {
    super(code === 'AI_NOT_CONFIGURED' ? 503 : 502, code, message);
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIProvider {
  readonly name: string;
  readonly configured: boolean;
  chat(messages: ChatMessage[], opts?: { json?: boolean; temperature?: number; maxTokens?: number }): Promise<{
    text: string;
    usage?: { promptTokens: number; completionTokens: number };
  }>;
}

/** Reasoning models (e.g. Qwen 3) may prefix answers with a <think> block; callers only get the answer. */
export function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * OpenAI-compatible chat-completions provider. Several keys may be configured:
 * on 401/403/429 from one key the next key is tried before backing off.
 */
export class OpenAICompatibleProvider implements AIProvider {
  constructor(
    readonly name: string,
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly keys: string[],
  ) {}

  get configured() {
    return this.keys.length > 0;
  }

  async chat(messages: ChatMessage[], opts: { json?: boolean; temperature?: number; maxTokens?: number } = {}) {
    if (!this.configured) throw new AIError('AI_NOT_CONFIGURED', 'AI features are not configured on this server');
    const maxRetries = 2;
    let keyIndex = 0;
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
      try {
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.keys[keyIndex]}` },
          body: JSON.stringify({
            model: this.model,
            messages,
            temperature: opts.temperature ?? 0.3,
            max_tokens: opts.maxTokens ?? 1500,
            ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
          }),
        });
        if ((res.status === 401 || res.status === 403 || res.status === 429) && keyIndex < this.keys.length - 1) {
          logger.warn({ provider: this.name, status: res.status, keyIndex }, 'AI key rejected or rate limited; trying fallback key');
          keyIndex++;
          attempt--; // switching keys is not a retry of the same request
          continue;
        }
        if (res.status === 429 || res.status >= 500) {
          if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
            continue;
          }
          throw new AIError(res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_UPSTREAM_ERROR', 'The AI service is busy, please retry shortly');
        }
        if (!res.ok) throw new AIError('AI_UPSTREAM_ERROR', `AI request failed (${res.status})`);
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: { prompt_tokens: number; completion_tokens: number };
        };
        const text = stripReasoning(data.choices?.[0]?.message?.content ?? '');
        return {
          text,
          usage: data.usage ? { promptTokens: data.usage.prompt_tokens, completionTokens: data.usage.completion_tokens } : undefined,
        };
      } catch (err) {
        if (err instanceof AIError) throw err;
        if ((err as Error).name === 'AbortError') {
          if (attempt < maxRetries) continue;
          throw new AIError('AI_TIMEOUT', 'The AI service timed out');
        }
        logger.error({ err }, 'AI request error');
        throw new AIError('AI_UPSTREAM_ERROR', 'Could not reach the AI service');
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

const splitKeys = (...vals: (string | undefined)[]) =>
  vals.flatMap((v) => (v ?? '').split(',')).map((k) => k.trim()).filter(Boolean);

export const ai: AIProvider =
  env.AI_PROVIDER === 'grok'
    ? new OpenAICompatibleProvider('grok', env.GROK_API_BASE_URL, env.GROK_MODEL, splitKeys(env.GROK_API_KEY))
    : new OpenAICompatibleProvider('groq', env.GROQ_API_BASE_URL, env.GROQ_DEFAULT_MODEL, splitKeys(env.GROQ_API_KEY, env.GROQ_FALLBACK_KEYS));

/** Ask for JSON and validate it against `schema`. One repair attempt on invalid output. */
export async function aiJson<T>(schema: ZodType<T>, messages: ChatMessage[]): Promise<T> {
  const first = await ai.chat(messages, { json: true });
  const tryParse = (t: string) => {
    try {
      return schema.safeParse(JSON.parse(t));
    } catch {
      return null;
    }
  };
  const r1 = tryParse(first.text);
  if (r1?.success) return r1.data;
  const second = await ai.chat(
    [...messages, { role: 'assistant', content: first.text }, { role: 'user', content: 'That was not valid JSON for the required schema. Reply with corrected JSON only.' }],
    { json: true, temperature: 0 },
  );
  const r2 = tryParse(second.text);
  if (r2?.success) return r2.data;
  throw new AIError('AI_INVALID_OUTPUT', 'The AI returned an unexpected response');
}
