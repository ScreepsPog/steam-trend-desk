import "server-only";
import { MIN_APPS } from "./measured-shared";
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

export { MIN_APPS };
export const WINDOW_DAYS = 90;
/** Days since release are floored at this, so a launch-week spike doesn't dominate. */
export const MIN_AGE_DAYS = 7;
/** Tags that every app in the pool carries, or that say nothing about the kind of game. */
export const SKIP_TAGS = new Set(["indie", "singleplayer", "early access", "free to play"]);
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

export const median = (xs: number[]) => {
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
export const key = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9&]+/g, " ").trim();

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

interface Paced {
  app: MarketApp;
  pace: number;
}

/** Everything measured from the snapshots in the window; shared by the board strips and idea checks. */
interface Pool {
  snapshots: number;
  days: string[];
  paced: Paced[];
  poolPace: number;
  sellers: MarketApp[];
  /** Upcoming wishlisted indie games still unreleased at their latest sighting in the last 14 days, by best rank seen. */
  upcoming: MarketApp[];
  /** Tag vocabulary by normalized key: tags seen in the snapshots win over the built-in list. */
  vocab: Map<string, string>;
}

async function loadPool(asOf: number): Promise<Pool> {
  const from = asOf - WINDOW_DAYS * DAY;
  const ids = (await listAllReports()).filter((s) => {
    const t = new Date(s.generatedAt).getTime();
    return t <= asOf && t >= from;
  });
  const reports = (await Promise.all(ids.map((s) => getReport(s.id)))).filter((r): r is Report => Boolean(r?.marketSnapshot));
  const snaps = reports.map((r) => ({ at: new Date(r.marketSnapshot!.fetchedAt || r.generatedAt).getTime(), snap: r.marketSnapshot! }));

  // Latest sighting of every new indie release and upcoming game, and the set of weekly top sellers.
  const latest = new Map<number, Sighting>();
  const sellers = new Map<number, MarketApp>();
  const upcoming = new Map<number, Sighting & { rank: number }>();
  for (const { at, snap } of snaps) {
    for (const app of snap.newIndie ?? []) {
      const prev = latest.get(app.appid);
      if (!prev || at > prev.at) latest.set(app.appid, { at, app });
    }
    for (const app of snap.topSellers ?? []) sellers.set(app.appid, app);
    if (at >= asOf - 14 * DAY) {
      (snap.upcomingIndie ?? []).forEach((app, rank) => {
        const prev = upcoming.get(app.appid);
        if (!prev || at > prev.at) upcoming.set(app.appid, { at, app, rank: Math.min(rank, prev?.rank ?? rank) });
      });
    }
  }

  const paced = [...latest.values()]
    .filter(({ app }) => app.released && app.reviews != null)
    .map(({ at, app }) => {
      const age = Math.max(MIN_AGE_DAYS, (at - new Date(app.released!).getTime()) / DAY);
      return { app, pace: (app.reviews ?? 0) / age };
    });

  const vocab = buildVocab([...paced.map((p) => p.app), ...sellers.values()]);

  return {
    snapshots: snaps.length,
    days: snaps.map((s) => new Date(s.at).toISOString().slice(0, 10)).sort(),
    paced,
    poolPace: median(paced.map((p) => p.pace)),
    sellers: [...sellers.values()],
    upcoming: [...upcoming.values()].filter((u) => u.app.comingSoon && !latest.has(u.app.appid)).sort((a, b) => a.rank - b.rank).map((u) => u.app),
    vocab,
  };
}

/** Tag vocabulary by normalized key: tags seen on these apps win over the built-in list. */
export function buildVocab(apps: Iterable<MarketApp>): Map<string, string> {
  const vocab = new Map<string, string>(COMMON_TAGS.map((t) => [key(t), t]));
  for (const app of apps) for (const t of app.tags) if (!SKIP_TAGS.has(t.toLowerCase())) vocab.set(key(t), t);
  return vocab;
}

/** A category's Steam tags: the researcher's steamTags, else matched from its name. */
export function tagsForCategory(c: Pick<Category, "name" | "steamTags">, vocab: Map<string, string>) {
  const named = namedTags(c.steamTags, vocab);
  return named.length ? { tags: named, tagSource: "report" as const } : { tags: matchTags(c.name, vocab), tagSource: "name" as const };
}

/** Steam tags named in free text (a category name, a genre field, a pitch), most specific first. */
export function matchTags(text: string, vocab: Map<string, string>, max = 3): string[] {
  const plain = ` ${key(text)} `;
  const aliased = ALIASES.reduce((n, [re, to]) => n.replace(re, to), plain);
  const found = [...vocab.entries()].filter(([k]) => k && (plain.includes(` ${k} `) || aliased.includes(` ${k} `))).map(([, t]) => t);
  // Prefer the most specific tags: drop one that is a word inside another found tag ("Horror" inside "Psychological Horror").
  const specific = found.filter((t) => !found.some((o) => o !== t && ` ${key(o)} `.includes(` ${key(t)} `)));
  return specific.sort((a, b) => key(b).length - key(a).length).slice(0, max);
}

/** Tags given by the researcher, spelled as in the snapshots when they appear there. */
export const namedTags = (tags: string[] | undefined, vocab: Map<string, string>) => [
  ...new Set((tags ?? []).filter((t) => !SKIP_TAGS.has(t.toLowerCase())).map((t) => vocab.get(key(t)) ?? t)),
];

export const hasAny = (tags: string[]) => {
  const wanted = new Set(tags.map(key));
  return (app: MarketApp) => app.tags.some((t) => wanted.has(key(t)));
};

/** Review pace of the releases carrying any of `tags`, against the pool. */
function measureTags(pool: Pool, tags: string[], tagSource: TagMeasure["tagSource"]): TagMeasure {
  const has = hasAny(tags);
  const group = pool.paced.filter((p) => has(p.app));
  const medianPace = median(group.map((g) => g.pace));
  const positives = group.map((g) => g.app.positivePct).filter((x): x is number => typeof x === "number");
  const prices = group.map((g) => priceOf(g.app.price)).filter((x): x is number => x !== undefined && x > 0);
  return {
    tags,
    tagSource,
    n: group.length,
    medianPace,
    ratio: pool.poolPace > 0 && group.length ? medianPace / pool.poolPace : 0,
    medianPositive: positives.length ? Math.round(median(positives)) : undefined,
    medianPrice: prices.length ? median(prices) : undefined,
    topSellers: pool.sellers.filter(has).length,
    fastest: [...group]
      .sort((a, b) => b.pace - a.pace)
      .slice(0, 3)
      .map((g) => ({ appid: g.app.appid, name: g.app.name, pace: g.pace, reviews: g.app.reviews ?? 0 })),
  };
}

/** The verdict call for a measure: needs MIN_APPS releases, or none at all in a decent pool (absent from Steam's popular new list). */
export function signalFor(m: Pick<TagMeasure, "n" | "ratio">, verdict: Verdict, poolApps: number): TagMeasure["signal"] {
  if (m.n >= MIN_APPS) return signalOf(verdict, m.ratio);
  if (m.n === 0 && poolApps >= 4 * MIN_APPS) return signalOf(verdict, 0);
  return undefined;
}

/** Measures each category on the board against the snapshots up to `asOf` (the report being viewed). */
export async function getMeasured(categories: Category[], asOfIso: string): Promise<Measured> {
  const pool = await loadPool(new Date(asOfIso).getTime());
  const byCategory: Record<string, TagMeasure | null> = {};
  for (const c of categories) {
    const { tags, tagSource } = tagsForCategory(c, pool.vocab);
    // No strips until there is a pool to compare with (e.g. a fresh install with only the seed report).
    if (!tags.length || pool.paced.length < MIN_APPS) {
      byCategory[c.name] = null;
      continue;
    }
    const m = measureTags(pool, tags, tagSource);
    byCategory[c.name] = { ...m, signal: signalFor(m, c.verdict, pool.paced.length) };
  }
  return {
    snapshots: pool.snapshots,
    apps: pool.paced.length,
    windowDays: WINDOW_DAYS,
    firstDay: pool.days[0],
    lastDay: pool.days[pool.days.length - 1],
    poolPace: pool.poolPace,
    byCategory,
  };
}

export interface Comparable {
  appid: number;
  name: string;
  price?: string;
  released?: string;
  reviews: number;
  positivePct?: number;
  pace: number;
  /** The idea's tags this game carries. */
  shared: string[];
}

export interface Comparables {
  tags: string[];
  /** check = tags the idea check named; text = matched from the genre field or pitch. */
  tagSource: "check" | "text";
  measure: TagMeasure;
  poolPace: number;
  apps: number;
  snapshots: number;
  windowDays: number;
  /** Closest measured new indie releases: most shared tags first, then fastest. */
  closest: Comparable[];
  /** Wishlisted upcoming indie games sharing a tag: the competition that hasn't launched yet. */
  upcoming: { appid: number; name: string; shared: string[] }[];
}

/**
 * Real games near an idea, from saved snapshots up to `asOfIso`. Tags come from the check's
 * steamTags, else the genre field, else the pitch. Null when there is no pool or no tag.
 */
export async function getComparables(idea: { steamTags?: string[]; genre?: string; pitch: string }, asOfIso: string): Promise<Comparables | null> {
  const pool = await loadPool(new Date(asOfIso).getTime());
  if (pool.paced.length < MIN_APPS) return null;
  const named = namedTags(idea.steamTags, pool.vocab).slice(0, 4);
  const fromGenre = idea.genre ? matchTags(idea.genre, pool.vocab, 4) : [];
  const tags = named.length ? named : fromGenre.length ? fromGenre : matchTags(idea.pitch, pool.vocab, 3);
  if (!tags.length) return null;

  const wanted = new Map(tags.map((t) => [key(t), t]));
  const sharedOf = (app: MarketApp) => [...new Set(app.tags.map((t) => wanted.get(key(t))).filter((t): t is string => Boolean(t)))];
  const closest = pool.paced
    .map((p) => ({ p, shared: sharedOf(p.app) }))
    .filter((x) => x.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length || b.p.pace - a.p.pace)
    .slice(0, 6)
    .map(({ p, shared }) => ({
      appid: p.app.appid,
      name: p.app.name,
      price: p.app.price,
      released: p.app.released,
      reviews: p.app.reviews ?? 0,
      positivePct: p.app.positivePct,
      pace: p.pace,
      shared,
    }));
  const upcoming = pool.upcoming
    .map((app) => ({ appid: app.appid, name: app.name, shared: sharedOf(app) }))
    .filter((u) => u.shared.length > 0)
    .slice(0, 6);

  return {
    tags,
    tagSource: named.length ? "check" : "text",
    measure: measureTags(pool, tags, "report"),
    poolPace: pool.poolPace,
    apps: pool.paced.length,
    snapshots: pool.snapshots,
    windowDays: WINDOW_DAYS,
    closest,
    upcoming,
  };
}

/** The same, as text for the idea-check prompt. */
export function comparablesContext(c: Comparables | null): string {
  if (!c || !c.closest.length) return "";
  const fmt = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));
  const m = c.measure;
  return `The app's own measurements (Valve data from ${c.snapshots} saved snapshots, last ${c.windowDays} days). Tags matched for this idea: ${c.tags.join(", ")}. ${m.n} of ${c.apps} popular new indie releases carry one; their median review pace is ${fmt(m.medianPace)}/day (${m.ratio.toFixed(1)}× the pool median of ${fmt(c.poolPace)}/day). Closest by shared tags:\n${c.closest
    .map((x) => `- ${x.name} (appid ${x.appid}${x.price ? `, ${x.price}` : ""}${x.released ? `, released ${x.released}` : ""}): ${x.reviews} reviews, ${fmt(x.pace)}/day${x.positivePct != null ? `, ${x.positivePct}% positive` : ""}; shares ${x.shared.join(", ")}`)
    .join("\n")}${c.upcoming.length ? `\nUpcoming wishlisted indie games sharing these tags: ${c.upcoming.map((u) => u.name).join(", ")}.` : ""}`;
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
