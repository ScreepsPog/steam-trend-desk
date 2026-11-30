import "server-only";
import { similar } from "./compare";
import { key, median, MIN_AGE_DAYS, SKIP_TAGS } from "./measured";
import { getReport, listAllReports } from "./storage";
import { getTrackRecord } from "./track-record";
import type { Category, MarketApp, Report, Verdict } from "./types";

/**
 * Week-over-week comparison built from saved daily reports only (no Claude call). Weeks run
 * Monday to Sunday, Pacific time, and use the last report of each day. Compares the week with
 * the one before: category verdicts, measured review pace by tag, the week's breakouts, top-seller
 * and wishlist-chart movement, and tag shares. lib/weekly-review.ts turns this into the Monday review.
 * `comparePeriods()` does the work for any two consecutive periods; lib/monthly.ts uses it for months.
 */

const DAY = 86_400_000;
export const dayOf = (iso: string | number) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const ms = (day: string) => Date.parse(`${day}T12:00:00Z`);
export const addDays = (day: string, n: number) => new Date(ms(day) + n * DAY).toISOString().slice(0, 10);

/** Monday of the week a YYYY-MM-DD day is in. */
export function weekOf(day: string) {
  const dow = (new Date(ms(day)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}
export const weekEnd = (week: string) => addDays(week, 6);
export const prevWeek = (week: string) => addDays(week, -7);
export const thisWeek = () => weekOf(dayOf(Date.now()));
export const isWeekId = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && weekOf(s) === s;

export interface BoardRow {
  name: string;
  /** Verdict at the end of last week / this week (null = not on the board). */
  before: Verdict | null;
  after: Verdict | null;
  /** One per day: the previous period, then this one (PeriodStats.split is where this one starts). */
  cells: (Verdict | null)[];
  /** Same verdict on every day of this period it was on the board. */
  steady: boolean;
  dir: "up" | "down" | "same" | "new" | "gone";
}
export interface TagMove {
  tag: string;
  paceNow: number;
  pacePrev: number;
  /** paceNow / pacePrev - 1. */
  change: number;
  nNow: number;
  nPrev: number;
}
export interface Breakout {
  appid: number;
  name: string;
  gained: number;
  perDay: number;
  reviews: number;
  positivePct?: number;
  price?: string;
  released?: string;
  tags: string[];
  /** First seen in the store lists this week. */
  isNew: boolean;
}
export interface RankMove {
  appid: number;
  name: string;
  before?: number;
  after?: number;
}
export interface ShareMove {
  tag: string;
  now: number;
  prev: number;
}
/** Two consecutive periods compared (a week with the week before, a month with the month before). */
export interface PeriodStats {
  from: string;
  to: string;
  prevFrom: string;
  /** Every calendar day of both periods, in order (the board's columns), and where this period starts. */
  calendar: string[];
  split: number;
  days: string[];
  prevDays: string[];
  /** The last report of the week. */
  reportId?: string;
  board: BoardRow[];
  momentum: TagMove[];
  breakouts: Breakout[];
  sellersIn: RankMove[];
  sellersOut: RankMove[];
  wishlist: RankMove[];
  shares: ShareMove[];
  record: { held: number; judged: number };
  /** Daily headlines and "what changed" notes of the period, for the review prompt. */
  notes: { day: string; headline: string; changed: string[] }[];
  /** Weekly top sellers by how many days of the period they were on the list (then best rank). */
  topOfPeriod: { appid: number; name: string; days: number; best: number; price?: string; tags: string[] }[];
}
export interface WeekStats extends PeriodStats {
  week: string;
  end: string;
}

const norm = (s: string) => s.trim().toLowerCase();
const findCat = (cats: Category[], name: string) => cats.find((x) => norm(x.name) === norm(name)) ?? cats.find((x) => similar(x.name, name));
const RANK: Record<Verdict, number> = { build: 0, consider: 1, careful: 2, avoid: 3 };

/** The last report of each day, by day. */
async function dailyReports(from: string, to: string) {
  const byDay = new Map<string, string>();
  for (const s of await listAllReports()) {
    const d = dayOf(s.generatedAt);
    if (d < from || d > to || s.origin === "seed") continue;
    if (!byDay.has(d)) byDay.set(d, s.id); // newest first, so the first seen is the day's last
  }
  const days = [...byDay.keys()].sort();
  const reports = await Promise.all(days.map((d) => getReport(byDay.get(d)!)));
  return days.map((d, i) => ({ day: d, report: reports[i] })).filter((x): x is { day: string; report: Report } => Boolean(x.report));
}

/** Weeks that have at least one daily report, newest first. */
export async function listWeeks(): Promise<string[]> {
  const weeks = new Set<string>();
  for (const s of await listAllReports()) if (s.origin !== "seed") weeks.add(weekOf(dayOf(s.generatedAt)));
  return [...weeks].sort().reverse();
}

const paceOf = (a: MarketApp, at: number) => (a.reviews ?? 0) / Math.max(MIN_AGE_DAYS, (at - Date.parse(a.released!)) / DAY);

export async function getWeek(week: string): Promise<WeekStats> {
  const end = weekEnd(week);
  return { week, end, ...(await comparePeriods(week, end, prevWeek(week))) };
}

/** `from`–`to` compared with the period from `prevFrom` up to the day before `from`. */
export async function comparePeriods(from: string, to: string, prevFrom: string): Promise<PeriodStats> {
  const all = await dailyReports(prevFrom, to);
  const cur = all.filter((x) => x.day >= from);
  const old = all.filter((x) => x.day < from);
  const last = cur[cur.length - 1]?.report;
  const lastPrev = old[old.length - 1]?.report;

  // ---- Board ----
  const names: string[] = [];
  for (const r of [last, lastPrev]) for (const c of r?.categories ?? []) if (!names.some((n) => norm(n) === norm(c.name) || similar(n, c.name))) names.push(c.name);
  const calendar: string[] = [];
  for (let d = prevFrom; d <= to; d = addDays(d, 1)) calendar.push(d);
  const split = calendar.indexOf(from);
  const byDay = new Map(all.map((x) => [x.day, x.report]));
  const board: BoardRow[] = names.map((name) => {
    const cells = calendar.map((d) => {
      const r = byDay.get(d);
      return r ? findCat(r.categories ?? [], name)?.verdict ?? null : null;
    });
    const before = lastPrev ? findCat(lastPrev.categories ?? [], name)?.verdict ?? null : null;
    const after = last ? findCat(last.categories ?? [], name)?.verdict ?? null : null;
    const thisWeekCells = cells.slice(split).filter((c): c is Verdict => c !== null);
    const dir = !before && after ? "new" : before && !after ? "gone" : before && after && RANK[after] < RANK[before] ? "up" : before && after && RANK[after] > RANK[before] ? "down" : "same";
    return { name, before, after, cells, steady: thisWeekCells.length > 1 && thisWeekCells.every((c) => c === thisWeekCells[0]), dir };
  });
  board.sort((a, b) => (a.after ? RANK[a.after] : 9) - (b.after ? RANK[b.after] : 9));

  // ---- Store-list sightings per week ----
  type Seen = { at: number; app: MarketApp };
  const sightings = (rows: typeof all, list: "newIndie" | "topSellers") => {
    const firstSeen = new Map<number, Seen>();
    const lastSeen = new Map<number, Seen>();
    for (const { report } of rows) {
      const snap = report.marketSnapshot;
      if (!snap) continue;
      const at = Date.parse(snap.fetchedAt || report.generatedAt);
      for (const app of snap[list] ?? []) {
        if (!firstSeen.has(app.appid)) firstSeen.set(app.appid, { at, app });
        lastSeen.set(app.appid, { at, app });
      }
    }
    return { firstSeen, lastSeen };
  };
  const nowNew = sightings(cur, "newIndie");
  const prevNew = sightings(old, "newIndie");
  const nowTop = sightings(cur, "topSellers");
  const prevTop = sightings(old, "topSellers");

  // ---- Momentum: median review pace per tag, this week vs last ----
  const paceByTag = (seen: Map<number, Seen>) => {
    const m = new Map<string, { tag: string; paces: number[] }>();
    for (const { at, app } of seen.values()) {
      if (!app.released || app.reviews == null) continue;
      const p = paceOf(app, at);
      for (const t of app.tags) {
        if (SKIP_TAGS.has(t.toLowerCase())) continue;
        const k = key(t);
        if (!m.has(k)) m.set(k, { tag: t, paces: [] });
        m.get(k)!.paces.push(p);
      }
    }
    return m;
  };
  const pNow = paceByTag(nowNew.lastSeen);
  const pPrev = paceByTag(prevNew.lastSeen);
  const momentum: TagMove[] = [];
  for (const [k, v] of pNow) {
    const p = pPrev.get(k);
    if (!p || v.paces.length < 3 || p.paces.length < 3) continue;
    const paceNow = median(v.paces);
    const pacePrev = median(p.paces);
    if (pacePrev <= 0) continue;
    momentum.push({ tag: v.tag, paceNow, pacePrev, change: paceNow / pacePrev - 1, nNow: v.paces.length, nPrev: p.paces.length });
  }
  momentum.sort((a, b) => b.change - a.change);

  // ---- Breakouts: reviews gained during the week ----
  const baselines = new Map([...prevNew.lastSeen, ...prevTop.lastSeen]);
  const lastNow = new Map([...nowTop.lastSeen, ...nowNew.lastSeen]);
  const firstNow = new Map([...nowTop.firstSeen, ...nowNew.firstSeen]);
  const breakouts: Breakout[] = [];
  for (const [appid, end] of lastNow) {
    const start = baselines.get(appid) ?? firstNow.get(appid)!;
    const span = (end.at - start.at) / DAY;
    const gained = (end.app.reviews ?? 0) - (start.app.reviews ?? 0);
    if (span < 1 || gained <= 0) continue;
    if (!end.app.tags.some((t) => t.toLowerCase() === "indie") && !nowNew.lastSeen.has(appid)) continue;
    breakouts.push({
      appid,
      name: end.app.name,
      gained,
      perDay: gained / span,
      reviews: end.app.reviews ?? 0,
      positivePct: end.app.positivePct,
      price: end.app.price,
      released: end.app.released,
      tags: end.app.tags.filter((t) => !SKIP_TAGS.has(t.toLowerCase())).slice(0, 4),
      isNew: !baselines.has(appid),
    });
  }
  breakouts.sort((a, b) => b.perDay - a.perDay);

  // ---- Top sellers in / out (end of week vs end of last week) ----
  const rankList = (r: Report | undefined, list: "topSellers" | "upcomingIndie") => (r?.marketSnapshot?.[list] ?? []).map((a, i) => ({ appid: a.appid, name: a.name, rank: i + 1 }));
  const topNow = rankList(last, "topSellers");
  const topPrev = rankList(lastPrev, "topSellers");
  const sellersIn = topNow.filter((a) => !topPrev.some((b) => b.appid === a.appid)).map((a) => ({ appid: a.appid, name: a.name, after: a.rank }));
  const sellersOut = topPrev.filter((a) => !topNow.some((b) => b.appid === a.appid)).map((a) => ({ appid: a.appid, name: a.name, before: a.rank }));

  // ---- Most-wishlisted upcoming indie games: rank changes ----
  const wlNow = rankList(last, "upcomingIndie");
  const wlPrev = rankList(lastPrev, "upcomingIndie");
  const wishlist: RankMove[] = [
    ...wlNow.map((a) => ({ appid: a.appid, name: a.name, after: a.rank, before: wlPrev.find((b) => b.appid === a.appid)?.rank })),
    ...wlPrev.filter((b) => !wlNow.some((a) => a.appid === b.appid)).map((b) => ({ appid: b.appid, name: b.name, before: b.rank })),
  ];
  const moveSize = (m: RankMove) => (m.before && m.after ? Math.abs(m.before - m.after) : 100);
  wishlist.sort((a, b) => moveSize(b) - moveSize(a) || (a.after ?? 99) - (b.after ?? 99));

  // ---- Tag shares among popular new indie releases (average of the week's days) ----
  const avgShares = (rows: typeof all) => {
    const sum = new Map<string, { tag: string; total: number }>();
    let n = 0;
    for (const { report } of rows) {
      const apps = report.marketSnapshot?.newIndie ?? [];
      if (!apps.length) continue;
      n++;
      const counts = new Map<string, { tag: string; c: number }>();
      for (const a of apps) for (const t of a.tags) if (!SKIP_TAGS.has(t.toLowerCase())) counts.set(key(t), { tag: t, c: (counts.get(key(t))?.c ?? 0) + 1 });
      for (const [k, v] of counts) sum.set(k, { tag: v.tag, total: (sum.get(k)?.total ?? 0) + (v.c / apps.length) * 100 });
    }
    return new Map([...sum].map(([k, v]) => [k, { tag: v.tag, share: n ? v.total / n : 0 }]));
  };
  const sNow = avgShares(cur);
  const sPrev = avgShares(old);
  const shares: ShareMove[] = [...new Set([...sNow.keys(), ...sPrev.keys()])]
    .map((k) => ({ tag: sNow.get(k)?.tag ?? sPrev.get(k)!.tag, now: sNow.get(k)?.share ?? 0, prev: sPrev.get(k)?.share ?? 0 }))
    .sort((a, b) => b.now - a.now)
    .slice(0, 12);

  // ---- The period's top sellers, by days on the list ----
  const onList = new Map<number, { appid: number; name: string; days: number; best: number; price?: string; tags: string[] }>();
  for (const { report } of cur)
    (report.marketSnapshot?.topSellers ?? []).forEach((a, i) => {
      const e = onList.get(a.appid) ?? { appid: a.appid, name: a.name, days: 0, best: 999, price: a.price, tags: a.tags.filter((t) => !SKIP_TAGS.has(t.toLowerCase())).slice(0, 3) };
      e.days++;
      e.best = Math.min(e.best, i + 1);
      onList.set(a.appid, e);
    });
  const topOfPeriod = [...onList.values()].sort((a, b) => b.days - a.days || a.best - b.best).slice(0, 12);

  const record = await getTrackRecord(new Date(Date.parse(`${to}T23:59:59Z`)).toISOString()).catch(() => null);

  return {
    from,
    to,
    prevFrom,
    calendar,
    split,
    topOfPeriod,
    days: cur.map((x) => x.day),
    prevDays: old.map((x) => x.day),
    reportId: last?.id,
    board,
    momentum,
    breakouts: breakouts.slice(0, 12),
    sellersIn,
    sellersOut,
    wishlist: wishlist.slice(0, 10),
    shares,
    record: { held: record?.held ?? 0, judged: record?.results.length ?? 0 },
    notes: cur.map(({ day, report }) => ({ day, headline: report.headline, changed: report.whatChanged ?? [] })),
  };
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`;

/** The computed week as text for the review prompt. */
export function weekContext(w: WeekStats): string {
  const verdictMoves = w.board.filter((b) => b.dir !== "same").map((b) => `${b.name}: ${b.before ?? "not on board"} → ${b.after ?? "dropped"}`);
  return [
    `Week ${w.week} to ${w.end}: ${w.days.length} daily reports this week, ${w.prevDays.length} the week before.`,
    `Category verdict changes over the week: ${verdictMoves.join("; ") || "none"}. Steady all week: ${w.board.filter((b) => b.steady).map((b) => `${b.name} (${b.after})`).join(", ") || "none"}.`,
    w.momentum.length
      ? `Measured review pace by tag among popular new indie releases (median reviews/day, this week vs last): ${[...w.momentum.slice(0, 5), ...w.momentum.slice(-5)]
          .filter((m, i, a) => a.indexOf(m) === i)
          .map((m) => `${m.tag} ${m.paceNow.toFixed(1)} vs ${m.pacePrev.toFixed(1)} (${pct(m.change)}, n=${m.nNow}/${m.nPrev})`)
          .join("; ")}.`
      : "Not enough store data for tag momentum this week.",
    w.breakouts.length ? `Fastest review growth this week: ${w.breakouts.slice(0, 8).map((b) => `${b.name} (appid ${b.appid}) +${b.gained} reviews, ${b.perDay.toFixed(0)}/day${b.isNew ? ", new this week" : ""}`).join("; ")}.` : "",
    w.sellersIn.length ? `Entered the weekly top sellers: ${w.sellersIn.map((s) => `${s.name} (#${s.after})`).join(", ")}.` : "",
    w.wishlist.length ? `Most-wishlisted upcoming indie movers: ${w.wishlist.slice(0, 6).map((m) => `${m.name} ${m.before ? `#${m.before}` : "new"} → ${m.after ? `#${m.after}` : "left the list"}`).join("; ")}.` : "",
    `Tag shares among popular new indie releases (this week vs last, %): ${w.shares.slice(0, 8).map((s) => `${s.tag} ${s.now.toFixed(0)} vs ${s.prev.toFixed(0)}`).join(", ")}.`,
    `Track record so far: ${w.record.held} of ${w.record.judged} checked calls held up.`,
    `This week's daily headlines:\n${w.notes.map((n) => `- ${n.day}: ${n.headline}${n.changed.length ? ` (changed: ${n.changed.join("; ")})` : ""}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");
}
