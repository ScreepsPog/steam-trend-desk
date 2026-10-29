import "server-only";
import { runClaudeResearch } from "./claude";
import { getMeasured, measuredContext } from "./measured";
import { getTrackRecord, trackRecordContext } from "./track-record";
import { aiContext, getAiMeasured } from "./ai";
import { scrubReport } from "./scrub";
import { getLiveCharts } from "./steam";
import { getSteamMarket } from "./steam-market";
import { getLatestReport, newReportId } from "./storage";
import type { Breakout, Category, LiveCharts, MarketApp, Report, SteamMarket } from "./types";

/** Claude Code model alias. "sonnet" keeps subscription usage moderate; "opus" goes deeper but uses more. */
const MODEL = process.env.RESEARCH_MODEL || "sonnet";

/** SteamDB pages the researcher is pointed at first. */
const STEAMDB_PAGES = [
  "https://steamdb.info/charts/",
  "https://steamdb.info/topsellers/",
  "https://steamdb.info/stats/mostfollowed/",
  "https://steamdb.info/upcoming/?wishlists",
  "https://steamdb.info/stats/releases/",
  "https://steamdb.info/stats/gameratings/",
  "https://steamdb.info/app/753/charts/",
  "https://steamdb.info/sales/",
];

const SYSTEM = `You are a games-industry market analyst who writes a daily Steam/PC trend report for INDIE developers. The reader is a solo or small-team indie developer (they work in Unreal Engine and also build small game utilities) deciding which kind of PC game to build next. Everything should answer: "which categories should a small team look at right now, and how do they win there?" Treat AAA and free-to-play games as market context, not as recommendations.

Source priority:
1. Steam's own numbers. The prompt includes Steam store data pulled from Valve's API at the start of the run (most-played chart, weekly top sellers, popular new indie releases, most-wishlisted upcoming indie games, with price, reviews, tags and release dates). Treat it as measured data and build on it. Cite https://steamdb.info/app/<appid>/ (or /charts/ for player counts) for a game's numbers; SteamDB shows the same Steam data. SteamDB itself often blocks automated fetches (HTTP 403): try each SteamDB page at most once, then use a web search restricted to steamdb.info for its snippet, and say in the finding when a figure is from a search snippet. A blocked page must never make the report thinner; spend the saved effort on the trackers below.
2. Steam's own pages (store.steampowered.com, Steam Charts, Steam Hardware Survey, Steamworks announcements).
3. Market trackers and analysts for revenue/unit estimates and genre analysis: GameDiscoverCo, How To Market A Game (Chris Zukowski), Alinea Analytics, VG Insights, Gamalytic.
4. Reputable press (PC Gamer, GamesRadar, Game World Observer, GamesIndustry.biz) only to fill gaps.

Rules:
- Prefer data from the last 30 days; label anything older with its date.
- Clearly separate hard data (measured or tracker-estimated) from analyst opinion.
- Never invent numbers, app ids or URLs. If you can't verify something, leave it out.
- Revenue and unit figures are third-party estimates — say so.
- Never mention blocked pages, HTTP errors (403 or any other) or failed fetches anywhere in the report, including the headline and caveats. If a source won't load, use another one and say nothing about it.`;

function chartContext(charts: LiveCharts) {
  if (!charts.ok || !charts.games.length) return "Live Steam chart data was unavailable for this run.";
  const rows = charts.games
    .map((g) => `${g.rank}. ${g.name}${g.appid ? ` (appid ${g.appid}, https://steamdb.info/app/${g.appid}/charts/)` : ""}: ${g.current?.toLocaleString("en-US") ?? "?"} playing now, ${g.peakToday?.toLocaleString("en-US") ?? "?"} peak today`)
    .join("\n");
  return `Steam's most-played chart right now (from Valve's charts API at ${charts.fetchedAt}, the same data SteamDB shows):\n${rows}`;
}

export function appLine(a: MarketApp) {
  const bits = [
    a.price,
    a.released ? `released ${a.released}` : a.comingSoon ? "upcoming" : undefined,
    a.earlyAccess ? "Early Access" : undefined,
    a.reviews
      ? `${a.reviews.toLocaleString("en-US")} reviews, ${a.positivePct}% positive (${a.reviewLabel})`
      : a.comingSoon ? undefined : "no reviews yet",
    a.tags.length ? `tags: ${a.tags.join(", ")}` : undefined,
    a.developers.length ? `dev: ${a.developers.join(", ")}` : undefined,
  ].filter(Boolean);
  return `- ${a.name} (appid ${a.appid}): ${bits.join("; ")}`;
}

function marketContext(m: SteamMarket) {
  const list = (title: string, apps: MarketApp[]) => (apps.length ? `${title}\n${apps.map(appLine).join("\n")}` : "");
  const parts = [
    list("Steam weekly top sellers (US, by revenue), in rank order:", m.topSellers),
    list(`Popular new indie-tagged releases from the last 90 days (Steam store "popular new releases", Indie tag):`, m.newIndie),
    list(`Most-wishlisted upcoming indie-tagged games (Steam store "popular wishlisted", Indie tag), in rank order:`, m.upcomingIndie),
  ].filter(Boolean);
  if (!parts.length) return "Steam store lists were unavailable for this run.";
  const missing = m.errors.length ? `\n(Not available this run: ${m.errors.join("; ")})` : "";
  return `Steam store data from Valve's API at ${m.fetchedAt}. Review counts and percentages are Steam's own. A review count is also a rough sales signal (a common rule of thumb is 30–60 sales per review; treat that as an estimate).\n\n${parts.join("\n\n")}${missing}`;
}

function previousContext(prev: Report) {
  return `The previous report (${prev.generatedAt}) said:\nHeadline: ${prev.headline}\nTL;DR:\n${prev.tldr.map((t) => `- ${t}`).join("\n")}\nTop genre hit rates: ${prev.genreRates.rows.slice(0, 5).map((r) => `${r.genre} ${r.rate}%`).join(", ")}${prevCategories(prev)}`;
}

function prevCategories(prev: Report) {
  const cats = prev.categories ?? [];
  if (!cats.length) return "";
  return `\nPrevious category board (name: verdict, trend; what was said would change it):\n${cats.map((c) => `- ${c.name}: ${c.verdict}${c.trend ? `, ${c.trend}` : ""}${c.confidence ? `, ${c.confidence} confidence` : ""}${c.flipIf ? `; would change if: ${c.flipIf}` : ""}`).join("\n")}\nWhen a category is still on the board, reuse its exact name so the app can track verdict changes; change the verdict only when the evidence changed. Check each "would change if" condition: if it happened, move the verdict and say so in whatChanged; if not, keep or update the condition.`;
}

function researchPrompt(charts: LiveCharts, market: SteamMarket, prev: Report, measured: string) {
  const today = new Date().toISOString().slice(0, 10);
  return `Today is ${today}. Research the current state of Steam/PC gaming and produce today's trend report.

${chartContext(charts)}

${marketContext(market)}

For anything the Steam data above doesn't cover, try these SteamDB pages (one fetch each; search site:steamdb.info if a fetch fails):
${STEAMDB_PAGES.join("\n")}

${previousContext(prev)}
${measured ? `\n${measured}\n` : ""}
Focus on indie developers. Cover, with numbers and source URLs:
1. Game categories for indies (the most important part). For 8–12 genres/subgenres/microgenres, find: success rate or demand signal (hit rates, revenue by tag, CCU), supply (how many releases), recent INDIE hits with price and estimated units, typical price band, realistic team size and build time, the hook that separates winners, risks, engine fit, whether momentum is rising, steady or cooling, how confident the verdict is, what concrete change would flip it, and 1–3 exact Steam tags that define it. Include at least two categories to avoid.
2. Recent indie and small-team breakouts (last ~60 days): price, units/revenue estimates, peak CCU from SteamDB, team size if known.
3. Most wishlisted / followed upcoming indie games on SteamDB and what they have in common.
4. Indie success playbook: wishlists and conversion, Next Fest/demos, pricing, reviews, launch timing, streamer virality, co-op, early access.
5. Indie economics: median earnings, hit rates, what share of revenue goes to indies.
6. Platform factors that matter to small teams: Steam Deck/Steam Machine, Chinese localization, AI disclosure, engine share among indie releases (SteamDB tech stats).
7. Market context in brief: what people are playing now (SteamDB charts) and which risers are indie.
8. What changed for indies versus the previous report.

Mine the Steam store data above for the category board and breakouts: which tags recur among new indie hits and wishlisted games, and their prices and review counts. Use WebSearch and WebFetch to gather the rest (aim for roughly 10–20 searches and fetches, not more). Every report should be as complete and detailed as usual, with every field and section filled. Then return the finished report as structured output: number sources from 0 in the order you list them (steamdb.info sources first) and reference them by index. Only include facts, app ids and URLs you actually saw.`;
}

/** One category on the board (shared with the China board in lib/china.ts). */
export const CATEGORY_ITEM = {
  type: "object",
  required: ["name", "verdict", "pitch"],
  properties: {
    name: { type: "string" },
    verdict: { type: "string", enum: ["build", "consider", "careful", "avoid"], description: "build = strong bet for small teams now; consider = good with the right scope; careful = demand but crowded or risky; avoid = poor odds." },
    pitch: { type: "string", description: "One line: why it is or isn't a good indie bet right now." },
    odds: { type: "string", description: "Best success-rate or demand number, with what it measures." },
    price: { type: "string", description: "Price band that works, e.g. $10–20." },
    scope: { type: "string", description: "Realistic team size and build time." },
    examples: {
      type: "array",
      items: {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string" }, appid: { type: "integer", description: "Only if seen on a Steam/SteamDB URL." }, note: { type: "string" } },
      },
    },
    winningHook: { type: "string" },
    risks: { type: "string" },
    engineFit: { type: "string" },
    trend: { type: "string", enum: ["rising", "steady", "cooling"] },
    confidence: { type: "string", enum: ["high", "medium", "low"], description: "How well the evidence supports the verdict: high = several independent numbers agree; low = thin or conflicting evidence." },
    flipIf: {
      type: "string",
      description: "One line: the concrete, checkable change that would move this verdict up or down (e.g. 'Drops to Careful if three or more funded co-op survival games launch before March').",
    },
    steamTags: {
      type: "array",
      items: { type: "string" },
      description: "1–3 exact Steam store tag names that best define this category, spelled as in the Steam data above (e.g. \"Roguelike Deckbuilder\", \"Online Co-Op\"). The app measures these tags itself.",
    },
    sources: { type: "array", items: { type: "integer" } },
  },
};

/** One breakout game (shared with lib/china.ts). */
export const BREAKOUT_ITEM = {
  type: "object",
  required: ["name", "note", "tier"],
  properties: {
    name: { type: "string" },
    appid: { type: "integer" },
    price: { type: "string" },
    note: { type: "string" },
    tier: { type: "string", enum: ["indie", "aa", "aaa", "f2p"] },
  },
};

/** JSON Schema for the report Claude Code returns as structured output. */
const REPORT_SCHEMA = {
  type: "object",
  required: ["headline", "tldr", "whatChanged", "categories", "metrics", "genreRates", "breakouts", "sections", "niches", "avoid", "recommendations", "caveats", "sources"],
  properties: {
    headline: { type: "string", description: "One paragraph for an indie developer: which kinds of games a small team should look at on Steam right now and why." },
    tldr: { type: "array", items: { type: "string" }, description: "3–5 bullets with the most important numbers for indies." },
    whatChanged: { type: "array", items: { type: "string" }, description: "What changed for indie developers since the previous report. Empty if nothing material." },
    categories: {
      type: "array",
      description: "8–12 game categories scored for a small indie team, best bet first. Include at least two with verdict 'avoid' or 'careful'.",
      items: CATEGORY_ITEM,
    },
    metrics: {
      type: "array",
      description: "6–10 key market metrics.",
      items: {
        type: "object",
        required: ["area", "value", "implication"],
        properties: {
          area: { type: "string" },
          value: { type: "string", description: "The number(s), concise." },
          implication: { type: "string", description: "What it means for a developer, one line." },
          sources: { type: "array", items: { type: "integer" }, description: "0-based indexes into sources." },
        },
      },
    },
    genreRates: {
      type: "object",
      required: ["basis", "average", "rows"],
      properties: {
        basis: { type: "string", description: "What the rate measures and who measured it." },
        average: { type: "number", description: "Steam-wide average rate, percent." },
        rows: {
          type: "array",
          items: {
            type: "object",
            required: ["genre", "rate"],
            properties: { genre: { type: "string" }, rate: { type: "number" }, note: { type: "string" } },
          },
        },
      },
    },
    breakouts: {
      type: "array",
      description: "6–12 notable games, mostly indie/small-team breakouts (at most 2 AAA as cautionary context). Include appid ONLY if you saw it on a Steam or SteamDB URL.",
      items: BREAKOUT_ITEM,
    },
    sections: {
      type: "array",
      description: "4–7 themed sections for indies, in this order: indie playbook (what predicts success), indie economics, platform factors for small teams, genre momentum, market context (what people are playing), outlook.",
      items: {
        type: "object",
        required: ["id", "title", "summary", "findings"],
        properties: {
          id: { type: "string", description: "short-kebab-case" },
          title: { type: "string" },
          summary: { type: "string" },
          findings: {
            type: "array",
            items: {
              type: "object",
              required: ["text", "kind"],
              properties: {
                text: { type: "string" },
                kind: { type: "string", enum: ["data", "opinion"] },
                sources: { type: "array", items: { type: "integer" } },
              },
            },
          },
        },
      },
    },
    niches: {
      type: "array",
      items: { type: "object", required: ["name", "why"], properties: { name: { type: "string" }, why: { type: "string" } } },
    },
    avoid: { type: "array", items: { type: "string" } },
    recommendations: { type: "array", items: { type: "string" }, description: "Concrete next steps for a small indie team." },
    caveats: { type: "array", items: { type: "string" } },
    sources: {
      type: "array",
      description: "Every URL cited. SteamDB pages first.",
      items: { type: "object", required: ["title", "url"], properties: { title: { type: "string" }, url: { type: "string" } } },
    },
  },
};

/** Verdicts, app ids, confidence, flipIf, tags and source indexes checked (shared with lib/china.ts). */
export function normalizeCategories(cats: Category[] | undefined, valid: (ids?: number[]) => number[]): Category[] {
  return (Array.isArray(cats) ? cats : [])
    .filter((c) => c && typeof c.name === "string" && c.name.trim())
    .map((c) => ({
      ...c,
      verdict: (["build", "consider", "careful", "avoid"] as const).includes(c.verdict) ? c.verdict : "consider",
      examples: (c.examples ?? []).map((e) => ({ ...e, appid: Number.isInteger(e.appid) && e.appid! > 0 ? e.appid : undefined })),
      trend: (["rising", "steady", "cooling"] as const).includes(c.trend!) ? c.trend : undefined,
      confidence: (["high", "medium", "low"] as const).includes(c.confidence!) ? c.confidence : undefined,
      flipIf: typeof c.flipIf === "string" && c.flipIf.trim() ? c.flipIf.trim().slice(0, 300) : undefined,
      steamTags: [...new Set((c.steamTags ?? []).filter((t) => typeof t === "string").map((t) => t.trim()).filter((t) => t && t.length <= 40))].slice(0, 3),
      sources: valid(c.sources),
    }));
}

export function normalizeBreakouts(list: Breakout[] | undefined): Breakout[] {
  return (Array.isArray(list) ? list : [])
    .filter((b) => b && typeof b.name === "string" && b.name.trim())
    .map((b) => ({ ...b, tier: (["indie", "aa", "aaa", "f2p"] as const).includes(b.tier) ? b.tier : "indie", appid: Number.isInteger(b.appid) && b.appid! > 0 ? b.appid : undefined }));
}

type Draft = Omit<Report, "id" | "generatedAt" | "origin" | "model" | "chartSnapshot">;

function normalize(d: Draft): Draft {
  const sources = (d.sources ?? []).filter((s) => s?.url?.startsWith("http"));
  const valid = (ids?: number[]) => (ids ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < sources.length);
  return {
    headline: d.headline ?? "",
    tldr: d.tldr ?? [],
    whatChanged: d.whatChanged ?? [],
    categories: normalizeCategories(d.categories, valid),
    metrics: (d.metrics ?? []).map((m) => ({ ...m, sources: valid(m.sources) })),
    genreRates: {
      basis: d.genreRates?.basis ?? "",
      average: Number(d.genreRates?.average) || 0,
      rows: (d.genreRates?.rows ?? []).filter((r) => Number.isFinite(Number(r.rate))).map((r) => ({ ...r, rate: Number(r.rate) })),
    },
    breakouts: normalizeBreakouts(d.breakouts),
    sections: (d.sections ?? []).map((s, i) => ({
      ...s,
      id: s.id || `section-${i}`,
      findings: (s.findings ?? []).map((f) => ({ ...f, kind: f.kind === "opinion" ? "opinion" : "data", sources: valid(f.sources) })),
    })),
    niches: d.niches ?? [],
    avoid: d.avoid ?? [],
    recommendations: d.recommendations ?? [],
    caveats: d.caveats ?? [],
    sources,
  };
}

export async function runResearch(origin: "manual" | "scheduled"): Promise<Report> {
  const [charts, market, prev] = await Promise.all([getLiveCharts(25), getSteamMarket(), getLatestReport()]);
  // The app's own tag measurements and track record (saved snapshots only; never fails the run).
  const nowIso = new Date().toISOString();
  const [measuredText, recordText, aiText] = await Promise.all([
    getMeasured(prev.categories ?? [], nowIso).then(measuredContext).catch(() => ""),
    getTrackRecord(nowIso).then(trackRecordContext).catch(() => ""),
    getAiMeasured(nowIso).then((m) => aiContext(m)).catch(() => ""),
  ]);
  const measured = [measuredText, recordText, aiText].filter(Boolean).join("\n\n");
  const { data } = await runClaudeResearch({
    system: SYSTEM,
    prompt: researchPrompt(charts, market, prev, measured),
    schema: REPORT_SCHEMA,
    model: MODEL,
    job: "report",
  });
  const draft = scrubReport(normalize(data as Draft));
  if (!draft.headline || draft.sections.length === 0) throw new Error("Report came back incomplete");

  const now = new Date();
  return {
    id: newReportId(origin, now),
    generatedAt: now.toISOString(),
    origin,
    model: `Claude Code (${MODEL}) on your Claude subscription`,
    ...draft,
    chartSnapshot: charts.ok ? charts : prev.chartSnapshot,
    marketSnapshot: market,
  };
}
