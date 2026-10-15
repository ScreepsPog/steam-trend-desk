import "server-only";
import { similar } from "./compare";
import { getReport, listReports } from "./storage";
import type { Report, Verdict } from "./types";

/**
 * Day-by-day history for the trends panel: one report per day (the last one that day,
 * Pacific time), over the last 30 days. Built only from saved reports, so it costs nothing.
 */

const DAYS = 30;
/** Every app in the new-indie list carries the Indie tag, so it says nothing. */
const SKIP_TAGS = new Set(["Indie"]);

export interface VerdictRow {
  name: string;
  /** One entry per day; null when the category wasn't on that day's board. */
  cells: (Verdict | null)[];
}

export interface TagRow {
  tag: string;
  /** Percent of that day's popular new indie releases carrying the tag; null when there was no Steam data that day. */
  shares: (number | null)[];
}

export interface Trends {
  /** YYYY-MM-DD, oldest first. */
  days: string[];
  verdictRows: VerdictRow[];
  tagRows: TagRow[];
  /** Days that have saved Steam store lists (tag trends need two). */
  marketDays: number;
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

export async function getTrends(): Promise<Trends> {
  // listReports is newest first, so the first report seen for a day is that day's last one.
  const byDay = new Map<string, string>();
  for (const s of await listReports()) {
    const day = dayOf(s.generatedAt);
    if (!byDay.has(day)) byDay.set(day, s.id);
  }
  const days = [...byDay.keys()].sort().slice(-DAYS);
  const reports = (await Promise.all(days.map((d) => getReport(byDay.get(d)!)))) as (Report | null)[];

  const latest = reports[reports.length - 1];
  const verdictRows: VerdictRow[] = (latest?.categories ?? []).map((c) => ({
    name: c.name,
    cells: reports.map((r) => {
      const cats = r?.categories ?? [];
      const match = cats.find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase()) ?? cats.find((x) => similar(x.name, c.name));
      return match?.verdict ?? null;
    }),
  }));

  const shareMaps = reports.map((r) => {
    const apps = r?.marketSnapshot?.newIndie ?? [];
    if (!apps.length) return null;
    const counts = new Map<string, number>();
    for (const a of apps) for (const t of a.tags) if (!SKIP_TAGS.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
    return new Map([...counts].map(([t, n]) => [t, Math.round((n / apps.length) * 100)]));
  });
  const lastShares = [...shareMaps].reverse().find(Boolean);
  const topTags = lastShares ? [...lastShares.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t) : [];
  const tagRows = topTags.map((tag) => ({ tag, shares: shareMaps.map((m) => (m ? m.get(tag) ?? 0 : null)) }));

  return { days, verdictRows, tagRows, marketDays: shareMaps.filter(Boolean).length };
}
