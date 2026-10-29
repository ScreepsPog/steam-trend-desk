import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { AI_LEVELS, AI_USES, classifyAi, LEVEL_ORDER, type AiLevel, type AiUse } from "./ai-shared";
import { median, MIN_AGE_DAYS } from "./measured";
import { getReport, listAllReports } from "./storage";
import type { AiApp, MarketApp, Report } from "./types";

/**
 * AI on Steam. Each game's store page carries the developer's "AI Generated Content Disclosure" when
 * they declared AI use (Valve's store, not SteamDB). It's read once per game and cached in
 * .data/ai-disclosures.json (re-checked after RECHECK_DAYS), saved on the store snapshot as
 * `MarketApp.ai`, and measured here: how games with and without a disclosure do, by severity and by
 * kind of use, overall and with Chinese players. No Claude call.
 */

const STORE = "https://store.steampowered.com";
const CACHE = path.join(process.cwd(), ".data", "ai-disclosures.json");
const RECHECK_DAYS = 14;
/** New store pages read per run (the rest wait for the next run; the cache fills over a few days). */
const MAX_FETCH = 60;
const DAY = 86_400_000;
const WINDOW_DAYS = 90;
/** Groups need this many games before their numbers are shown. */
export const MIN_AI_GAMES = 3;

interface Cached extends AiApp {
  checkedAt: string;
}

async function readCache(): Promise<Record<string, Cached>> {
  try {
    return JSON.parse(await fs.readFile(CACHE, "utf8"));
  } catch {
    return {};
  }
}

const decode = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The disclosure on one store page. Undefined when the page couldn't be read as a game page
 * (an error, an age gate, a removed game), so "unknown" never reads as "no AI".
 */
export function parseDisclosure(html: string): AiApp | undefined {
  const at = html.search(/AI Generated Content Disclosure/i);
  if (at < 0) return /apphub_AppName|game_area_purchase|id="appHubAppName"/.test(html) ? { disclosed: false, uses: [], level: "none" } : undefined;
  const after = html.slice(at, at + 6000);
  const block = /AI Generated Content Disclosure\s*<\/h2>([\s\S]*?)<\/div>/i.exec(after)?.[1] ?? after.slice(0, 2500);
  const text = decode(block)
    .replace(/^AI Generated Content Disclosure\s*/i, "")
    .replace(/The developers describe how their game uses AI Generated Content like this:?\s*/i, "")
    .slice(0, 600)
    .trim();
  const { uses, level } = classifyAi(text);
  return { disclosed: true, uses, level, text: text || undefined };
}

async function fetchDisclosure(appid: number): Promise<AiApp | undefined> {
  const res = await fetch(`${STORE}/app/${appid}/?l=english&cc=US`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    // Past the age check, so mature games' pages load too.
    headers: { cookie: "birthtime=0; lastagecheckage=1-0-1990; mature_content=1; wants_mature_content=1", "accept-language": "en-US,en;q=0.9" },
  });
  if (!res.ok) return undefined;
  return parseDisclosure(await res.text());
}

/** Adds `ai` to each game: from the cache when fresh, else read from its store page (MAX_FETCH per run). Never throws. */
export async function addAi(apps: MarketApp[], log: string[]) {
  const cache = await readCache();
  const fresh = (c?: Cached) => c && Date.now() - Date.parse(c.checkedAt) < RECHECK_DAYS * DAY;
  const todo = apps.filter((a) => !fresh(cache[a.appid])).slice(0, MAX_FETCH);
  let failed = 0;
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(
      todo.slice(i, i + 4).map(async (a) => {
        const d = await fetchDisclosure(a.appid).catch(() => undefined);
        if (!d) return void failed++;
        cache[a.appid] = { ...d, checkedAt: new Date().toISOString() };
      }),
    );
  }
  for (const a of apps) {
    const c = cache[a.appid];
    if (c) a.ai = { disclosed: c.disclosed, uses: c.uses, level: c.level, ...(c.text ? { text: c.text.slice(0, 300) } : {}) };
  }
  if (todo.length) {
    await fs.mkdir(path.dirname(CACHE), { recursive: true });
    await fs.writeFile(CACHE, JSON.stringify(cache), "utf8");
  }
  if (failed) log.push(`AI disclosures: ${failed} of ${todo.length} store pages didn't load`);
}

// ---- Measured ----
export interface AiGroup {
  n: number;
  /** New indie releases in the group with a review pace. */
  paced: number;
  medianPace?: number;
  medianPositive?: number;
  /** Weekly top sellers in the group. */
  topSellers: number;
  /** Median share of reviews written in Simplified Chinese, and Chinese reviewers' positive share. */
  zhShare?: number;
  zhPositive?: number;
  zhN: number;
}
export interface AiGame {
  appid: number;
  name: string;
  level: AiLevel;
  uses: AiUse[];
  text?: string;
  reviews?: number;
  positivePct?: number;
  zhShare?: number;
  list: "top" | "new";
}
export interface AiMeasured {
  snapshots: number;
  windowDays: number;
  /** Games whose disclosure is known. */
  known: number;
  disclosed: number;
  /** Share of top sellers / new indie releases with a disclosure. */
  share: { top?: { yes: number; of: number }; new?: { yes: number; of: number } };
  withAi: AiGroup;
  withoutAi: AiGroup;
  byLevel: { level: AiLevel; group: AiGroup }[];
  byUse: { use: AiUse; group: AiGroup }[];
  games: AiGame[];
}

interface Seen {
  at: number;
  app: MarketApp;
  list: "top" | "new";
}

/** From the snapshots in the last WINDOW_DAYS up to `asOfIso`: each game's latest sighting that has `ai`. */
export async function getAiMeasured(asOfIso: string): Promise<AiMeasured> {
  const asOf = new Date(asOfIso).getTime();
  const ids = (await listAllReports()).filter((s) => {
    const t = new Date(s.generatedAt).getTime();
    return t <= asOf && t >= asOf - WINDOW_DAYS * DAY;
  });
  const reports = (await Promise.all(ids.map((s) => getReport(s.id)))).filter((r): r is Report => Boolean(r?.marketSnapshot));
  const latest = new Map<number, Seen>();
  let snapshots = 0;
  for (const r of reports) {
    const snap = r.marketSnapshot!;
    const at = new Date(snap.fetchedAt || r.generatedAt).getTime();
    let any = false;
    for (const [list, apps] of [["top", snap.topSellers ?? []], ["new", snap.newIndie ?? []]] as const) {
      for (const app of apps) {
        if (!app.ai) continue;
        any = true;
        const prev = latest.get(app.appid);
        const which = prev?.list === "top" ? "top" : list;
        if (!prev || at >= prev.at) latest.set(app.appid, { at, app, list: which });
        else if (which !== prev.list) prev.list = which;
      }
    }
    if (any) snapshots++;
  }
  const seen = [...latest.values()];
  const pace = (s: Seen) => (s.list === "new" && s.app.released && s.app.reviews != null ? s.app.reviews / Math.max(MIN_AGE_DAYS, (s.at - new Date(s.app.released).getTime()) / DAY) : undefined);
  const zhShare = (a: MarketApp) => (a.zh?.total && a.zh.total >= 20 ? Math.min(1, (a.zh.reviews ?? 0) / a.zh.total) : undefined);
  const zhPositive = (a: MarketApp) => (a.zh?.reviews && a.zh.reviews >= 10 && a.zh.positive != null ? (a.zh.positive / a.zh.reviews) * 100 : undefined);
  const group = (xs: Seen[]): AiGroup => {
    const paces = xs.map(pace).filter((x): x is number => x !== undefined);
    const pos = xs.map((s) => s.app.positivePct).filter((x): x is number => typeof x === "number");
    const zs = xs.map((s) => zhShare(s.app)).filter((x): x is number => x !== undefined);
    const zp = xs.map((s) => zhPositive(s.app)).filter((x): x is number => x !== undefined);
    return {
      n: xs.length,
      paced: paces.length,
      medianPace: paces.length ? median(paces) : undefined,
      medianPositive: pos.length ? Math.round(median(pos)) : undefined,
      topSellers: xs.filter((s) => s.list === "top").length,
      zhShare: zs.length ? median(zs) : undefined,
      zhPositive: zp.length ? Math.round(median(zp)) : undefined,
      zhN: zs.length,
    };
  };
  const ai = seen.filter((s) => s.app.ai!.disclosed);
  const noAi = seen.filter((s) => !s.app.ai!.disclosed);
  const share = (list: "top" | "new") => {
    const xs = seen.filter((s) => s.list === list);
    return xs.length ? { yes: xs.filter((s) => s.app.ai!.disclosed).length, of: xs.length } : undefined;
  };
  return {
    snapshots,
    windowDays: WINDOW_DAYS,
    known: seen.length,
    disclosed: ai.length,
    share: { top: share("top"), new: share("new") },
    withAi: group(ai),
    withoutAi: group(noAi),
    byLevel: LEVEL_ORDER.map((level) => ({ level, group: group(seen.filter((s) => s.app.ai!.level === level)) })).filter((x) => x.group.n > 0),
    byUse: (Object.keys(AI_USES) as AiUse[])
      .map((use) => ({ use, group: group(ai.filter((s) => s.app.ai!.uses.includes(use))) }))
      .filter((x) => x.group.n > 0)
      .sort((a, b) => b.group.n - a.group.n),
    games: ai
      .map((s) => ({ appid: s.app.appid, name: s.app.name, level: s.app.ai!.level, uses: s.app.ai!.uses, text: s.app.ai!.text, reviews: s.app.reviews, positivePct: s.app.positivePct, zhShare: zhShare(s.app), list: s.list }))
      .sort((a, b) => LEVEL_ORDER.indexOf(b.level) - LEVEL_ORDER.indexOf(a.level) || (b.reviews ?? 0) - (a.reviews ?? 0))
      .slice(0, 12),
  };
}

const fmt = (x?: number) => (x === undefined ? "?" : x >= 10 ? x.toFixed(0) : x.toFixed(1));

/** The measured AI numbers as prompt text (daily research and China research). Empty when nothing is measured. */
export function aiContext(m: AiMeasured, china = false): string {
  if (m.known < 2 * MIN_AI_GAMES) return "";
  const g = (x: AiGroup) =>
    china
      ? `${x.n} games, median ${x.zhShare !== undefined ? `${Math.round(x.zhShare * 100)}% of reviews in Chinese` : "?"}${x.zhPositive !== undefined ? `, ${x.zhPositive}% of Chinese reviews positive` : ""}`
      : `${x.n} games, median ${fmt(x.medianPace)} reviews/day (new indie), ${x.medianPositive ?? "?"}% positive`;
  return `AI on Steam (the app's own reading of each store page's "AI Generated Content Disclosure", ${m.known} games): ${m.disclosed} disclose AI use. With a disclosure: ${g(m.withAi)}. Without: ${g(m.withoutAi)}.${
    m.byLevel.length ? ` By severity: ${m.byLevel.filter((l) => l.level !== "none").map((l) => `${AI_LEVELS[l.level].label} ${l.group.n}`).join(", ")}.` : ""
  } Treat these as data; they are small samples.`;
}
