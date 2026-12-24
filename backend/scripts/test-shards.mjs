/**
 * Runs the backend tests in parallel, as many parts as the free memory allows. Each part gets its own schema inside the
 * disposable test database, because every test file starts by wiping its tables.
 * Usage: npm run test:fast [-- file-filter ...]    TEST_PARTS=2 sets the most parts to use.
 */
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const base = process.env.TEST_DATABASE_URL;
if (!base) { console.error('TEST_DATABASE_URL is not set'); process.exit(1); }
const only = process.argv.slice(2);
const GB = 1024 ** 3;
// A part needs about 0.7 GB including its database connections. 0.8 GB is left for everything else on the machine:
// running out makes PostgreSQL restart, which hurts far more than a slower test run.
const fits = Math.floor((os.freemem() - 0.8 * GB) / (0.7 * GB));
const parts = Math.max(1, Math.min(Number(process.env.TEST_PARTS) || 4, Math.floor(os.cpus().length / 2), fits));
await mkdir('node_modules/.test-logs', { recursive: true });

const require = createRequire(import.meta.url);
const bin = (name) => { const file = require.resolve(`${name}/package.json`); const b = require(file).bin; return path.join(path.dirname(file), typeof b === 'string' ? b : b[name]); };
const run = (script, args, url) => new Promise((done) => {
  let out = '';
  // Every part migrates a schema of its own, so the database-wide migration lock is not needed.
  const p = spawn(process.execPath, [script, ...args], { env: { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url, DB_POOL_SIZE: '4', PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1' } });
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => done({ code, out }));
});

const started = Date.now();
const urls = Array.from({ length: parts }, (_, i) => { const u = new URL(base); u.searchParams.set('schema', `part${i + 1}`); return u.href; });
const plain = (s) => s.replace(/\u001b\[[0-9;]*m/g, '').replace(/postgres(ql)?:\/\/\S+/g, '[url]');
for (const url of urls) {
  const m = await run(bin('prisma'), ['migrate', 'deploy'], url);
  if (m.code) { console.error(plain(m.out)); process.exit(1); }
}
const results = await Promise.all(urls.map(async (url, i) => {
  const r = await run(bin('vitest'), ['run', '--reporter=dot', `--shard=${i + 1}/${parts}`, '--passWithNoTests', ...only], url);
  await writeFile(`node_modules/.test-logs/part${i + 1}.log`, r.out);
  return { ...r, part: i + 1 };
}));
let failed = 0; let tests = 0; let files = 0;
for (const r of results) {
  const text = plain(r.out);
  tests += Number(/Tests .*?(\d+) passed/.exec(text)?.[1] ?? 0);
  files += Number(/Test Files .*?(\d+) passed/.exec(text)?.[1] ?? 0);
  if (r.code) { failed++; const at = text.search(/Failed (Tests|Suites)/); console.log(`\n── Part ${r.part} failed ──\n${text.slice(at < 0 ? -4000 : at).slice(0, 12000)}`); }
}
console.log(`\n${tests} tests in ${files} files passed; ${parts} part${parts === 1 ? '' : 's'}, ${failed} with failures; ${Math.round((Date.now() - started) / 1000)} s. Logs: node_modules/.test-logs`);
process.exit(failed ? 1 : 0);
