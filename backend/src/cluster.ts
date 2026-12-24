/**
 * Runs the API on every CPU core. One Node process uses one core, so on a many-core server the rest sit idle.
 *
 *   node dist/src/cluster.js          WEB_CONCURRENCY=4 limits the number of processes
 *
 * Each process has its own database pool (see DB_POOL_SIZE) and its own in-memory rate-limit counts, so a
 * person's effective allowance is roughly the limit times the number of processes. The job worker stays a
 * separate process (`npm run worker`). Behind nginx you can instead run several single processes; this is
 * the simple way to use one machine fully.
 */
import cluster from 'node:cluster';
import { availableParallelism } from 'node:os';

if (cluster.isPrimary) {
  const wanted = Number(process.env.WEB_CONCURRENCY) || availableParallelism();
  // Password hashing runs on the libuv thread pool (default 4 threads); give each process more.
  process.env.UV_THREADPOOL_SIZE ??= '8';
  let stopping = false;
  const start = () => cluster.fork();
  for (let i = 0; i < wanted; i++) start();
  cluster.on('exit', (worker, code) => {
    if (stopping) return;
    console.error(`API process ${worker.process.pid} exited (${code}); starting another`);
    setTimeout(start, 1000);
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      stopping = true;
      for (const w of Object.values(cluster.workers ?? {})) w?.process.kill(signal);
    });
  }
} else {
  await import('./server.js');
}
