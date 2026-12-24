/**
 * Backs up the database and the private file store, checks the result, and removes old copies.
 *
 *   npm run backup            write a backup into BACKUP_DIR (default ./backups)
 *   npm run backup -- --keep 14   keep the newest 14 (default)
 *
 * Restoring is deliberately not automated, because it overwrites data. See docs/OPERATIONS.md.
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import 'dotenv/config';

const root = path.resolve(process.env.BACKUP_DIR ?? './backups');
const keep = Math.max(1, Number(process.argv[process.argv.indexOf('--keep') + 1]) || 14);
const bin = (name: string) => (process.env.PG_BIN_DIR ? path.join(process.env.PG_BIN_DIR, name) : name);

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  const r = spawnSync(cmd, args, { env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${path.basename(cmd)} could not start (${r.error.message}). Set PG_BIN_DIR to the PostgreSQL bin folder.`);
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const url = new URL(process.env.DATABASE_URL);
  // The password goes through the environment, never the command line, so it can't be seen in a process list.
  const env = { PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)) };

  const name = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  try {
    const dump = path.join(dir, 'database.dump');
    run(bin('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', `--file=${dump}`], env);
    // A dump that can't be listed can't be restored.
    const tables = run(bin('pg_restore'), ['--list', dump], env).split('\n').filter((l) => l.includes('TABLE DATA')).length;
    if (!tables) throw new Error('The database dump contains no tables');

    const files = path.resolve(process.env.STORAGE_LOCAL_DIR ?? './storage');
    const hasFiles = await stat(files).then((s) => s.isDirectory(), () => false);
    if (hasFiles) await cp(files, path.join(dir, 'files'), { recursive: true });

    await writeFile(path.join(dir, 'COMPLETE.json'), JSON.stringify({ at: new Date().toISOString(), tables, files: hasFiles }, null, 2));
    console.log(`Backup written to ${dir} (${tables} tables, ${Math.round((await stat(dump)).size / 1024)} KB${hasFiles ? ', with files' : ', no stored files found'})`);
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }

  // Only finished backups made by this script are ever removed.
  const done: string[] = [];
  for (const d of (await readdir(root)).filter((x) => /^backup-\d{4}-/.test(x)).sort()) {
    if (await stat(path.join(root, d, 'COMPLETE.json')).then(() => true, () => false)) done.push(d);
  }
  for (const old of done.slice(0, Math.max(0, done.length - keep))) await rm(path.join(root, old), { recursive: true, force: true });
}

main().catch((e) => {
  console.error(`Backup failed: ${(e as Error).message}`);
  process.exit(1);
});
