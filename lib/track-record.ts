import "server-only";
import { similar } from "./compare";
import { buildVocab, hasAny, median, MIN_AGE_DAYS, tagsForCategory } from "./measured";
import { MIN_APPS } from "./measured-shared";
import { getReport, listAllReports } from "./storage";
import type { MarketApp, Report, Verdict } from "./types";

/**
 * How the desk's calls held up. A "call" is a verdict given to a category: the first day it
 * appeared, or a day its verdict changed. Once HORIZON_DAYS have passed, the call is checked
 * against the games that came out AFTER it: new indie releases first seen in the snapshots
 * during the horizon, carrying the category's Steam tags, versus all new releases in that time.
 * Build/Consider holds up when those games beat the median; Careful/Avoid when they trail it.
 * Valve data only, from saved reports: no Claude call.
 */

export const HORIZON_DAYS = 30;
/** Releases a call's horizon needs in total before it can be judged. */
const MIN_POOL = 4 * MIN_APPS;
const DAY = 86_400_000;

export interface CallResult {
  name: string;
  verdict: Verdict;
  /** YYYY-MM-DD the call was made (Pacific). */
  day: string;
  tags: string[];
  /** Releases in the horizon carrying the tags, and in total. */
  n: number;
  pool: number;
  /** Median review pace of the tagged releases / median of all releases in the horizon. */
  ratio: number;
  held: boolean;
}

export interface VerdictRecord {
  calls: number;
  held: number;
  /** Median ratio across this verdict's judged calls. */
  medianRatio: number;
}

export interface TrackRecord {
  horizonDays: number;
  /** Judged calls, newest first. */
  results: CallResult[];
  byVerdict: Record<Verdict, VerdictRecord>;
  held: number;
  /** Calls still inside their horizon. */
  pending: number;
  /** Calls whose horizon passed but had too few releases (or no tags) to judge. */
  unjudged: number;
  /** When the oldest pending call can first be judged (YYYY-MM-DD). */
  nextDue?: string;
}

const dayOf = (iso: string | number) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const norm = (s: string) => s.trim().toLowerCase();
const isPositive = (v: Verdict) => v === "build" || v === "consider";

/** Every call up to `asOfIso`, judged where its horizon has passed. */
export async function getTrackRecord(asOfIso: string): Promise<TrackRecord> {
  const asOf = new Date(asOfIso).getTime();
  const summaries = (await listAllReports()).filter((s) => new Date(s.generatedAt).getTime() <= asOf);
  // Newest first, so the first report seen for a day is that day's last one.
  const byDay = new Map<string, string>();
  for (const s of summaries) if (!byDay.has(dayOf(s.generatedAt))) byDay.set(dayOf(s.generatedAt), s.id);
  const days = [...byDay.keys()].sort();
  const reports = (await Promise.all(days.map((d) => getReport(byDay.get(d)!)))).filter((r): r is Report => Boolean(r));

  // Every new indie release sighting, with when it was seen.
  const sightings: { at: number; app: MarketApp }[] = [];
  for (const r of reports) {
    const snap = r.marketSnapshot;
    if (!snap) continue;
    const at = new Date(snap.fetchedAt || r.generatedAt).getTime();
    for (const app of snap.newIndie ?? []) sightings.push({ at, app });
  }
  const lastSnapshot = sightings.reduce((m, s) => Math.max(m, s.at), 0);
  const vocab = buildVocab(sightings.map((s) => s.app));

  // Calls: a category's first appearance, and each verdict change after that.
  type Call = { name: string; verdict: Verdict; at: number; day: string; steamTags?: string[] };
  const calls: Call[] = [];
  const last = new Map<string, { name: string; verdict: Verdict }>();
  for (const r of reports) {
    for (const c of r.categories ?? []) {
      const k = [...last.keys()].find((x) => x === norm(c.name) || similar(last.get(x)!.name, c.name)) ?? norm(c.name);
      const prev = last.get(k);
      if (!prev || prev.verdict !== c.verdict) calls.push({ name: c.name, verdict: c.verdict, at: new Date(r.generatedAt).getTime(), day: dayOf(r.generatedAt), steamTags: c.steamTags });
      last.set(k, { name: c.name, verdict: c.verdict });
    }
  }

  const results: CallResult[] = [];
  let pending = 0;
  let unjudged = 0;
  let nextDue: number | undefined;
  for (const call of calls) {
    const end = call.at + HORIZON_DAYS * DAY;
    if (end > lastSnapshot) {
      pending++;
      nextDue = nextDue === undefined ? end : Math.min(nextDue, end);
      continue;
    }
    // Games released after the call, at their last sighting inside the horizon.
    const latest = new Map<number, { at: number; app: MarketApp }>();
    for (const s of sightings) {
      if (s.at < call.at || s.at > end || !s.app.released || s.app.reviews == null) continue;
      if (new Date(s.app.released).getTime() < call.at - DAY) continue;
      const prev = latest.get(s.app.appid);
      if (!prev || s.at > prev.at) latest.set(s.app.appid, s);
    }
    const paced = [...latest.values()].map(({ at, app }) => ({
      app,
      pace: (app.reviews ?? 0) / Math.max(MIN_AGE_DAYS, (at - new Date(app.released!).getTime()) / DAY),
    }));
    const { tags } = tagsForCategory(call, vocab);
    const has = hasAny(tags);
    const group = paced.filter((p) => has(p.app));
    const poolPace = median(paced.map((p) => p.pace));
    // Judge with enough tagged releases, or with none at all in a decent pool (they never made the popular list).
    const judgeable = tags.length > 0 && paced.length >= MIN_POOL && poolPace > 0 && (group.length >= 3 || group.length === 0);
    if (!judgeable) {
      unjudged++;
      continue;
    }
    const ratio = group.length ? median(group.map((g) => g.pace)) / poolPace : 0;
    results.push({
      name: call.name,
      verdict: call.verdict,
      day: call.day,
      tags,
      n: group.length,
      pool: paced.length,
      ratio,
      held: isPositive(call.verdict) ? ratio >= 1 : ratio < 1,
    });
  }

  const byVerdict = Object.fromEntries(
    (["build", "consider", "careful", "avoid"] as Verdict[]).map((v) => {
      const rs = results.filter((r) => r.verdict === v);
      return [v, { calls: rs.length, held: rs.filter((r) => r.held).length, medianRatio: median(rs.map((r) => r.ratio)) }];
    }),
  ) as Record<Verdict, VerdictRecord>;

  return {
    horizonDays: HORIZON_DAYS,
    results: results.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)),
    byVerdict,
    held: results.filter((r) => r.held).length,
    pending,
    unjudged,
    nextDue: nextDue !== undefined ? dayOf(nextDue) : undefined,
  };
}

/** A short version for the research prompt: how past calls did, and the misses worth rethinking. */
export function trackRecordContext(t: TrackRecord): string {
  if (!t.results.length) return "";
  const lines = (["build", "consider", "careful", "avoid"] as Verdict[])
    .filter((v) => t.byVerdict[v].calls)
    .map((v) => `${v}: ${t.byVerdict[v].held} of ${t.byVerdict[v].calls} held up (median ${t.byVerdict[v].medianRatio.toFixed(1)}× the new-release median)`);
  const misses = t.results.filter((r) => !r.held).slice(0, 5);
  return `Track record of this report's past calls, checked by the app ${t.horizonDays} days later against new indie releases with each category's Steam tags (Valve data): ${t.held} of ${t.results.length} held up. ${lines.join("; ")}.${
    misses.length ? `\nRecent misses: ${misses.map((m) => `${m.name} (${m.verdict} on ${m.day}, went on to ${m.ratio.toFixed(1)}×)`).join("; ")}. Reconsider these categories.` : ""
  }`;
}
