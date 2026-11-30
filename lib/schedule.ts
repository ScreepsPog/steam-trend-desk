import "server-only";
import { getReport, getStatus, listReports } from "./storage";

/**
 * When the next automatic report is due: 24 hours after the last report started (manual or scheduled),
 * so automatic runs keep the same time of day instead of drifting by the length of each run. Opening the
 * app never starts one by itself: the desktop app waits a few minutes after it opens (so an update can be
 * installed first), then starts the report once it's due; the 6 AM task waits for the due time when it's
 * close. Both call GET /api/research?ifDue=1, which re-checks this.
 * A cancelled run counts like a report (the next try is 24 hours after it started); after a failed run the
 * next try waits RETRY_MINUTES, so a broken run can't use the subscription again and again.
 */
export const REPORT_EVERY_HOURS = 24;
export const RETRY_MINUTES = 60;

export interface ReportSchedule {
  /** ISO time the next automatic report is due (null: there's no report yet, so it's due now). */
  nextReportAt: string | null;
  /** Minutes until then, rounded up (0 when due). */
  nextReportInMinutes: number;
  reportDue: boolean;
}

/** The latest report's start time, read once per report (the status endpoint is polled). */
let cached: { id: string; startedAt: string } | null = null;

async function lastReportStart(): Promise<string | null> {
  const latest = (await listReports()).find((r) => r.origin !== "seed");
  if (!latest) return null;
  if (cached?.id !== latest.id) {
    const report = await getReport(latest.id);
    // Reports saved before startedAt existed: their finish time.
    cached = { id: latest.id, startedAt: report?.startedAt ?? latest.generatedAt };
  }
  return cached.startedAt;
}

const time = (iso?: string) => (iso ? new Date(iso).getTime() || 0 : 0);

export async function getSchedule(now = Date.now()): Promise<ReportSchedule> {
  const [start, status] = await Promise.all([lastReportStart(), getStatus()]);
  let base = time(start ?? undefined);
  if (status.cancelled) base = Math.max(base, time(status.startedAt));
  let at = base ? base + REPORT_EVERY_HOURS * 3_600_000 : 0;
  if (status.state === "failed") at = Math.max(at, time(status.finishedAt) + RETRY_MINUTES * 60_000);
  if (!at) return { nextReportAt: null, nextReportInMinutes: 0, reportDue: true };
  const mins = Math.max(0, Math.ceil((at - now) / 60_000));
  return { nextReportAt: new Date(at).toISOString(), nextReportInMinutes: mins, reportDue: now >= at };
}
