import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import bcryptjs from "bcryptjs";

/**
 * SPEED-AND-HARDEN-1: password maths beside the main thread. One bcrypt check is about a quarter of a second of pure
 * JavaScript; on the main thread 30 wrong logins at the same time made every page wait 30 seconds. Here the same bcryptjs
 * runs in worker threads (node:worker_threads, no package), so pages keep being served. Same hashes, same cost, same
 * results as before; the two objects below have bcryptjs's own `hash` / `compare`, so a caller only changes its import.
 *
 *  - `bcrypt` (default): for public forms that anyone can send (login, sign-up). At most MAX_WAITING of them wait; one more is
 *    refused at once with PasswordQueueFullError (the route answers 503, lib/password-queue-response.ts).
 *  - `priorityBcrypt`: the admin login and people who are already known (password change, reset link, 2FA ...). They go
 *    first and are never refused; all of them have their own database limits. A login flood cannot lock the admin out.
 *
 * If a worker cannot start or dies, the check runs on the main thread as before: slower, never wrong, never lost. The
 * password goes only to this process's own thread; the worker gets no environment variables.
 */
export const MAX_WAITING = 40;

export class PasswordQueueFullError extends Error {
  constructor() { super("PASSWORD_QUEUE_FULL"); this.name = "PasswordQueueFullError"; }
}
/** By name: every route bundle may hold its own copy of this class. */
export const isPasswordQueueFull = (error: unknown) => error instanceof Error && error.name === "PasswordQueueFullError";

type Task = { kind: "hash"; password: string; cost: number } | { kind: "compare"; password: string; hash: string };
type Job = { task: Task; priority: boolean; resolve: (value: string | boolean) => void; reject: (error: unknown) => void };
type Lane = { worker: Worker | null; job: Job | null };
type Pool = { lanes: Lane[]; waiting: Job[]; failures: number };

/** "bcryptjs" is found from the folder the server runs in, like every other package of `next start`. */
const WORKER_SOURCE = `
const { parentPort } = require("node:worker_threads");
const bcrypt = require("bcryptjs");
parentPort.on("message", (task) => {
  try { parentPort.postMessage({ value: task.kind === "hash" ? bcrypt.hashSync(task.password, task.cost) : bcrypt.compareSync(task.password, task.hash) }); }
  catch { parentPort.postMessage({ failed: true }); }
});`;
/** After this many worker failures in a row no new worker is tried: everything runs on the main thread, as before. */
const MAX_FAILURES = 3;

/** Two threads, or one when the server has few CPUs or several app processes share them (scripts/cluster-start.mjs). */
function laneCount(): number {
  return process.env.BAGATI_CLUSTER_WORKER_ID || availableParallelism() < 4 ? 1 : 2;
}

// On globalThis: one pool per process, also when several route bundles hold this module.
const holder = globalThis as unknown as { __bagatiPasswordPool?: Pool };
const pool: Pool = holder.__bagatiPasswordPool ?? (holder.__bagatiPasswordPool = { lanes: Array.from({ length: laneCount() }, () => ({ worker: null, job: null })), waiting: [], failures: 0 });

const onMainThread = (task: Task): Promise<string | boolean> => (task.kind === "hash" ? bcryptjs.hash(task.password, task.cost) : bcryptjs.compare(task.password, task.hash));

function finish(lane: Lane) {
  lane.job = null;
  lane.worker?.unref(); // an idle worker never keeps the process alive
  next();
}

/** The worker could not do this job: do it here, then go on. */
function fallBack(lane: Lane, job: Job) {
  onMainThread(job.task).then(job.resolve, job.reject).finally(() => finish(lane));
}

function workerLost(lane: Lane, worker: Worker) {
  if (lane.worker !== worker) return; // already handled ("error" is followed by "exit")
  lane.worker = null;
  pool.failures += 1;
  console.error(JSON.stringify({ event: "password_worker_lost", failures: pool.failures }));
  if (lane.job) fallBack(lane, lane.job);
}

function start(lane: Lane, job: Job) {
  lane.job = job;
  if (!lane.worker && pool.failures < MAX_FAILURES) {
    try {
      const worker = new Worker(WORKER_SOURCE, { eval: true, env: {}, execArgv: [] });
      worker.on("message", (answer: { value?: string | boolean; failed?: true }) => {
        const done = lane.job;
        if (!done) return;
        if (answer.failed || answer.value === undefined) { fallBack(lane, done); return; }
        pool.failures = 0;
        done.resolve(answer.value);
        finish(lane);
      });
      worker.on("error", () => workerLost(lane, worker));
      worker.on("exit", () => workerLost(lane, worker));
      lane.worker = worker;
    } catch {
      pool.failures += 1;
    }
  }
  if (!lane.worker) { fallBack(lane, job); return; }
  lane.worker.ref();
  lane.worker.postMessage(job.task);
}

function next() {
  for (const lane of pool.lanes) {
    if (lane.job) continue;
    const job = pool.waiting.shift();
    if (!job) return;
    start(lane, job);
  }
}

function run(task: Task, priority: boolean): Promise<string | boolean> {
  return new Promise((resolve, reject) => {
    const job: Job = { task, priority, resolve, reject };
    if (priority) {
      const firstPublic = pool.waiting.findIndex((other) => !other.priority);
      pool.waiting.splice(firstPublic < 0 ? pool.waiting.length : firstPublic, 0, job);
    } else {
      if (pool.waiting.length >= MAX_WAITING) { reject(new PasswordQueueFullError()); return; }
      pool.waiting.push(job);
    }
    next();
  });
}

const hasher = (priority: boolean) => ({
  hash: async (password: string, cost: number): Promise<string> => String(await run({ kind: "hash", password, cost }, priority)),
  compare: async (password: string, hash: string): Promise<boolean> => (await run({ kind: "compare", password, hash }, priority)) === true,
});

export const priorityBcrypt = hasher(true);
const bcrypt = hasher(false);
export default bcrypt;
