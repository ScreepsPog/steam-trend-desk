import "server-only";
import { getReport, listAllReports } from "./storage";
import type { Category, MarketApp, Report, Verdict } from "./types";

/**
 * Measured signals from the Steam store snapshots saved with each report (marketSnapshot).
 * Every new indie release the app has seen is followed across snapshots, and its review pace
 * (reviews per day since release) is grouped by Steam tag. Valve's numbers only: no Claude call,
 * no web fetch. This is the "data" check beside the researcher's verdicts.
 *
 * Caveat shown on the page: the pool is Steam's "popular new releases" list, so it is already
 * skewed toward games that are doing well; it compares tags within that pool.
 */

export const WINDOW_DAYS = 90;
/** Fewer apps than this and a tag's numbers are shown as a thin sample, with no agreement call. */
export const MIN_APPS = 5;
/** Days since release are floored at this, so a launch-week spike doesn't dominate. */
const MIN_AGE_DAYS = 7;
/** Tags that every app in the pool carries, or that say nothing about the kind of game. */
const SKIP_TAGS = new Set(["indie", "singleplayer", "early access", "free to play"]);
const DAY = 86_400_000;

export interface PaceApp {
  appid: number;
  name: string;
  /** Reviews per day since release, at the latest sighting. */
  pace: number;
  reviews: number;
}

export interface TagMeasure {
  /** Steam tags that were measured (as spelled in the snapshots). */
  tags: string[];
  /** Where the tags came from: the researcher's steamTags, or matched from the category name. */
  tagSource: "report" | "name";
  /** Distinct new indie releases carrying any of the tags. */
  n: number;
  medianPace: number;
  /** medianPace / the pool's median pace. */
  ratio: number;
  medianPositive?: number;
  medianPrice?: number;
  /** Distinct weekly top sellers with any of the tags (whole store, not only indie). */
  topSellers: number;
  /** The fastest few, for examples. */
  fastest: PaceApp[];
  /** Compared with the verdict, when the sample is big enough. */
  signal?: "hotter" | "cooler" | "in-line";
}

export interface Measured {
  /** Snapshots used (one per report in the window). */
  snapshots: number;
  /** Distinct new indie releases followed. */
  apps: number;
  windowDays: number;
  firstDay?: string;
  lastDay?: string;
  /** Median reviews per day across the whole pool. */
  poolPace: number;
  /** Keyed by category name. */
  byCategory: Record<string, TagMeasure | null>;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const priceOf = (p?: string) => {
  if (!p) return undefined;
  if (/free/i.test(p)) return 0;
  const n = Number(p.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const key = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9&]+/g, " ").trim();

/** Well-known Steam tags, so a category can match a tag even when no release in the pool carries it (zero is a signal too). */
const COMMON_TAGS = [
  "Roguelike", "Roguelite", "Action Roguelike", "Roguelike Deckbuilder", "Deckbuilding", "Card Battler", "Co-op", "Online Co-Op",
  "Survival", "Crafting", "Open World Survival Craft", "Base Building", "Automation", "Farming Sim", "Life Sim", "Cozy",
  "Management", "Simulation", "City Builder", "Colony Sim", "Tower Defense", "Horror", "Psychological Horror", "Puzzle",
  "2D Platformer", "Platformer", "Point & Click", "Idler", "Clicker", "Metroidvania", "Souls-like", "Visual Novel",
  "Bullet Hell", "Party Game", "Racing", "Cooking", "Fishing", "Adventure", "Strategy", "RPG", "Shooter", "FPS",
];

/** Category-name spellings that differ from the Steam tag. Kept small and obvious; the original name is matched too. */
const ALIASES: [RegExp, string][] = [
  [/\bdeckbuilders?\b/g, "deckbuilding"],
  [/\bpoint and click\b/g, "point & click"],
];

interface Sighting {
  at: number;
  app: MarketApp;
}

async function loadSnapshots(asOf: number) {
  const from = asOf - WINDOW_DAYS * DAY;
  const ids = (await listAllReports()).filter((s) => {
    const t = new Date(s.generatedAt).getTime();
    return t <= asOf && t >= from;
  });
  const reports = (await Promise.all(ids.map((s) => getReport(s.id)))).filter((r): r is Report => Boolean(r?.marketSnapshot));
  return reports.map((r) => ({ at: new Date(r.marketSnapshot!.fetchedAt || r.generatedAt).getTime(), snap: r.marketSnapshot! }));
}

/** Measures each category on the board against the snapshots up to `asOf` (the report being viewed). */
export async function getMeasured(categories: Category[], asOfIso: string): Promise<Measured> {
  const snaps = await loadSnapshots(new Date(asOfIso).getTime());

  // Latest sighting of every new indie release, and the set of weekly top sellers.
  const latest = new Map<number, Sighting>();
  const sellers = new Map<number, MarketApp>();
  for (const { at, snap } of snaps) {
    for (const app of snap.newIndie ?? []) {
      const prev = latest.get(app.appid);
      if (!prev || at > prev.at) latest.set(app.appid, { at, app });
    }
    for (const app of snap.topSellers ?? []) sellers.set(app.appid, app);
  }

  const paced = [...latest.values()]
    .filter(({ app }) => app.released && app.reviews != null)
    .map(({ at, app }) => {
      const age = Math.max(MIN_AGE_DAYS, (at - new Date(app.released!).getTime()) / DAY);
      return { app, pace: (app.reviews ?? 0) / age };
    });
  const poolPace = median(paced.map((p) => p.pace));

  // Tag vocabulary by normalized key: tags seen in the snapshots win over the built-in list.
  const vocab = new Map<string, string>(COMMON_TAGS.map((t) => [key(t), t]));
  for (const { app } of paced) for (const t of app.tags) if (!SKIP_TAGS.has(t.toLowerCase())) vocab.set(key(t), t);
  for (const app of sellers.values()) for (const t of app.tags) if (!SKIP_TAGS.has(t.toLowerCase())) vocab.set(key(t), t);

  const tagsFor = (c: Category): { tags: string[]; tagSource: "report" | "name" } => {
    // The researcher's tags are used even when unseen in the pool (spelled as in the snapshots when they are).
    const named = (c.steamTags ?? []).filter((t) => !SKIP_TAGS.has(t.toLowerCase())).map((t) => vocab.get(key(t)) ?? t);
    if (named.length) return { tags: [...new Set(named)], tagSource: "report" };
    const plain = ` ${key(c.name)} `;
    const aliased = ALIASES.reduce((n, [re, to]) => n.replace(re, to), plain);
    const found = [...vocab.entries()].filter(([k]) => k && (plain.includes(` ${k} `) || aliased.includes(` ${k} `))).map(([, t]) => t);
    // Prefer the most specific tags: drop one that is a word inside another found tag ("Horror" inside "Psychological Horror").
    const specific = found.filter((t) => !found.some((o) => o !== t && ` ${key(o)} `.includes(` ${key(t)} `)));
    return { tags: specific.slice(0, 3), tagSource: "name" };
  };

  const byCategory: Record<string, TagMeasure | null> = {};
  for (const c of categories) {
    const { tags, tagSource } = tagsFor(c);
    // No strips until there is a pool to compare with (e.g. a fresh install with only the seed report).
    if (!tags.length || paced.length < MIN_APPS) {
      byCategory[c.name] = null;
      continue;
    }
    const wanted = new Set(tags.map(key));
    const has = (app: MarketApp) => app.tags.some((t) => wanted.has(key(t)));
    const group = paced.filter((p) => has(p.app));
    const medianPace = median(group.map((g) => g.pace));
    const positives = group.map((g) => g.app.positivePct).filter((x): x is number => typeof x === "number");
    const prices = group.map((g) => priceOf(g.app.price)).filter((x): x is number => x !== undefined && x > 0);
    const ratio = poolPace > 0 && group.length ? medianPace / poolPace : 0;
    byCategory[c.name] = {
      tags,
      tagSource,
      n: group.length,
      medianPace,
      ratio,
      medianPositive: positives.length ? Math.round(median(positives)) : undefined,
      medianPrice: prices.length ? median(prices) : undefined,
      topSellers: [...sellers.values()].filter(has).length,
      fastest: [...group]
        .sort((a, b) => b.pace - a.pace)
        .slice(0, 3)
        .map((g) => ({ appid: g.app.appid, name: g.app.name, pace: g.pace, reviews: g.app.reviews ?? 0 })),
      // None at all in a decent pool is a reading too: absent from Steam's popular new indie list.
      signal: group.length >= MIN_APPS ? signalOf(c.verdict, ratio) : group.length === 0 && paced.length >= 4 * MIN_APPS ? signalOf(c.verdict, 0) : undefined,
    };
  }

  const days = snaps.map((s) => new Date(s.at).toISOString().slice(0, 10)).sort();
  return {
    snapshots: snaps.length,
    apps: paced.length,
    windowDays: WINDOW_DAYS,
    firstDay: days[0],
    lastDay: days[days.length - 1],
    poolPace,
    byCategory,
  };
}

/** "hotter" = the data looks better than the verdict says; "cooler" = worse. */
function signalOf(v: Verdict, ratio: number): TagMeasure["signal"] {
  const positive = v === "build" || v === "consider";
  if (positive && ratio < 0.8) return "cooler";
  if (!positive && ratio > 1.25) return "hotter";
  return "in-line";
}

/** A short text version for the research prompt, so the researcher sees the app's own measurements. */
export function measuredContext(m: Measured): string {
  const rows = Object.entries(m.byCategory).filter((e): e is [string, TagMeasure] => Boolean(e[1]) && e[1]!.n > 0);
  if (!rows.length || m.apps < MIN_APPS) return "";
  const fmt = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));
  return `The app's own measurements from ${m.snapshots} saved Steam snapshots (last ${m.windowDays} days, ${m.apps} popular new indie releases; review pace = reviews per day since release, pool median ${fmt(m.poolPace)}/day). Treat these as data; weigh them against your sources and say so when they disagree:\n${rows
    .map(([name, t]) => `- ${name} [${t.tags.join(", ")}]: ${t.n} releases, median ${fmt(t.medianPace)}/day (${t.ratio.toFixed(1)}× pool)${t.medianPositive != null ? `, ${t.medianPositive}% positive` : ""}${t.n < MIN_APPS ? " (thin sample)" : ""}`)
    .join("\n")}`;
}
