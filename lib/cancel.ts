import "server-only";
import { spawnSync } from "node:child_process";

/**
 * Cancelling research runs. Each kind of run has one job name (they run one at a time per kind).
 * `cancelJob()` marks the job cancelled and stops its Claude Code process if one is running; a run
 * that hasn't reached Claude Code yet stops when it gets there. Usage already spent isn't refunded.
 */

export const JOBS = ["report", "idea", "plan", "review", "pitch", "china"] as const;
export type Job = (typeof JOBS)[number];
export const isJob = (v: unknown): v is Job => JOBS.includes(v as Job);

export class CancelledError extends Error {
  constructor() {
    super("You cancelled it.");
    this.name = "CancelledError";
  }
}
export const isCancelled = (err: unknown) => err instanceof Error && err.name === "CancelledError";

const cancelled = new Set<Job>();
const running = new Map<Job, number>();

/** A run of this kind is starting: forget an old cancel. */
export function beginJob(job: Job) {
  cancelled.delete(job);
}

/** Throws CancelledError when the job was cancelled since it began. */
export function checkCancelled(job: Job | undefined) {
  if (job && cancelled.has(job)) throw new CancelledError();
}

/** Called by lib/claude.ts around the Claude Code process. */
export function trackProcess(job: Job | undefined, pid: number | undefined) {
  if (job && pid) running.set(job, pid);
}
export function untrackProcess(job: Job | undefined) {
  if (job) running.delete(job);
}

/** Stops a process and its children. */
function kill(pid: number) {
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    else process.kill(pid, "SIGTERM");
  } catch {}
}

/** Cancels a job. Returns true when its Claude Code process was running and was stopped. */
export function cancelJob(job: Job): boolean {
  cancelled.add(job);
  const pid = running.get(job);
  if (pid) kill(pid);
  return Boolean(pid);
}
