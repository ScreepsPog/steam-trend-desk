import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runClaudeResearch } from "./claude";
import { buildVocab, key, median, MIN_AGE_DAYS, SKIP_TAGS, tagsForCategory, hasAny } from "./measured";
import { aiContext, getAiMeasured } from "./ai";
import { notify } from "./notify";
import { scrubReport } from "./scrub";
import { getLatestReport, getReport, listAllReports } from "./storage";
import { BREAKOUT_ITEM, CATEGORY_ITEM, normalizeBreakouts, normalizeCategories } from "./research";
import type { Breakout, Category, MarketApp, Niche, Report } from "./types";
import { isWeekId, prevWeek, thisWeek } from "./weekly";
import { EVENT_KINDS, getReview } from "./weekly-review";
import { LEVELS, type Level } from "./china-shared";
import { beginJob } from "./cancel";

/**
 * The China page: Steam's Chinese-speaking players, for a solo Western indie developer.
 * Two halves:
 * - Measured (no Claude call): from the Chinese data saved on each store snapshot (lib/steam-market.ts):
 *   how many reviews are written in Simplified Chinese, which tags Chinese players review most, how
 *   many games support Simplified Chinese and how those do, prices on the Chinese store.
 * - Researched (subscription, weekly after the weekly review or on request): the market, what players
 *   reward, what makes them refund or review badly, the culture, how to blend with Western tastes,
 *   channels, events, pricing, localization. One file per week under .data/china/<monday>_china.json.
 */

const MODEL = process.env.RESEARCH_MODEL || "sonnet";
const DIR = path.join(process.cwd(), ".data", "china");
const TIMEOUT_MS = 25 * 60_000;
const STALE_MS = TIMEOUT_MS + 3 * 60_000;
const WINDOW_DAYS = 30;
const DAY = 86_400_000;
/** A game's Chinese share is only counted with this many reviews in total. */
export const MIN_REVIEWS = 20;
/** Tags and categories need this many measured games. */
export const MIN_GAMES = 3;
/** The automatic weekly run skips itself when China research is younger than this. */
const FRESH_MS = 5 * DAY;

// ---- Measured ----
export interface ZhGame {
  appid: number;
  name: string;
  share: number;
  reviews: number;
  total: number;
  supported?: boolean;
  price?: string;
  priceCN?: string;
  list: "top" | "new";
}
export interface ZhShare {
  share: number;
  n: number;
}
export interface ChinaMeasured {
  snapshots: number;
  windowDays: number;
  /** Games with Chinese review counts (MIN_REVIEWS+). */
  games: number;
  /** Median share of reviews written in Simplified Chinese. */
  topShare?: ZhShare;
  newShare?: ZhShare;
  /** Games supporting Simplified Chinese, of those whose languages are known. */
  support: { top?: { yes: number; of: number }; new?: { yes: number; of: number } };
  /** New indie releases: median reviews/day with and without Simplified Chinese. */
  pace?: { with: { pace: number; n: number }; without: { pace: number; n: number } };
  /** By Steam tag, highest Chinese share first (MIN_GAMES+ games each). */
  byTag: { tag: string; share: number; n: number }[];
  /** Most-reviewed-in-Chinese games. */
  topGames: ZhGame[];
  /** Popular in Chinese without Simplified Chinese support: what players are asking for. */
  wanted: ZhGame[];
  /** Keyed by board category name. */
  byCategory: Record<string, ZhShare>;
}

interface Seen {
  at: number;
  app: MarketApp;
  list: "top" | "new";
}

const shareOf = (a: MarketApp) => (a.zh?.total ? Math.min(1, (a.zh.reviews ?? 0) / a.zh.total) : undefined);

/** From the snapshots in the last WINDOW_DAYS up to `asOfIso`; latest sighting of each game. */
export async function getChinaMeasured(asOfIso: string, categories: Category[] = []): Promise<ChinaMeasured> {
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
        if (!app.zh) continue;
        any = true;
        const prev = latest.get(app.appid);
        // Latest sighting wins; a game ever seen among the top sellers counts as one.
        const which = prev?.list === "top" ? "top" : list;
        if (!prev || at >= prev.at) latest.set(app.appid, { at, app, list: which });
        else if (which !== prev.list) prev.list = which;
      }
    }
    if (any) snapshots++;
  }
  const seen = [...latest.values()];
  const measured = seen.filter((s) => (s.app.zh?.total ?? 0) >= MIN_REVIEWS && shareOf(s.app) !== undefined);
  const game = (s: Seen): ZhGame => ({
    appid: s.app.appid,
    name: s.app.name,
    share: shareOf(s.app)!,
    reviews: s.app.zh!.reviews ?? 0,
    total: s.app.zh!.total ?? 0,
    supported: s.app.zh?.supported,
    price: s.app.price,
    priceCN: s.app.zh?.priceCN,
    list: s.list,
  });
  const games = measured.map(game);
  const share = (xs: ZhGame[]): ZhShare | undefined => (xs.length ? { share: median(xs.map((g) => g.share)), n: xs.length } : undefined);
  const support = (list: "top" | "new") => {
    const known = seen.filter((s) => s.list === list && s.app.zh?.supported !== undefined);
    return known.length ? { yes: known.filter((s) => s.app.zh!.supported).length, of: known.length } : undefined;
  };

  // Review pace of new releases with vs without Simplified Chinese (same rule as lib/measured.ts).
  const paceOf = (s: Seen) => (s.app.reviews ?? 0) / Math.max(MIN_AGE_DAYS, (s.at - new Date(s.app.released!).getTime()) / DAY);
  const fresh = seen.filter((s) => s.list === "new" && s.app.released && s.app.zh?.supported !== undefined);
  const withZh = fresh.filter((s) => s.app.zh!.supported).map(paceOf);
  const without = fresh.filter((s) => !s.app.zh!.supported).map(paceOf);

  // Chinese share by tag.
  const byTagMap = new Map<string, { tag: string; shares: number[] }>();
  for (const s of measured) {
    for (const t of new Set(s.app.tags)) {
      if (SKIP_TAGS.has(t.toLowerCase())) continue;
      const e = byTagMap.get(key(t)) ?? { tag: t, shares: [] };
      e.shares.push(shareOf(s.app)!);
      byTagMap.set(key(t), e);
    }
  }
  const byTag = [...byTagMap.values()]
    .filter((e) => e.shares.length >= MIN_GAMES)
    .map((e) => ({ tag: e.tag, share: median(e.shares), n: e.shares.length }))
    .sort((a, b) => b.share - a.share || b.n - a.n);

  const vocab = buildVocab(seen.map((s) => s.app));
  const byCategory: Record<string, ZhShare> = {};
  for (const c of categories) {
    const { tags } = tagsForCategory(c, vocab);
    if (!tags.length) continue;
    const has = hasAny(tags);
    const s = share(games.filter((g) => has(latest.get(g.appid)!.app)));
    if (s && s.n >= MIN_GAMES) byCategory[c.name] = s;
  }

  return {
    snapshots,
    windowDays: WINDOW_DAYS,
    games: games.length,
    topShare: share(games.filter((g) => g.list === "top")),
    newShare: share(games.filter((g) => g.list === "new")),
    support: { top: support("top"), new: support("new") },
    pace: withZh.length >= MIN_GAMES && without.length >= MIN_GAMES ? { with: { pace: median(withZh), n: withZh.length }, without: { pace: median(without), n: without.length } } : undefined,
    byTag,
    topGames: [...games].filter((g) => g.total >= 100).sort((a, b) => b.share - a.share).slice(0, 10),
    wanted: games.filter((g) => g.supported === false && g.share >= 0.15).sort((a, b) => b.share - a.share).slice(0, 6),
    byCategory,
  };
}

const pctText = (x: number) => `${Math.round(x * 100)}%`;

/** The measured numbers as prompt text. Empty when there is nothing measured yet. */
export function chinaMeasuredContext(m: ChinaMeasured): string {
  if (!m.games) return "";
  const lines = [
    `The app's own measurements (Valve's store APIs, ${m.snapshots} snapshot${m.snapshots === 1 ? "" : "s"} over the last ${m.windowDays} days, ${m.games} games with ${MIN_REVIEWS}+ reviews). Treat these as data:`,
    m.topShare && `- Weekly top sellers: median ${pctText(m.topShare.share)} of reviews written in Simplified Chinese (${m.topShare.n} games).`,
    m.newShare && `- Popular new indie releases: median ${pctText(m.newShare.share)} (${m.newShare.n} games).`,
    m.support.top && `- Simplified Chinese support: ${m.support.top.yes} of ${m.support.top.of} top sellers${m.support.new ? `, ${m.support.new.yes} of ${m.support.new.of} new indie releases` : ""}.`,
    m.pace && `- New indie releases with Simplified Chinese: median ${m.pace.with.pace.toFixed(1)} reviews/day (${m.pace.with.n} games) vs ${m.pace.without.pace.toFixed(1)} without (${m.pace.without.n}).`,
    m.byTag.length && `- Highest Chinese share by tag: ${m.byTag.slice(0, 10).map((t) => `${t.tag} ${pctText(t.share)} (${t.n})`).join(", ")}.`,
    m.byTag.length > 10 && `- Lowest: ${m.byTag.slice(-5).map((t) => `${t.tag} ${pctText(t.share)} (${t.n})`).join(", ")}.`,
    m.topGames.length && `- Most reviewed in Chinese: ${m.topGames.slice(0, 8).map((g) => `${g.name} ${pctText(g.share)}${g.priceCN ? ` (${g.priceCN} in China${g.price ? ` vs ${g.price}` : ""})` : ""}`).join("; ")}.`,
    m.wanted.length && `- Big Chinese audiences without Simplified Chinese support: ${m.wanted.map((g) => `${g.name} ${pctText(g.share)}`).join("; ")}.`,
  ];
  return lines.filter(Boolean).join("\n");
}

// ---- Research ----
export { LEVELS, type Level };
type EventKind = keyof typeof EVENT_KINDS;
type Kind = "data" | "opinion";

export interface ChinaResult {
  headline: string;
  summary: string;
  /** Report-style parts (the page reuses the daily report's components): key facts, the China board,
   * breakouts with Chinese players, next steps, niches, what to avoid, caveats. Empty on research saved
   * before they existed. */
  tldr: string[];
  categories: Category[];
  breakouts: Breakout[];
  recommendations: string[];
  niches: Niche[];
  avoid: string[];
  caveats: string[];
  numbers: { label: string; value: string; note: string; kind: Kind; sources?: number[] }[];
  likes: { title: string; detail: string; examples: string[]; kind: Kind; sources?: number[] }[];
  refunds: { trigger: string; detail: string; avoid: string; kind: Kind; sources?: number[] }[];
  vibe: { title: string; detail: string; kind: Kind; sources?: number[] }[];
  blend: { genre: string; china: Level; west: Level; note: string }[];
  mix: { title: string; detail: string }[];
  channels: { name: string; what: string; how: string }[];
  events: { name: string; date: string; endDate?: string; kind: EventKind; note: string; sources?: number[] }[];
  pricing: { advice: string; kind: Kind; sources?: number[] };
  localization: string[];
  changed: string[];
  sources: { title: string; url: string }[];
}
export interface ChinaResearch {
  week: string;
  createdAt: string;
  state: "running" | "done" | "failed";
  finishedAt?: string;
  error?: string;
  result?: ChinaResult;
}

const fileOf = (week: string) => path.join(DIR, `${week}_china.json`);
async function save(r: ChinaResearch) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(fileOf(r.week), JSON.stringify(r), "utf8");
}

export async function getChina(week: string): Promise<ChinaResearch | null> {
  if (!isWeekId(week)) return null;
  try {
    const r = JSON.parse(await fs.readFile(fileOf(week), "utf8")) as ChinaResearch;
    if (r.state === "running" && Date.now() - Date.parse(r.createdAt) > STALE_MS) return { ...r, state: "failed", error: "Stopped without finishing (the app was probably closed while it ran)." };
    return r.result ? { ...r, result: withDefaults(r.result) } : r;
  } catch {
    return null;
  }
}

/** Research saved before the report-style fields existed reads as having none. */
function withDefaults(r: ChinaResult): ChinaResult {
  return { ...r, tldr: r.tldr ?? [], categories: r.categories ?? [], breakouts: r.breakouts ?? [], recommendations: r.recommendations ?? [], niches: r.niches ?? [], avoid: r.avoid ?? [], caveats: r.caveats ?? [] };
}

/** Newest first. */
export async function listChina(): Promise<ChinaResearch[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(DIR)).filter((f) => f.endsWith("_china.json")).sort().reverse();
  } catch {}
  return (await Promise.all(files.map((f) => getChina(f.slice(0, 10))))).filter((r): r is ChinaResearch => r !== null);
}

/** The newest finished China research. */
export async function latestChina(): Promise<ChinaResearch | null> {
  return (await listChina()).find((r) => r.state === "done" && r.result) ?? null;
}

let busy = false;
export const chinaBusy = () => busy;
export function claimChina() {
  if (busy) return false;
  busy = true;
  beginJob("china");
  return true;
}

/**
 * After a weekly review (lib/followups.ts): China research for that week, unless one is younger than
 * FRESH_MS (a refresh from the button counts). Resolves when written; null when nothing was due.
 */
export async function autoChina(only?: string): Promise<string | null> {
  if (busy) return null;
  const last = await latestChina();
  if (last && Date.now() - Date.parse(last.finishedAt ?? last.createdAt) < FRESH_MS) return null;
  for (const week of only ? [only] : [thisWeek(), prevWeek(thisWeek())]) {
    if ((await getReview(week))?.state !== "done") continue;
    const existing = await getChina(week);
    if (existing && existing.state !== "failed") continue;
    if (!claimChina()) return null;
    console.log(`[china] researching the Chinese market for the week of ${week}`);
    await runChina(week);
    return week;
  }
  return null;
}

const SYSTEM = `You are a games-market analyst who knows the Chinese PC games market and Chinese Steam players well, and reads Chinese-language sources. You write for one solo Western indie developer (Unreal Engine) who wants to reach Chinese players on Steam alongside Western ones, without a Chinese publisher.

Scope: Chinese-speaking players buying on global Steam (mainland China first; mention Taiwan/Hong Kong/Traditional Chinese where it matters). Releasing on global Steam needs no Chinese publishing licence; say so only where it matters, and don't give legal advice.

Research:
- Use the measured Steam numbers you are given first. Then search in English and in Chinese: Steam's hardware and software survey (language share), Steam/Valve announcements, Niko Partners, GameLook, 游戏葡萄 (YouXiPuTao), 触乐 (Chuapp), 机核 (Gcores), Bilibili, Xiaohongshu, Zhihu and Tieba discussions, Steam review sections in Simplified Chinese, How To Market A Game and GameDiscoverCo posts about Chinese players, and developer post-mortems about launching in China.
- Look at what Chinese players actually say in Steam reviews (in Chinese) for the games in the data: what they praise, what they refund or review negatively over.

Rules:
- Tag each point "data" when it rests on measured or sourced numbers, "opinion" when it's your reading. Cite sources by index.
- Never invent numbers, app ids, URLs or dates. Event dates must be real; say "expected" when not announced.
- Be concrete and practical (what to do, what to avoid). Be respectful and factual about culture; no stereotypes.
- Content that's sensitive in China (political topics, maps, flags) is covered only as practical advice on what gets games review-bombed or removed.
- Never mention blocked pages, HTTP errors or failed fetches.`;

function boardLines(report: Report) {
  return (report.categories ?? []).map((c) => `- ${c.name} [${c.verdict}]${c.steamTags?.length ? ` tags: ${c.steamTags.join(", ")}` : ""}`).join("\n");
}

async function prompt(week: string, report: Report, measured: string, previous: ChinaResult | undefined) {
  return `Research the Chinese Steam market for this developer. Week of ${week}; today is ${new Date().toISOString().slice(0, 10)}.

${measured || "The app has no measured Chinese numbers yet."}

TODAY'S CATEGORY BOARD (Western market view)
${boardLines(report)}
${
  previous
    ? `\nLAST TIME (update it; say what changed)\n${previous.headline}\nLikes: ${previous.likes.map((l) => l.title).join("; ")}\nRefund triggers: ${previous.refunds.map((r) => r.trigger).join("; ")}\nBlend: ${previous.blend.map((b) => `${b.genre} China ${b.china}/West ${b.west}`).join("; ")}${
        previous.categories?.length
          ? `\nChina board (reuse these exact names when a category is still on it, so the app can track verdict changes; change a verdict only when the evidence changed):\n${previous.categories.map((c) => `- ${c.name}: ${c.verdict}${c.flipIf ? `; would change if: ${c.flipIf}` : ""}`).join("\n")}`
          : ""
      }`
    : ""
}

Write:
- headline: one paragraph for this developer: which kinds of games to bring to Chinese players on Steam right now and why (its first sentence is shown large). summary: a short paragraph on where the market is.
- tldr: 3–5 key facts with numbers.
- categories: 6–10 kinds of games scored for a solo Western indie developer selling to Chinese players on global Steam, best bet first, at least two "careful" or "avoid". Same fields as a category board: verdict (build / consider / careful / avoid for China), pitch, odds (the demand signal among Chinese players: share of reviews in Chinese, sales, Bilibili traction), price (in yuan, e.g. "¥ 38–58"), scope, examples (games that prove it with Chinese players; appid only from a Steam/SteamDB URL or the data above), winningHook (what wins Chinese players), risks (China-specific), engineFit (engine and tech notes that matter in China, e.g. performance on mid-range PCs, servers and latency, anti-cheat), trend, confidence, flipIf, steamTags (1–3 exact Steam tags; the app measures the Chinese share of reviews on them).
- breakouts: 4–8 games that broke out with Chinese players recently, Western indies first, with price and what Chinese players liked (tier indie / aa / aaa / f2p).
- recommendations: 4–6 concrete next steps for this developer to reach Chinese players.
- niches: 3–5 kinds of games Chinese players want that few make, with why. avoid: 2–4 things to avoid for China.
- caveats: 1–3 limits of this research.
- numbers: 3–6 key numbers (e.g. Simplified Chinese share of Steam users, share of reviews in Chinese for indie hits, typical prices in yuan), each sourced or from the measured data.
- likes: 4–7 genres, themes and features Chinese players reward, with 1–3 example games each.
- refunds: 5–8 things that make Chinese players refund or review negatively (e.g. no Chinese, machine translation, pricing, region locks, server/latency, content), each with how to avoid it.
- vibe: 3–5 points on the player culture (how they discover games, how they talk about them, what "good value" means, review culture).
- blend: 6–10 genres or game types rated for China and for the West (strong/good/weak), with a note, so the developer can see which travel well both ways.
- mix: 3–5 concrete ways to design or market one game so it grows with both audiences.
- channels: where to market to Chinese players (e.g. Bilibili, Douyin, Xiaohongshu, Weibo, Tieba, streamers, Steam China community), what each is good for and how a solo Western developer can use it.
- events: Steam sales and Chinese-market events in the next 12 weeks (Lunar New Year sale, showcases, festivals) with real dates.
- pricing: advice on Chinese regional pricing.
- localization: a short checklist for Simplified Chinese (what to translate, fonts, testing, store page, community).
- changed: what's new since last time (empty the first time).

Return the result as structured output. Number sources from 0.`;
}

const src = { type: "array", items: { type: "integer" } };
const kind = { type: "string", enum: ["data", "opinion"] };
const level = { type: "string", enum: [...LEVELS] };
// Built when used: EVENT_KINDS comes from weekly-review, which can still be loading at import time (import cycle via launch → idea → china).
const schema = () => ({
  type: "object",
  required: ["headline", "summary", "tldr", "categories", "breakouts", "recommendations", "niches", "avoid", "caveats", "numbers", "likes", "refunds", "vibe", "blend", "mix", "channels", "events", "pricing", "localization", "changed", "sources"],
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    tldr: { type: "array", items: { type: "string" } },
    categories: { type: "array", items: CATEGORY_ITEM },
    breakouts: { type: "array", items: BREAKOUT_ITEM },
    recommendations: { type: "array", items: { type: "string" } },
    niches: { type: "array", items: { type: "object", required: ["name", "why"], properties: { name: { type: "string" }, why: { type: "string" } } } },
    avoid: { type: "array", items: { type: "string" } },
    caveats: { type: "array", items: { type: "string" } },
    numbers: { type: "array", items: { type: "object", required: ["label", "value", "note", "kind"], properties: { label: { type: "string" }, value: { type: "string", description: "Short, e.g. '38%' or '¥ 48'" }, note: { type: "string" }, kind, sources: src } } },
    likes: { type: "array", items: { type: "object", required: ["title", "detail", "examples", "kind"], properties: { title: { type: "string" }, detail: { type: "string" }, examples: { type: "array", items: { type: "string" } }, kind, sources: src } } },
    refunds: { type: "array", items: { type: "object", required: ["trigger", "detail", "avoid", "kind"], properties: { trigger: { type: "string" }, detail: { type: "string" }, avoid: { type: "string" }, kind, sources: src } } },
    vibe: { type: "array", items: { type: "object", required: ["title", "detail", "kind"], properties: { title: { type: "string" }, detail: { type: "string" }, kind, sources: src } } },
    blend: { type: "array", items: { type: "object", required: ["genre", "china", "west", "note"], properties: { genre: { type: "string" }, china: level, west: level, note: { type: "string" } } } },
    mix: { type: "array", items: { type: "object", required: ["title", "detail"], properties: { title: { type: "string" }, detail: { type: "string" } } } },
    channels: { type: "array", items: { type: "object", required: ["name", "what", "how"], properties: { name: { type: "string" }, what: { type: "string" }, how: { type: "string" } } } },
    events: {
      type: "array",
      items: { type: "object", required: ["name", "date", "kind", "note"], properties: { name: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, endDate: { type: "string" }, kind: { type: "string", enum: Object.keys(EVENT_KINDS) }, note: { type: "string" }, sources: src } },
    },
    pricing: { type: "object", required: ["advice", "kind"], properties: { advice: { type: "string" }, kind, sources: src } },
    localization: { type: "array", items: { type: "string" } },
    changed: { type: "array", items: { type: "string" } },
    sources: { type: "array", items: { type: "object", required: ["title", "url"], properties: { title: { type: "string" }, url: { type: "string" } } } },
  },
});

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const strs = (v: unknown, max = 10) => arr<unknown>(v).map(str).filter(Boolean).slice(0, max);
const kindOf = (v: unknown): Kind => (v === "data" ? "data" : "opinion");
const levelOf = (v: unknown): Level => (LEVELS.includes(v as Level) ? (v as Level) : "good");
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function normalize(raw: unknown): ChinaResult {
  const d = (raw ?? {}) as Record<string, unknown>;
  const sources = arr<{ title?: unknown; url?: unknown }>(d.sources)
    .filter((x) => typeof x?.url === "string" && /^https?:\/\//.test(x.url as string))
    .map((x) => ({ title: str(x.title) || (x.url as string), url: x.url as string }));
  const valid = (ids: unknown) => arr<unknown>(ids).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < sources.length);
  const rows = (v: unknown, max: number) => arr<Record<string, unknown>>(v).slice(0, max);
  const p = (d.pricing ?? {}) as Record<string, unknown>;
  const r: ChinaResult = {
    headline: str(d.headline),
    summary: str(d.summary),
    numbers: rows(d.numbers, 8).map((x) => ({ label: str(x.label), value: str(x.value).slice(0, 24), note: str(x.note), kind: kindOf(x.kind), sources: valid(x.sources) })).filter((x) => x.label && x.value),
    likes: rows(d.likes, 8).map((x) => ({ title: str(x.title), detail: str(x.detail), examples: strs(x.examples, 4), kind: kindOf(x.kind), sources: valid(x.sources) })).filter((x) => x.title),
    refunds: rows(d.refunds, 10).map((x) => ({ trigger: str(x.trigger), detail: str(x.detail), avoid: str(x.avoid), kind: kindOf(x.kind), sources: valid(x.sources) })).filter((x) => x.trigger),
    vibe: rows(d.vibe, 6).map((x) => ({ title: str(x.title), detail: str(x.detail), kind: kindOf(x.kind), sources: valid(x.sources) })).filter((x) => x.title),
    blend: rows(d.blend, 12).map((x) => ({ genre: str(x.genre), china: levelOf(x.china), west: levelOf(x.west), note: str(x.note) })).filter((x) => x.genre),
    mix: rows(d.mix, 6).map((x) => ({ title: str(x.title), detail: str(x.detail) })).filter((x) => x.title),
    channels: rows(d.channels, 10).map((x) => ({ name: str(x.name), what: str(x.what), how: str(x.how) })).filter((x) => x.name),
    events: rows(d.events, 16)
      .filter((e) => isDay(e.date) && str(e.name))
      .map((e) => ({ name: str(e.name), date: e.date as string, endDate: isDay(e.endDate) ? (e.endDate as string) : undefined, kind: (str(e.kind) in EVENT_KINDS ? str(e.kind) : "other") as EventKind, note: str(e.note), sources: valid(e.sources) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    pricing: { advice: str(p.advice), kind: kindOf(p.kind), sources: valid(p.sources) },
    localization: strs(d.localization, 12),
    tldr: strs(d.tldr, 6),
    categories: normalizeCategories(d.categories as Category[], valid).slice(0, 12),
    breakouts: normalizeBreakouts(d.breakouts as Breakout[]).slice(0, 10),
    recommendations: strs(d.recommendations, 8),
    niches: rows(d.niches, 6).map((x) => ({ name: str(x.name), why: str(x.why) })).filter((x) => x.name),
    avoid: strs(d.avoid, 6),
    caveats: strs(d.caveats, 4),
    changed: strs(d.changed, 8),
    sources,
  };
  return scrubReport(r as never) as unknown as ChinaResult;
}

/** Researches the Chinese market for a week; the caller has claimed the slot. Never throws; frees it. */
export async function runChina(week: string) {
  const started: ChinaResearch = { week, createdAt: new Date().toISOString(), state: "running" };
  try {
    await save(started);
    const report = await getLatestReport();
    const measured = [
      await getChinaMeasured(new Date().toISOString(), report.categories ?? []).then(chinaMeasuredContext).catch(() => ""),
      await getAiMeasured(new Date().toISOString()).then((x) => aiContext(x, true)).catch(() => ""),
    ]
      .filter(Boolean)
      .join("\n\n");
    const previous = (await latestChina())?.result;
    const { data } = await runClaudeResearch({ system: SYSTEM, prompt: await prompt(week, report, measured, previous), schema: schema(), model: MODEL, timeoutMs: TIMEOUT_MS, maxTurns: 120, job: "china" });
    const result = normalize(data);
    if (!result.headline) throw new Error("The China research came back incomplete");
    await save({ ...started, state: "done", finishedAt: new Date().toISOString(), result });
    notify("China market updated", result.headline.slice(0, 160), "/china");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[china] research failed:", message);
    await save({ ...started, state: "failed", finishedAt: new Date().toISOString(), error: message }).catch(() => {});
  } finally {
    busy = false;
  }
}

/** A compact brief of the latest China research and measured numbers, for the game-ideas and idea-check prompts. */
export async function chinaBrief(): Promise<string> {
  const [latest, report] = await Promise.all([latestChina(), getLatestReport()]);
  const m = await getChinaMeasured(new Date().toISOString(), report.categories ?? []).catch(() => null);
  const r = latest?.result;
  const tags = m?.byTag.length ? `Measured: highest share of Steam reviews written in Simplified Chinese by tag: ${m.byTag.slice(0, 8).map((t) => `${t.tag} ${pctText(t.share)}`).join(", ")}${m.topShare ? `; top sellers' median ${pctText(m.topShare.share)}` : ""}.` : "";
  if (!r && !tags) return "";
  return [
    "THE CHINESE STEAM AUDIENCE (from the app's China page)",
    r && `${r.headline}`,
    r?.likes.length && `They reward: ${r.likes.map((l) => l.title).join("; ")}.`,
    r?.refunds.length && `They refund or review badly over: ${r.refunds.map((x) => x.trigger).join("; ")}.`,
    r?.blend.length && `Genre fit (China/West): ${r.blend.map((b) => `${b.genre} ${b.china}/${b.west}`).join("; ")}.`,
    r?.categories?.length && `China board: ${r.categories.map((c) => `${c.name} ${c.verdict}`).join("; ")}.`,
    tags,
  ]
    .filter(Boolean)
    .join("\n");
}
