import type { AiLevel, AiUse } from "./ai-shared";

/** "data" = measured or estimated by a tracker; "opinion" = analyst forecast or interpretation. */
export type EvidenceKind = "data" | "opinion";

export interface Source {
  title: string;
  url: string;
}

export interface Finding {
  text: string;
  kind: EvidenceKind;
  /** Indexes into Report.sources (0-based). */
  sources?: number[];
}

export interface Section {
  id: string;
  title: string;
  /** One-paragraph takeaway shown above the findings. */
  summary: string;
  findings: Finding[];
}

export interface KeyMetric {
  area: string;
  value: string;
  implication: string;
  sources?: number[];
}

export interface GenreRate {
  genre: string;
  /** Percent of the genre's releases that hit the success bar (e.g. 1,000 reviews). */
  rate: number;
  note?: string;
}

export interface Breakout {
  name: string;
  /** Steam app id, used to link to steamdb.info/app/<id>/ and the store. */
  appid?: number;
  price?: string;
  note: string;
  tier: "indie" | "aa" | "aaa" | "f2p";
}

/** How strongly a category is recommended for a small indie team right now. */
export type Verdict = "build" | "consider" | "careful" | "avoid";

/** A game category scored for indie developers — the core of the report. */
export interface Category {
  name: string;
  verdict: Verdict;
  /** One line: why it is (or isn't) a good bet for an indie right now. */
  pitch: string;
  /** Best-known success rate or demand signal, e.g. "20.8% hit 1,000 reviews (avg 2.99%)". */
  odds?: string;
  /** Typical price band that works, e.g. "$10–20". */
  price?: string;
  /** Realistic team size and build time, e.g. "2–5 people, 12–18 months". */
  scope?: string;
  /** Recent indie hits that prove the category. */
  examples?: { name: string; appid?: number; note?: string }[];
  /** The hook or twist that separates hits from the pack. */
  winningHook?: string;
  risks?: string;
  /** Which engines suit it, e.g. "Unreal for 3D co-op; Godot/Unity for 2D". */
  engineFit?: string;
  /** Momentum versus the previous report or the past few months. */
  trend?: "rising" | "steady" | "cooling";
  /** How sure the analyst is of the verdict. */
  confidence?: "high" | "medium" | "low";
  /** One line: the concrete, checkable change that would move the verdict (up or down). */
  flipIf?: string;
  /** 1–3 exact Steam store tag names that define the category; the app measures them in saved Steam snapshots (lib/measured.ts). */
  steamTags?: string[];
  sources?: number[];
}

export interface Niche {
  name: string;
  why: string;
}

export interface Report {
  id: string;
  generatedAt: string; // ISO
  /** When the run that made it started (ISO). The 24-hour schedule counts from here (lib/schedule.ts). */
  startedAt?: string;
  origin: "seed" | "manual" | "scheduled";
  model?: string;
  headline: string;
  tldr: string[];
  whatChanged?: string[];
  /** Indie-focused category board, ordered best bet first. */
  categories?: Category[];
  metrics: KeyMetric[];
  genreRates: { basis: string; average: number; rows: GenreRate[] };
  breakouts: Breakout[];
  sections: Section[];
  niches: Niche[];
  avoid: string[];
  recommendations: string[];
  caveats: string[];
  sources: Source[];
  /** Steam's most-played chart as captured when this report was generated. */
  chartSnapshot?: LiveCharts;
  /** Steam store lists handed to the researcher for this report (Valve's public APIs). */
  marketSnapshot?: SteamMarket;
}

/** One game from Steam's store APIs, with the numbers the researcher gets. */
export interface MarketApp {
  appid: number;
  name: string;
  price?: string;
  /** YYYY-MM-DD; missing for unreleased games. */
  released?: string;
  comingSoon?: boolean;
  earlyAccess?: boolean;
  reviews?: number;
  positivePct?: number;
  reviewLabel?: string;
  tags: string[];
  developers: string[];
  /** Chinese-language data from Valve's store APIs (lib/steam-market.ts); missing on older snapshots or when Steam didn't answer. */
  zh?: ChinaApp;
  /** The store page's AI Generated Content Disclosure, read by lib/ai.ts; missing when not read yet. */
  ai?: AiApp;
}

export interface AiApp {
  /** False when the store page has no AI disclosure. */
  disclosed: boolean;
  uses: AiUse[];
  level: AiLevel;
  /** The developer's own words (shortened). */
  text?: string;
}

export interface ChinaApp {
  /** Simplified Chinese interface or subtitles, per the store page. */
  supported?: boolean;
  /** Reviews written in Simplified Chinese, and all reviews in the same query (so the share is like for like). */
  reviews?: number;
  total?: number;
  /** Positive reviews among the Simplified Chinese ones. */
  positive?: number;
  /** Price on the Chinese store, e.g. "¥ 68.00". */
  priceCN?: string;
}

export interface SteamMarket {
  fetchedAt: string;
  /** Steam's weekly top sellers (US), by revenue. */
  topSellers: MarketApp[];
  /** Popular indie-tagged releases from the last 90 days. */
  newIndie: MarketApp[];
  /** Most-wishlisted upcoming indie-tagged games. */
  upcomingIndie: MarketApp[];
  /** Lists that couldn't be fetched this run. */
  errors: string[];
}

export interface ReportSummary {
  id: string;
  generatedAt: string;
  origin: Report["origin"];
}

export interface RunStatus {
  state: "idle" | "running" | "failed";
  origin?: Report["origin"];
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  lastReportId?: string;
  /** The last run was cancelled by the owner (state is then "idle"). */
  cancelled?: boolean;
  /** Process id of the server running the research. Runs happen inside the server, so a "running"
   * status written by a different server process is left over from one that was closed mid-run. */
  pid?: number;
}

export interface LiveGame {
  rank: number;
  /** Missing when the app id isn't known; the UI then links to a SteamDB search. */
  appid?: number;
  name: string;
  current?: number;
  peakToday?: number;
}

export interface LiveCharts {
  fetchedAt: string;
  ok: boolean;
  games: LiveGame[];
  error?: string;
}
