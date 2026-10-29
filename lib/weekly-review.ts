import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runClaudeResearch } from "./claude";
import { listPlans, planTitle } from "./launch";
import { notify } from "./notify";
import { scrubReport } from "./scrub";
import { getWatchlist, type WatchItem } from "./watchlist";
import { getWeek, isWeekId, prevWeek, thisWeek, weekContext, weekEnd, type WeekStats } from "./weekly";
import { beginJob } from "./cancel";

const nextWeekOf = (week: string) => new Date(Date.parse(`${week}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

/**
 * The Monday weekly review: a research run (Claude Code on the subscription, like the daily one)
 * over the week's computed numbers (lib/weekly.ts), the daily headlines, the owner's watchlist and
 * their launch plans' progress. One file per week under .data/weekly/<monday>_weekly.json.
 */

const MODEL = process.env.RESEARCH_MODEL || "sonnet";
const DIR = path.join(process.cwd(), ".data", "weekly");
const TIMEOUT_MS = 15 * 60_000;
const STALE_MS = 18 * 60_000;
/** A week needs this many daily reports before a review can be written on request. */
export const MIN_DAYS = 3;
/** A week with this many daily reports gets its review written automatically. */
export const FULL_WEEK = 7;

export const EVENT_KINDS = { "next-fest": "Next Fest", sale: "Steam sale", festival: "Festival", showcase: "Showcase", other: "Event" } as const;
type EventKind = keyof typeof EVENT_KINDS;

export interface WeeklyResult {
  headline: string;
  summary: string;
  shifts: { title: string; evidence: string; meaning: string; kind: "data" | "opinion"; sources?: number[] }[];
  watchlist: { item: string; note: string }[];
  plans: { planId: string; status: "ahead" | "on-track" | "behind"; note: string; adjust: string[] }[];
  calls: string;
  nextWeek: string[];
  events: { name: string; date: string; endDate?: string; kind: EventKind; note: string; sources?: number[] }[];
  sources: { title: string; url: string }[];
}
export interface WeeklyReview {
  week: string;
  createdAt: string;
  state: "running" | "done" | "failed";
  finishedAt?: string;
  result?: WeeklyResult;
  error?: string;
}

// ---- Followed items and plan check-ins (computed; also shown on the page) ----
export interface WatchMove {
  item: WatchItem;
  dir: "up" | "down" | "same" | "none";
  text: string;
}
const pct = (x: number) => `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`;

export function watchMoves(items: WatchItem[], w: WeekStats): WatchMove[] {
  return items.map((item) => {
    const k = item.key;
    if (item.type === "category") {
      const b = w.board.find((r) => r.name.trim().toLowerCase() === k);
      if (!b) return { item, dir: "none", text: "Not on the board this week." };
      if (b.dir === "same") return { item, dir: "same", text: `Held at ${b.after}${b.steady ? " all week" : ""}.` };
      if (b.dir === "new") return { item, dir: "up", text: `Joined the board as ${b.after}.` };
      if (b.dir === "gone") return { item, dir: "down", text: `Left the board (was ${b.before}).` };
      return { item, dir: b.dir, text: `${b.before} → ${b.after}.` };
    }
    if (item.type === "tag") {
      const m = w.momentum.find((x) => x.tag.toLowerCase() === k);
      const s = w.shares.find((x) => x.tag.toLowerCase() === k);
      if (!m && !s) return { item, dir: "none", text: "Not enough releases with this tag in the store lists this week." };
      const parts = [
        m && `review pace ${m.paceNow.toFixed(1)}/day vs ${m.pacePrev.toFixed(1)} (${pct(m.change)})`,
        s && `${s.now.toFixed(0)}% of popular new releases vs ${s.prev.toFixed(0)}%`,
      ].filter(Boolean);
      const dir = m ? (m.change > 0.1 ? "up" : m.change < -0.1 ? "down" : "same") : "same";
      return { item, dir, text: `${parts.join("; ")}.` };
    }
    const appid = Number(k);
    const b = w.breakouts.find((x) => x.appid === appid);
    const sIn = w.sellersIn.find((x) => x.appid === appid);
    const sOut = w.sellersOut.find((x) => x.appid === appid);
    const wl = w.wishlist.find((x) => x.appid === appid);
    const parts = [
      b && `+${b.gained.toLocaleString("en-US")} reviews this week (${Math.round(b.perDay)}/day)`,
      sIn && `entered the weekly top sellers at #${sIn.after}`,
      sOut && `left the weekly top sellers`,
      wl && (wl.after ? `#${wl.after} most wishlisted${wl.before ? ` (was #${wl.before})` : " (new)"}` : `left the most-wishlisted list`),
    ].filter(Boolean);
    if (!parts.length) return { item, dir: "none", text: "Not in the store lists this week." };
    return { item, dir: sOut || (wl && !wl.after) ? "down" : "up", text: `${parts.join("; ")}.` };
  });
}

export interface PlanCheckin {
  id: string;
  title: string;
  due: number;
  doneDue: number;
  overdue: string[];
  nextWeek: number;
  total: number;
}

/** The latest launch plans' progress at the end of a week: steps due by then, how many are ticked. */
export async function planCheckins(week: string): Promise<PlanCheckin[]> {
  const end = weekEnd(week);
  const nextEnd = weekEnd(nextWeekOf(week));
  const plans = (await listPlans(20)).filter((p) => p.state === "done" && p.result && p.input.start <= end).slice(0, 3);
  return plans.map((p) => {
    const sched = p.result!.schedule;
    const due = sched.filter((s) => s.date <= end);
    const done = new Set(p.done ?? []);
    return {
      id: p.id,
      title: planTitle(p, 60),
      due: due.length,
      doneDue: due.filter((s) => done.has(s.id)).length,
      overdue: due.filter((s) => !done.has(s.id)).map((s) => s.title).slice(0, 6),
      nextWeek: sched.filter((s) => s.date > end && s.date <= nextEnd).length,
      total: sched.length,
    };
  });
}

// ---- Storage ----
const fileOf = (week: string) => path.join(DIR, `${week}_weekly.json`);

async function save(r: WeeklyReview) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(fileOf(r.week), JSON.stringify(r), "utf8");
}

export async function getReview(week: string): Promise<WeeklyReview | null> {
  if (!isWeekId(week)) return null;
  try {
    const r = JSON.parse(await fs.readFile(fileOf(week), "utf8")) as WeeklyReview;
    if (r.state === "running" && Date.now() - Date.parse(r.createdAt) > STALE_MS) return { ...r, state: "failed", error: "The review stopped without finishing (the app was probably closed while it ran)." };
    return r;
  } catch {
    return null;
  }
}

/** The newest finished review (for the events strip on the daily report). */
export async function latestReview(): Promise<WeeklyReview | null> {
  try {
    const files = (await fs.readdir(DIR)).filter((f) => f.endsWith("_weekly.json")).sort().reverse();
    for (const f of files) {
      const r = await getReview(f.slice(0, 10));
      if (r?.state === "done") return r;
    }
  } catch {}
  return null;
}

/** The most recent finished week (last Monday's week). */
export const lastCompletedWeek = () => prevWeek(thisWeek());

/**
 * Called after every daily report: writes the review for this week or last week once that week
 * has all FULL_WEEK daily reports and no review yet (a failed one is retried). Weeks with fewer
 * reports are left to the "Write the review" button. Resolves when the review is written, with
 * the week, or null when none was due. reviewBusy() is true meanwhile.
 */
export async function autoReview(): Promise<string | null> {
  if (busy) return null;
  for (const week of [thisWeek(), lastCompletedWeek()]) {
    const existing = await getReview(week);
    if (existing && existing.state !== "failed") continue;
    if ((await getWeek(week)).days.length < FULL_WEEK) continue;
    if (!claimReview()) return null;
    console.log(`[weekly] all ${FULL_WEEK} daily reports are in for ${week}; writing the review`);
    await runReview(week);
    return week;
  }
  return null;
}

// ---- Research ----
const SYSTEM = `You are a games-industry analyst writing a WEEKLY review of Steam/PC for a solo or small indie developer (Unreal Engine). The daily reports compare day to day; your job is the week-to-week picture: what actually moved over seven days, backed by the app's measured numbers, and what it means for this developer's ideas and launch plans.

Rules:
- Lead with the measured numbers you are given; use web search to explain them and to add a few deeper sources (weekly round-ups such as GameDiscoverCo, How To Market A Game, SteamDB weekly charts, event pages). Cite what you use.
- Tag each shift "data" when it rests on measured or sourced numbers, "opinion" when it's your reading.
- Never invent numbers, app ids, URLs or dates. Event dates must be real; say "expected" when not announced.
- Be specific and brief. Never mention blocked pages, HTTP errors or failed fetches.`;

async function prompt(stats: WeekStats) {
  const watch = watchMoves(await getWatchlist(), stats);
  const plans = await planCheckins(stats.week);
  return `Write the weekly review for the week of ${stats.week} to ${stats.end}. Today is ${new Date().toISOString().slice(0, 10)}.

THE APP'S MEASURED NUMBERS FOR THE WEEK
${weekContext(stats)}

WHAT THE DEVELOPER FOLLOWS (their watchlist)
${watch.length ? watch.map((m) => `- ${m.item.label} (${m.item.type}): ${m.text}`).join("\n") : "Nothing yet."}

THEIR LAUNCH PLANS (progress at the end of the week)
${
  plans.length
    ? plans.map((p) => `- ${p.title} [id ${p.id}]: ${p.doneDue} of ${p.due} steps due by now are done; ${p.nextWeek} steps next week.${p.overdue.length ? ` Not done yet: ${p.overdue.join("; ")}.` : ""}`).join("\n")
    : "No launch plans yet."
}

Write: a headline and short summary of the week; the 3 biggest shifts for indie developers (title, the evidence with numbers, what it means for them); a note per watchlist item that matters; a check per launch plan (ahead, on track or behind, and adjustments, including anything in the market this week that should change the plan); one or two sentences on how the report's calls are holding up; 3–5 things to watch next week; and Steam sales, Next Fest editions, festivals and showcases in the next 8 weeks with real dates.

Return the result as structured output. Number sources from 0.`;
}

const sourcesProp = { type: "array", items: { type: "integer" } };
const SCHEMA = {
  type: "object",
  required: ["headline", "summary", "shifts", "watchlist", "plans", "calls", "nextWeek", "events", "sources"],
  properties: {
    headline: { type: "string", description: "One sentence: the week for indie developers." },
    summary: { type: "string" },
    shifts: {
      type: "array",
      items: { type: "object", required: ["title", "evidence", "meaning", "kind"], properties: { title: { type: "string" }, evidence: { type: "string" }, meaning: { type: "string" }, kind: { type: "string", enum: ["data", "opinion"] }, sources: sourcesProp } },
    },
    watchlist: { type: "array", items: { type: "object", required: ["item", "note"], properties: { item: { type: "string" }, note: { type: "string" } } } },
    plans: {
      type: "array",
      items: {
        type: "object",
        required: ["planId", "status", "note", "adjust"],
        properties: { planId: { type: "string" }, status: { type: "string", enum: ["ahead", "on-track", "behind"] }, note: { type: "string" }, adjust: { type: "array", items: { type: "string" } } },
      },
    },
    calls: { type: "string" },
    nextWeek: { type: "array", items: { type: "string" } },
    events: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "date", "kind", "note"],
        properties: { name: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, endDate: { type: "string" }, kind: { type: "string", enum: Object.keys(EVENT_KINDS) }, note: { type: "string" }, sources: sourcesProp },
      },
    },
    sources: { type: "array", items: { type: "object", required: ["title", "url"], properties: { title: { type: "string" }, url: { type: "string" } } } },
  },
};

const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

function normalize(raw: unknown, planIds: string[]): WeeklyResult {
  const d = (raw ?? {}) as Record<string, unknown>;
  const sources = arr<{ title?: unknown; url?: unknown }>(d.sources)
    .filter((x) => typeof x?.url === "string" && /^https?:\/\//.test(x.url as string))
    .map((x) => ({ title: str(x.title) || (x.url as string), url: x.url as string }));
  const valid = (ids: unknown) => arr<unknown>(ids).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < sources.length);
  const r: WeeklyResult = {
    headline: str(d.headline),
    summary: str(d.summary),
    shifts: arr<Record<string, unknown>>(d.shifts)
      .map((s) => ({ title: str(s.title), evidence: str(s.evidence), meaning: str(s.meaning), kind: (s.kind === "data" ? "data" : "opinion") as "data" | "opinion", sources: valid(s.sources) }))
      .filter((s) => s.title)
      .slice(0, 5),
    watchlist: arr<Record<string, unknown>>(d.watchlist).map((w) => ({ item: str(w.item), note: str(w.note) })).filter((w) => w.item && w.note),
    plans: arr<Record<string, unknown>>(d.plans)
      .filter((p) => planIds.includes(str(p.planId)))
      .map((p) => ({ planId: str(p.planId), status: (["ahead", "on-track", "behind"].includes(str(p.status)) ? str(p.status) : "on-track") as WeeklyResult["plans"][number]["status"], note: str(p.note), adjust: arr<unknown>(p.adjust).map(str).filter(Boolean) })),
    calls: str(d.calls),
    nextWeek: arr<unknown>(d.nextWeek).map(str).filter(Boolean),
    events: arr<Record<string, unknown>>(d.events)
      .filter((e) => isDay(e.date) && str(e.name))
      .map((e) => ({ name: str(e.name), date: e.date as string, endDate: isDay(e.endDate) ? (e.endDate as string) : undefined, kind: (str(e.kind) in EVENT_KINDS ? str(e.kind) : "other") as EventKind, note: str(e.note), sources: valid(e.sources) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    sources,
  };
  return scrubReport(r as never) as unknown as WeeklyResult;
}

let busy = false;
export const reviewBusy = () => busy;

/** Starts a review for a week (claimed synchronously). Returns false when one is already running. */
export function claimReview() {
  if (busy) return false;
  busy = true;
  beginJob("review");
  return true;
}

/** Runs the review for a week. Never throws; frees the slot. */
export async function runReview(week: string) {
  const started: WeeklyReview = { week, createdAt: new Date().toISOString(), state: "running" };
  try {
    await save(started);
    const stats = await getWeek(week);
    if (stats.days.length < MIN_DAYS) throw new Error(`This week has only ${stats.days.length} daily report${stats.days.length === 1 ? "" : "s"}; a review needs ${MIN_DAYS}.`);
    const planIds = (await planCheckins(week)).map((p) => p.id);
    const { data } = await runClaudeResearch({ system: SYSTEM, prompt: await prompt(stats), schema: SCHEMA, model: MODEL, timeoutMs: TIMEOUT_MS, job: "review" });
    const result = normalize(data, planIds);
    if (!result.headline) throw new Error("The review came back incomplete");
    await save({ ...started, state: "done", finishedAt: new Date().toISOString(), result });
    notify("Your week in review", result.shifts[0]?.title ?? result.headline, `/weekly?week=${week}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[weekly] review failed:", message);
    await save({ ...started, state: "failed", finishedAt: new Date().toISOString(), error: message }).catch(() => {});
  } finally {
    busy = false;
  }
}
