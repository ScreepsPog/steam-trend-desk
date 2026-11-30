import "server-only";
import { notify } from "./notify";
import { runResearch } from "./research";
import { getStatus, saveReport, setStatus } from "./storage";
import type { RunStatus } from "./types";
import { beginJob, isCancelled } from "./cancel";

/** A run older than this is treated as dead (Claude Code is stopped after 20 min). */
const STALE_MS = 25 * 60 * 1000;

export function isActive(status: RunStatus) {
  return (
    status.state === "running" &&
    !!status.startedAt &&
    Date.now() - new Date(status.startedAt).getTime() < STALE_MS
  );
}

/**
 * The single run slot. Claimed synchronously before any await, so two requests arriving
 * together (e.g. the 6 AM task and the launcher's catch-up) can't both start a run.
 */
let slotTaken = false;

export function claimRunSlot(): boolean {
  if (slotTaken) return false;
  slotTaken = true;
  beginJob("report");
  return true;
}

export function releaseRunSlot() {
  slotTaken = false;
}

export async function currentStatus(): Promise<RunStatus> {
  const s = await getStatus();
  if (s.state === "running" && (!isActive(s) || (s.pid && s.pid !== process.pid))) {
    return { ...s, state: "failed", error: "The last run stopped without finishing (the server was probably closed mid-run)." };
  }
  return s;
}

export async function markStarted(origin: "manual" | "scheduled") {
  const prev = await getStatus();
  await setStatus({ state: "running", origin, startedAt: new Date().toISOString(), lastReportId: prev.lastReportId, pid: process.pid });
}

/** Runs the research and records the outcome in status.json. Never throws. Frees the run slot when done. */
export async function executeRun(origin: "manual" | "scheduled") {
  const startedAt = (await getStatus()).startedAt ?? new Date().toISOString();
  try {
    const report = { ...(await runResearch(origin)), startedAt };
    await saveReport(report);
    // Then, in the background (never fails the run): the idea of the day, the weekly review once the
    // week has all 7 daily reports, and the ideas of the week (lib/followups.ts).
    import("./followups").then((m) => m.runFollowups()).catch((e) => console.error("[followups]", e));
    await setStatus({ state: "idle", origin, startedAt, finishedAt: new Date().toISOString(), lastReportId: report.id });
    notify("New Steam report ready", firstSentence(report.headline));
    return report;
  } catch (err) {
    const prev = await getStatus();
    if (isCancelled(err)) {
      console.log("[research] run cancelled");
      await setStatus({ state: "idle", origin, startedAt, finishedAt: new Date().toISOString(), lastReportId: prev.lastReportId, cancelled: true });
      return null;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error("[research] run failed:", message);
    await setStatus({ state: "failed", origin, startedAt, finishedAt: new Date().toISOString(), error: message, lastReportId: prev.lastReportId });
    notify("Steam research didn't finish", firstSentence(message));
    return null;
  } finally {
    releaseRunSlot();
  }
}

/** First sentence, kept short enough for a notification. */
function firstSentence(text: string) {
  const s = text.split(/(?<=[.!?])\s/)[0] ?? text;
  return s.length > 160 ? `${s.slice(0, 157).trimEnd()}…` : s;
}
