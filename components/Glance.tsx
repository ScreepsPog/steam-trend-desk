import { fmtCompact } from "@/lib/format";
import { topBets } from "@/lib/summary";
import Hl from "./Hl";
import type { Report, Verdict } from "@/lib/types";

/**
 * The visual half of the short answer: the verdict mix, the top bets, a few headline
 * numbers and the tags recent indie hits share. All of it is computed from the report.
 */

const VERDICTS: { id: Verdict; label: string }[] = [
  { id: "build", label: "Build" },
  { id: "consider", label: "Consider" },
  { id: "careful", label: "Careful" },
  { id: "avoid", label: "Avoid" },
];
const TREND_ICON = { rising: "▲", steady: "■", cooling: "▼" } as const;
/** Every app in the new-releases list carries the Indie tag, so it says nothing. */
const SKIP_TAGS = new Set(["Indie"]);

const priceValue = (p?: string) => {
  const m = p?.match(/[\d.,]+/);
  return m ? Number(m[0].replace(/,/g, "")) : NaN;
};

function median(xs: number[]) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function GlanceTiles({ report }: { report: Report }) {
  const cats = report.categories ?? [];
  const rates = report.genreRates;
  const best = [...rates.rows].sort((a, b) => b.rate - a.rate)[0];
  const hits = report.marketSnapshot?.newIndie ?? [];
  const prices = hits.map((h) => priceValue(h.price)).filter((n) => n > 0);
  const medPrice = median(prices);
  const medReviews = median(hits.map((h) => h.reviews ?? 0).filter((n) => n > 0));
  const trend = { rising: 0, steady: 0, cooling: 0 };
  for (const c of cats) if (c.trend) trend[c.trend]++;

  const tiles: { label: string; value: string; sub: string; title?: string }[] = [];
  if (rates.average > 0) {
    tiles.push({ label: "Steam-wide hit rate", value: `${rates.average}%`, sub: "of releases clear the success bar", title: rates.basis });
  }
  if (best) tiles.push({ label: "Best genre odds", value: `${best.rate}%`, sub: best.genre, title: rates.basis });
  if (Number.isFinite(medPrice)) {
    tiles.push({
      label: "New indie hits sell at",
      value: `$${medPrice.toFixed(medPrice % 1 ? 2 : 0)}`,
      sub: `median of ${prices.length} paid hits${Number.isFinite(medReviews) ? `, ${fmtCompact(medReviews)} reviews typical` : ""}`,
      title: "Popular indie releases from the last 90 days, from Steam's store at the time of this report",
    });
  }
  if (trend.rising + trend.steady + trend.cooling > 0) {
    tiles.push({ label: "Category momentum", value: `${trend.rising} rising`, sub: `${trend.steady} steady · ${trend.cooling} cooling` });
  }
  if (!tiles.length) return null;

  return (
    <div className="tiles">
      {tiles.map((t) => (
        <div key={t.label} className="tile" title={t.title}>
          <span className="tile-label">{t.label}</span>
          <span className="tile-value num">{t.value}</span>
          <span className="tile-sub">{t.sub}</span>
        </div>
      ))}
    </div>
  );
}

/** `extra`: one more block after the built-in ones (the China page adds Chinese review share by tag). */
export default function Glance({ report, extra }: { report: Report; extra?: React.ReactNode }) {
  const cats = report.categories ?? [];
  const total = cats.length;
  const counts = VERDICTS.map((v) => ({ ...v, n: cats.filter((c) => c.verdict === v.id).length }));
  const hits = report.marketSnapshot?.newIndie ?? [];
  const tagGames = new Map<string, string[]>();
  for (const h of hits) for (const t of h.tags) if (!SKIP_TAGS.has(t)) tagGames.set(t, [...(tagGames.get(t) ?? []), h.name]);
  const tags = [...tagGames.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6);
  const maxTag = tags[0]?.[1].length ?? 1;

  if (!total && !tags.length && !extra) return null;

  return (
    <div className="glance">
      {total > 0 && (
        <div className="glance-block">
          <h3 className="glance-h">The board at a glance</h3>
          <div className="vmeter" role="img" aria-label={counts.map((c) => `${c.n} ${c.label}`).join(", ")}>
            {counts.filter((c) => c.n).map((c) => (
              <span key={c.id} className={`vseg v-${c.id}`} style={{ flexGrow: c.n }} title={`${c.label}: ${c.n} of ${total} categories`} />
            ))}
          </div>
          <ul className="vlegend">
            {counts.map((c) => (
              <li key={c.id} className={`v-${c.id}${c.n ? "" : " zero"}`}>
                <i aria-hidden /> {c.label} <b className="num">{c.n}</b>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tags.length > 0 && (
        <div className="glance-block">
          <h3 className="glance-h">What new indie hits have in common</h3>
          <p className="glance-sub">Tags on {hits.length} popular indie releases from the last 90 days (Steam store)</p>
          <ul className="tagbars">
            {tags.map(([tag, games]) => (
              <li key={tag} title={games.join(", ")}>
                <span className="tagbar-name">{tag}</span>
                <span className="tagbar-track">
                  <span style={{ width: `${(games.length / maxTag) * 100}%` }} />
                </span>
                <span className="tagbar-val num">{games.length}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {extra}
    </div>
  );
}

/** The best bets on the board as prominent cards: the actionable core of the short answer. */
export function TopBets({ report, art = {} }: { report: Report; art?: Record<number, { capsule?: string; header?: string }> }) {
  const cats = report.categories ?? [];
  const { bets, allBuild } = topBets(cats);
  if (!bets.length) return null;
  return (
    <div className="topbets">
      <h3 className="glance-h">{allBuild ? "Best bets right now" : "Closest to a safe bet right now"}</h3>
      <ol className="topbets-list">
        {bets.map((c, i) => (
          <li key={c.name} className={`topbet v-${c.verdict}`}>
            <a href="#board" className="topbet-link">
              <BetArt examples={c.examples ?? []} art={art} />
              <span className="topbet-rank num">{i + 1}</span>
              <span className="topbet-head">
                <span className={`vpill v-${c.verdict}`}>{VERDICTS.find((v) => v.id === c.verdict)?.label}</span>
                {c.trend && (
                  <span className={`trend t-${c.trend}`}>
                    {TREND_ICON[c.trend]} {c.trend}
                  </span>
                )}
              </span>
              <span className="topbet-name">{c.name}</span>
              {c.price && <span className="topbet-price num">{c.price}</span>}
              {c.winningHook && (
                <span className="topbet-hook">
                  <Hl text={c.winningHook} />
                </span>
              )}
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A strip of cover art from the games that prove a category, with their names on hover. */
function BetArt({ examples, art }: { examples: { name: string; appid?: number }[]; art: Record<number, { capsule?: string; header?: string }> }) {
  const shown = examples.filter((e) => e.appid && art[e.appid]?.capsule).slice(0, 3);
  if (!shown.length) return <span className="topbet-art empty" aria-hidden />;
  return (
    <span className="topbet-art" style={{ ["--n" as string]: shown.length }}>
      {shown.map((e) => (
        <span key={e.name} className="topbet-shot" title={e.name}>
          <img src={art[e.appid!].capsule} alt={e.name} loading="lazy" />
          <span className="topbet-shot-name">{e.name}</span>
        </span>
      ))}
    </span>
  );
}
