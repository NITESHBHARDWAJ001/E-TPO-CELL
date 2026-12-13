import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAICompatibleProvider, stripReasoning } from '../src/services/ai/index.js';

const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('OpenAICompatibleProvider', () => {
  it('is unconfigured without keys and refuses to call out', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAICompatibleProvider('groq', 'https://example.invalid/v1', 'm', []);
    expect(p.configured).toBe(false);
    await expect(p.chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to the next key when a key is rejected or rate limited', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(ok('hello'));
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAICompatibleProvider('groq', 'https://example.invalid/v1', 'm', ['k1', 'k2', 'k3']);
    const r = await p.chat([{ role: 'user', content: 'hi' }]);
    expect(r.text).toBe('hello');
    const auths = fetchMock.mock.calls.map((c) => (c[1] as RequestInit).headers as Record<string, string>).map((h) => h.Authorization);
    expect(auths).toEqual(['Bearer k1', 'Bearer k2', 'Bearer k3']);
  });

  it('does not retry a non-auth client error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAICompatibleProvider('groq', 'https://example.invalid/v1', 'm', ['k1', 'k2']);
    await expect(p.chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ code: 'AI_UPSTREAM_ERROR' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('strips reasoning blocks from model output', () => {
    expect(stripReasoning('<think>internal</think>\n{"a":1}')).toBe('{"a":1}');
  });
});
