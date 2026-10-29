"use client";

import { useEffect, useState } from "react";
import type { TagMeasure } from "@/lib/measured";
import MeasuredStrip, { fmtPace } from "./MeasuredStrip";
import WatchStar from "./WatchStar";
import type { Category, Source, Verdict } from "@/lib/types";
import Cite from "./Cite";
import Hl from "./Hl";

const VERDICTS: { id: Verdict; label: string; blurb: string }[] = [
  { id: "build", label: "Build", blurb: "Strong bet for a small team now" },
  { id: "consider", label: "Consider", blurb: "Good with the right scope" },
  { id: "careful", label: "Careful", blurb: "Demand, but crowded or risky" },
  { id: "avoid", label: "Avoid", blurb: "Poor odds without a standout hook" },
];
const TREND = { rising: "▲ Rising", steady: "■ Steady", cooling: "▼ Cooling" } as const;
const CONF = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" } as const;
const KEY = "std:verdict-filter";

const sdbLink = (name: string, appid?: number) =>
  appid ? `https://steamdb.info/app/${appid}/charts/` : `https://steamdb.info/search/?a=app&q=${encodeURIComponent(name)}`;

type Art = Record<number, { capsule?: string; header?: string }>;

export default function CategoryBoard({
  categories,
  sources,
  art = {},
  measured = {},
  watched = [],
  china = {},
  watchable = true,
}: {
  categories: Category[];
  sources: Source[];
  art?: Art;
  /** From getMeasured(): Valve review-pace numbers per category; null when no Steam tag matched. */
  measured?: Record<string, TagMeasure | null>;
  /** Lower-cased names of categories the owner follows (weekly review). */
  watched?: string[];
  /** From getChinaMeasured(): median share of reviews written in Simplified Chinese per category. */
  china?: Record<string, { share: number; n: number }>;
  /** Show the follow star (the daily board only; the weekly review follows those names). */
  watchable?: boolean;
}) {
  const [filter, setFilter] = useState<Verdict | "all">("all");
  // On a phone each card's details fold away; this tracks the ones opened.
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggleOpen = (name: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY) as Verdict | "all" | null;
      if (saved) setFilter(saved);
    } catch {}
  }, []);

  const choose = (v: Verdict | "all") => {
    setFilter(v);
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };

  const counts = Object.fromEntries(VERDICTS.map((v) => [v.id, categories.filter((c) => c.verdict === v.id).length]));
  const shown = filter === "all" ? categories : categories.filter((c) => c.verdict === filter);

  return (
    <div>
      <div className="chips" role="tablist" aria-label="Filter categories by verdict">
        <button role="tab" aria-selected={filter === "all"} className={filter === "all" ? "chip on" : "chip"} onClick={() => choose("all")}>
          All <span>{categories.length}</span>
        </button>
        {VERDICTS.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={filter === v.id}
            title={v.blurb}
            className={`chip v-${v.id}${filter === v.id ? " on" : ""}`}
            onClick={() => choose(v.id)}
            disabled={!counts[v.id]}
          >
            {v.label} <span>{counts[v.id]}</span>
          </button>
        ))}
      </div>

      <div className="cats">
        {shown.map((c) => (
          <article key={c.name} className={`cat v-${c.verdict}${open.has(c.name) ? " open" : ""}`}>
            <CatArt examples={c.examples ?? []} art={art} />
            <header>
              <span className="cat-badges">
                <span className={`vbadge v-${c.verdict}`}>{VERDICTS.find((v) => v.id === c.verdict)?.label}</span>
                {c.confidence && (
                  <span className={`conf c-${c.confidence}`} title="How well the evidence supports this verdict">
                    {CONF[c.confidence]}
                  </span>
                )}
              </span>
              <span className="cat-head-end">
                {c.trend && <span className={`trend t-${c.trend}`}>{TREND[c.trend]}</span>}
                {watchable && <WatchStar type="category" label={c.name} watched={watched.includes(c.name.trim().toLowerCase())} />}
              </span>
            </header>
            <h3>{c.name}</h3>
            <p className="cat-pitch">
              <Hl text={c.pitch} />
              <Cite ids={c.sources} sources={sources} />
            </p>

            <dl className="cat-stats">
              {c.odds && (
                <div className="wide">
                  <dt>Odds / demand</dt>
                  <dd>
                    <Hl text={c.odds} />
                  </dd>
                </div>
              )}
              {c.price && (
                <div>
                  <dt>Price</dt>
                  <dd className="num">{c.price}</dd>
                </div>
              )}
              {c.scope && (
                <div>
                  <dt>Scope</dt>
                  <dd>{c.scope}</dd>
                </div>
              )}
            </dl>

            {measured[c.name] && <MeasuredStrip m={measured[c.name]!} />}
            {china[c.name] && (
              <p className="cat-china" title={`Median share of reviews written in Simplified Chinese, across ${china[c.name].n} measured games with these tags`}>
                <a href="/china#measured">
                  China: <span className="cn-mini" aria-hidden><span style={{ width: `${china[c.name].share * 100}%` }} /></span>
                  <b className="num">{Math.round(china[c.name].share * 100)}%</b> of reviews in Chinese · {china[c.name].n} games
                </a>
              </p>
            )}

            {Boolean(c.winningHook || c.risks || c.engineFit || c.flipIf || c.examples?.length || measured[c.name]?.fastest.length) && (
              <button type="button" className="cat-toggle" aria-expanded={open.has(c.name)} onClick={() => toggleOpen(c.name)}>
                {open.has(c.name) ? "Less ▴" : c.flipIf ? "Hook, risks and what would change it ▾" : "Hook, risks and examples ▾"}
              </button>
            )}
            <div className="cat-more">
              {c.winningHook && (
                <p className="cat-line">
                  <b>Winning hook</b> {c.winningHook}
                </p>
              )}
              {c.risks && (
                <p className="cat-line">
                  <b>Risks</b> {c.risks}
                </p>
              )}
              {c.engineFit && (
                <p className="cat-line">
                  <b>Engine fit</b> {c.engineFit}
                </p>
              )}
              {c.flipIf && (
                <p className="cat-line cat-flip">
                  <b>Would change if</b> {c.flipIf}
                </p>
              )}

              {Boolean(measured[c.name]?.fastest.length) && (
                <p className="cat-line">
                  <b>Fastest new releases</b>{" "}
                  {measured[c.name]!.fastest.map((f, i) => (
                    <span key={f.appid}>
                      {i > 0 && " · "}
                      <a href={sdbLink(f.name, f.appid)} target="_blank" rel="noreferrer" className="cm-app" title={`${f.reviews.toLocaleString("en-US")} reviews · open on SteamDB`}>
                        {f.name}
                      </a>{" "}
                      <span className="num">{fmtPace(f.pace)}/day</span>
                    </span>
                  ))}
                </p>
              )}

              {c.examples && c.examples.length > 0 && (
                <ul className="cat-ex">
                  {c.examples.map((e) => (
                    <li key={e.name}>
                      <a href={sdbLink(e.name, e.appid)} target="_blank" rel="noreferrer" title="Open on SteamDB">
                        {e.name}
                      </a>
                      {e.note && <span> · {e.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

/** Cover art from the category's example games (up to three), names shown over each image. */
function CatArt({ examples, art }: { examples: { name: string; appid?: number }[]; art: Art }) {
  const shown = examples.filter((e) => e.appid && art[e.appid]?.capsule).slice(0, 3);
  if (!shown.length) return null;
  return (
    <div className="cat-art" style={{ ["--n" as string]: shown.length }}>
      {shown.map((e) => (
        <a key={e.name} href={sdbLink(e.name, e.appid)} target="_blank" rel="noreferrer" className="topbet-shot" title={`${e.name} on SteamDB`}>
          <img src={art[e.appid!].capsule} alt={e.name} loading="lazy" />
          <span className="topbet-shot-name">{e.name}</span>
        </a>
      ))}
    </div>
  );
}
