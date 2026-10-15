import type { Category, MarketApp, Report, Verdict } from "./types";

/**
 * Data-side comparison of a report with the one before it. Everything here is computed
 * from the two saved reports; the researcher's own "what changed" notes are shown beside it.
 */

const RANK: Record<Verdict, number> = { build: 0, consider: 1, careful: 2, avoid: 3 };

export interface VerdictMove {
  name: string;
  from: Verdict;
  to: Verdict;
  /** "up" = a better bet than last time. */
  dir: "up" | "down";
}

export interface ReviewJump {
  app: MarketApp;
  from: number;
  to: number;
}

export interface MarketChanges {
  enteredTop: MarketApp[];
  leftTop: MarketApp[];
  newIndieHits: MarketApp[];
  reviewJumps: ReviewJump[];
}

export interface Comparison {
  prevId: string;
  prevAt: string;
  verdictMoves: VerdictMove[];
  added: Category[];
  dropped: Category[];
  /** True when most categories couldn't be matched by name (the board was renamed, not necessarily changed). */
  renamed: boolean;
  /** Null when either report predates the saved Steam lists. */
  market: MarketChanges | null;
}

const STOP = new Set(["and", "or", "the", "a", "of", "for", "with", "games", "game", "sims", "sim", "like", "s"]);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const words = (s: string) => new Set(norm(s).split(" ").filter((w) => w && !STOP.has(w)));

export function similar(a: string, b: string) {
  if (norm(a) === norm(b)) return true;
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared) >= 0.6;
}

/** Pairs each current category with at most one previous category: exact names first, then close wording. */
function matchCategories(cur: Category[], prev: Category[]) {
  const pairs = new Map<Category, Category>();
  const used = new Set<Category>();
  for (const exactOnly of [true, false]) {
    for (const c of cur) {
      if (pairs.has(c)) continue;
      const p = prev.find((p) => !used.has(p) && (exactOnly ? norm(p.name) === norm(c.name) : similar(p.name, c.name)));
      if (p) {
        pairs.set(c, p);
        used.add(p);
      }
    }
  }
  return { pairs, unmatchedPrev: prev.filter((p) => !used.has(p)) };
}

function marketChanges(cur: Report, prev: Report): MarketChanges | null {
  const a = prev.marketSnapshot;
  const b = cur.marketSnapshot;
  if (!a || !b || !a.topSellers.length || !b.topSellers.length) return null;

  const ids = (apps: MarketApp[]) => new Set(apps.map((x) => x.appid));
  const prevTop = ids(a.topSellers);
  const curTop = ids(b.topSellers);
  const prevIndie = ids(a.newIndie);

  const before = new Map<number, number>();
  for (const x of [...a.topSellers, ...a.newIndie, ...a.upcomingIndie]) if (x.reviews) before.set(x.appid, x.reviews);
  const seen = new Set<number>();
  const reviewJumps: ReviewJump[] = [];
  for (const x of [...b.newIndie, ...b.topSellers]) {
    const from = before.get(x.appid);
    if (seen.has(x.appid) || !from || !x.reviews || x.reviews <= from) continue;
    seen.add(x.appid);
    reviewJumps.push({ app: x, from, to: x.reviews });
  }
  reviewJumps.sort((p, q) => q.to - q.from - (p.to - p.from));

  return {
    enteredTop: b.topSellers.filter((x) => !prevTop.has(x.appid)),
    leftTop: a.topSellers.filter((x) => !curTop.has(x.appid)),
    newIndieHits: b.newIndie.filter((x) => !prevIndie.has(x.appid)),
    reviewJumps: reviewJumps.slice(0, 6),
  };
}

export function compareReports(cur: Report, prev: Report): Comparison {
  const curCats = cur.categories ?? [];
  const prevCats = prev.categories ?? [];
  const { pairs, unmatchedPrev } = matchCategories(curCats, prevCats);

  const verdictMoves: VerdictMove[] = [];
  for (const [c, p] of pairs) {
    if (c.verdict !== p.verdict) {
      verdictMoves.push({ name: c.name, from: p.verdict, to: c.verdict, dir: RANK[c.verdict] < RANK[p.verdict] ? "up" : "down" });
    }
  }

  return {
    prevId: prev.id,
    prevAt: prev.generatedAt,
    verdictMoves,
    added: curCats.filter((c) => !pairs.has(c)),
    dropped: unmatchedPrev,
    renamed: curCats.length > 0 && prevCats.length > 0 && pairs.size < Math.min(curCats.length, prevCats.length) / 2,
    market: marketChanges(cur, prev),
  };
}
