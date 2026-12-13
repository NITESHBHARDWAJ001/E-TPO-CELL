// Dev-only connectivity check for the configured AI provider. Prints only status, never keys.
import { ai } from '../../src/services/ai/index.js';
const started = Date.now();
try {
  const r = await ai.chat([{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 600 });
  console.log(`provider=${ai.name} ok ms=${Date.now() - started} text=${JSON.stringify(r.text.slice(0, 60))}`);
} catch (e) {
  const err = e as { code?: string; message?: string };
  console.log(`provider=${ai.name} FAILED ms=${Date.now() - started} code=${err.code} msg=${err.message}`);
}
process.exit(0);
