import "server-only";
import { similar } from "./compare";
import { getReport, listAllReports } from "./storage";
import type { Category, Report, Verdict } from "./types";

/**
 * Day-by-day history: one report per day (the last one that day, Pacific time).
 * Built only from saved reports, so it costs nothing. The home page shows the last
 * 30 days (getTrends); the /trends page can look further back (getTrendHistory).
 */

/** Every app in the new-indie list carries the Indie tag, so it says nothing. */
const SKIP_TAGS = new Set(["Indie"]);
export const RANK: Record<Verdict, number> = { build: 0, consider: 1, careful: 2, avoid: 3 };
export const VERDICTS: Verdict[] = ["build", "consider", "careful", "avoid"];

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

export type TrendRange = 14 | 30 | 90 | "all";
export const RANGES: TrendRange[] = [14, 30, 90, "all"];
export const parseRange = (v?: string): TrendRange => (v === "all" ? "all" : v === "14" ? 14 : v === "90" ? 90 : 30);

export interface TrendEvent {
  day: string;
  name: string;
  kind: "move" | "added" | "dropped";
  from?: Verdict;
  to?: Verdict;
  /** For moves: "up" = a better bet than the day before. */
  dir?: "up" | "down";
  /** For moves: what the last report before the move said would change the verdict. */
  expected?: string;
}

export interface CategoryHistory {
  name: string;
  cells: (Verdict | null)[];
  /** Number of verdict changes in the range. */
  changes: number;
  /** Net steps toward Build from the first to the last day it was on the board (positive = better). */
  net: number;
  /** Days in a row at today's verdict, counting back from the last day. */
  streak: number;
  daysAt: Record<Verdict, number>;
  /** The category as it reads on the last day it was on the board. */
  latest?: Category;
  latestDay?: string;
  /** Distinct price bands and scopes over time, with the first day each appeared. */
  prices: { value: string; since: string }[];
  scopes: { value: string; since: string }[];
  /** The "would change if" line on each day (null when the category wasn't on the board or had none). */
  flipIfs: (string | null)[];
}

export interface TrendHistory extends Trends {
  range: TrendRange;
  /** All days with reports, before the range was applied. */
  totalDays: number;
  /** The report id behind each day. */
  reportIds: string[];
  /** Verdict counts per day (the board mix). */
  mix: Record<Verdict, number>[];
  categories: CategoryHistory[];
  /** Newest first. */
  events: TrendEvent[];
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const norm = (s: string) => s.trim().toLowerCase();
const findCat = (cats: Category[], name: string) => cats.find((x) => norm(x.name) === norm(name)) ?? cats.find((x) => similar(x.name, name));

async function loadDays(limit: number | null) {
  // listAllReports is newest first, so the first report seen for a day is that day's last one.
  const byDay = new Map<string, string>();
  for (const s of await listAllReports()) {
    const day = dayOf(s.generatedAt);
    if (!byDay.has(day)) byDay.set(day, s.id);
  }
  const all = [...byDay.keys()].sort();
  const days = limit ? all.slice(-limit) : all;
  const reports = (await Promise.all(days.map((d) => getReport(byDay.get(d)!)))) as (Report | null)[];
  return { days, reports, ids: days.map((d) => byDay.get(d)!), totalDays: all.length };
}

/** Category names to follow: today's board first (best bet first), then ones that dropped off along the way. */
function trackedNames(reports: (Report | null)[]) {
  const names: string[] = [];
  const has = (n: string) => names.some((x) => norm(x) === norm(n) || similar(x, n));
  for (let i = reports.length - 1; i >= 0; i--) for (const c of reports[i]?.categories ?? []) if (!has(c.name)) names.push(c.name);
  return names;
}

function tagRowsOf(reports: (Report | null)[], top: number) {
  const shareMaps = reports.map((r) => {
    const apps = r?.marketSnapshot?.newIndie ?? [];
    if (!apps.length) return null;
    const counts = new Map<string, number>();
    for (const a of apps) for (const t of a.tags) if (!SKIP_TAGS.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
    return new Map([...counts].map(([t, n]) => [t, Math.round((n / apps.length) * 100)]));
  });
  const lastShares = [...shareMaps].reverse().find(Boolean);
  const topTags = lastShares ? [...lastShares.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([t]) => t) : [];
  const tagRows = topTags.map((tag) => ({ tag, shares: shareMaps.map((m) => (m ? m.get(tag) ?? 0 : null)) }));
  return { tagRows, marketDays: shareMaps.filter(Boolean).length };
}

/** Last 30 days, for the panel on the report page. */
export async function getTrends(): Promise<Trends> {
  const { days, reports } = await loadDays(30);
  const latest = reports[reports.length - 1];
  const verdictRows: VerdictRow[] = (latest?.categories ?? []).map((c) => ({
    name: c.name,
    cells: reports.map((r) => findCat(r?.categories ?? [], c.name)?.verdict ?? null),
  }));
  return { days, verdictRows, ...tagRowsOf(reports, 8) };
}

function distinctOverTime(days: string[], values: (string | undefined)[]) {
  const out: { value: string; since: string }[] = [];
  values.forEach((v, i) => {
    const t = v?.trim();
    if (t && out[out.length - 1]?.value !== t) out.push({ value: t, since: days[i] });
  });
  return out;
}

/** The full history for the /trends page. */
export async function getTrendHistory(range: TrendRange): Promise<TrendHistory> {
  const { days, reports, ids, totalDays } = await loadDays(range === "all" ? null : range);
  const names = trackedNames(reports);

  const categories: CategoryHistory[] = names.map((name) => {
    const found = reports.map((r) => findCat(r?.categories ?? [], name) ?? null);
    const cells = found.map((c) => c?.verdict ?? null);
    const present = cells.map((v, i) => ({ v, i })).filter((x): x is { v: Verdict; i: number } => x.v !== null);
    let changes = 0;
    for (let k = 1; k < present.length; k++) if (present[k].v !== present[k - 1].v) changes++;
    const daysAt = { build: 0, consider: 0, careful: 0, avoid: 0 } as Record<Verdict, number>;
    for (const p of present) daysAt[p.v]++;
    let streak = 0;
    const last = cells[cells.length - 1];
    if (last) for (let i = cells.length - 1; i >= 0 && cells[i] === last; i--) streak++;
    const lastIdx = present.length ? present[present.length - 1].i : -1;
    return {
      name,
      cells,
      changes,
      net: present.length > 1 ? RANK[present[0].v] - RANK[present[present.length - 1].v] : 0,
      streak,
      daysAt,
      latest: lastIdx >= 0 ? found[lastIdx]! : undefined,
      latestDay: lastIdx >= 0 ? days[lastIdx] : undefined,
      prices: distinctOverTime(days, found.map((c) => c?.price)),
      scopes: distinctOverTime(days, found.map((c) => c?.scope)),
      flipIfs: found.map((c) => c?.flipIf ?? null),
    };
  });

  const events: TrendEvent[] = [];
  for (const c of categories) {
    let prev: Verdict | null = null;
    let prevFlip: string | null = null;
    c.cells.forEach((v, i) => {
      if (v && prev && v !== prev)
        events.push({ day: days[i], name: c.name, kind: "move", from: prev, to: v, dir: RANK[v] < RANK[prev] ? "up" : "down", expected: prevFlip ?? undefined });
      if (v) prevFlip = c.flipIfs[i];
      // Appearing after the first day of the range counts as added; on day one it was simply already there.
      if (v && !prev && i > 0) events.push({ day: days[i], name: c.name, kind: "added", to: v });
      if (!v && prev) events.push({ day: days[i], name: c.name, kind: "dropped", from: prev });
      prev = v;
    });
  }
  events.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.name.localeCompare(b.name)));

  const mix = reports.map((r) => {
    const m = { build: 0, consider: 0, careful: 0, avoid: 0 } as Record<Verdict, number>;
    for (const c of r?.categories ?? []) m[c.verdict]++;
    return m;
  });

  const onBoardNow = categories.filter((c) => c.cells[c.cells.length - 1]);
  const verdictRows = categories.map((c) => ({ name: c.name, cells: c.cells }));
  return {
    range,
    days,
    totalDays,
    reportIds: ids,
    verdictRows,
    mix,
    categories: [...onBoardNow, ...categories.filter((c) => !c.cells[c.cells.length - 1])],
    events,
    ...tagRowsOf(reports, 12),
  };
}
