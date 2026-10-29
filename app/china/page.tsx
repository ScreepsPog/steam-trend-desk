import Link from "next/link";
import CategoryBoard from "@/components/CategoryBoard";
import Changes from "@/components/Changes";
import { PaceCompare, pct, TagShareBars } from "@/components/ChinaCharts";
import { LEVEL } from "@/components/ChinaFit";
import { ChinaRunner } from "@/components/ChinaParts";
import Cite from "@/components/Cite";
import CopySummary from "@/components/CopySummary";
import EventsStrip from "@/components/EventsStrip";
import Glance, { TopBets } from "@/components/Glance";
import Hl, { splitLede } from "@/components/Hl";
import SectionNav from "@/components/SectionNav";
import { chinaBusy, getChina, getChinaMeasured, listChina, MIN_GAMES, MIN_REVIEWS, type ChinaMeasured, type ChinaResearch, type Level } from "@/lib/china";
import AiPanel from "@/components/AiPanel";
import { getAiMeasured } from "@/lib/ai";
import { checkClaude } from "@/lib/claude";
import { compareReports } from "@/lib/compare";
import { fmtDate, hostOf, isSteamDB, relative } from "@/lib/format";
import { getArt, steamdbApp, steamdbSearch, steamStore } from "@/lib/steam";
import { reportSummary } from "@/lib/summary";
import type { Report } from "@/lib/types";
import "../launch/launch.css";
import "../weekly/weekly.css";
import "./china.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "China · Steam Trend Desk" };

/**
 * The China page, laid out like the daily report (app/page.tsx) and built from the same components:
 * short answer with best bets, since last time, the China category board, the measured Steam numbers,
 * China-vs-West, breakouts, deep-dive sections, next steps and niches, key numbers and events, channels,
 * pricing, sources. The research comes from lib/china.ts; `?week=` opens an earlier one.
 */

const TIER: Record<string, string> = { indie: "Indie", aa: "AA", aaa: "AAA", f2p: "Free-to-play" };
const tierRank = (t: string) => (t === "indie" ? 0 : t === "aa" ? 1 : 2);
const RANK: Record<Level, number> = { strong: 2, good: 1, weak: 0 };
const fitScore = (b: { china: Level; west: Level }) => RANK[b.china] + RANK[b.west];
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });

/** The research as a Report, so the daily report's components (best bets, glance, board, changes) can show it. */
function asReport(c: ChinaResearch): Report {
  const r = c.result!;
  return {
    id: c.week,
    generatedAt: c.finishedAt ?? c.createdAt,
    origin: "scheduled",
    headline: r.headline,
    tldr: r.tldr,
    whatChanged: r.changed,
    categories: r.categories,
    metrics: r.numbers.map((n) => ({ area: n.label, value: n.value, implication: n.note, sources: n.sources })),
    genreRates: { basis: "", average: 0, rows: [] },
    breakouts: r.breakouts,
    sections: [],
    niches: r.niches,
    avoid: r.avoid,
    recommendations: r.recommendations,
    caveats: r.caveats,
    sources: r.sources,
  };
}

/** The short answer's tiles: the measured Chinese numbers first, then the research's own. */
function ChinaTiles({ m, research, report }: { m: ChinaMeasured | null; research: ChinaResearch["result"]; report: Report | null }) {
  const tiles: { label: string; value: string; sub: string; title?: string }[] = [];
  if (m?.topShare) tiles.push({ label: "Reviews in Chinese", value: pct(m.topShare.share), sub: `median for weekly top sellers · ${m.topShare.n} games`, title: "Share of a game's Steam reviews written in Simplified Chinese (Valve data)" });
  if (m?.support.top) tiles.push({ label: "Top sellers in Chinese", value: pct(m.support.top.yes / m.support.top.of), sub: `${m.support.top.yes} of ${m.support.top.of} support Simplified Chinese` });
  if (m?.pace && m.pace.without.pace > 0) tiles.push({ label: "New releases with Chinese", value: `${(m.pace.with.pace / m.pace.without.pace).toFixed(1)}×`, sub: "the review pace of those without", title: "Median reviews per day since release, popular new indie releases" });
  for (const n of research?.numbers ?? []) {
    if (tiles.length >= 4) break;
    tiles.push({ label: n.label, value: n.value, sub: n.note });
  }
  const cats = report?.categories ?? [];
  const trend = { rising: 0, steady: 0, cooling: 0 };
  for (const c of cats) if (c.trend) trend[c.trend]++;
  if (tiles.length < 4 && trend.rising + trend.steady + trend.cooling > 0) tiles.push({ label: "Category momentum", value: `${trend.rising} rising`, sub: `${trend.steady} steady · ${trend.cooling} cooling` });
  if (!tiles.length) return null;
  return (
    <div className="tiles">
      {tiles.slice(0, 4).map((t) => (
        <div key={t.label} className="tile" title={t.title}>
          <span className="tile-label">{t.label}</span>
          <span className={`tile-value num${t.value.length > 12 ? " tile-long" : ""}`}>{t.value}</span>
          <span className="tile-sub">{t.sub}</span>
        </div>
      ))}
    </div>
  );
}

/** The glance column's China block: where Chinese players review most, in the report's tag-bar style. */
function ChineseTagsBlock({ m }: { m: ChinaMeasured | null }) {
  const rows = m?.byTag.slice(0, 6) ?? [];
  if (!rows.length) return null;
  const max = rows[0].share || 1;
  return (
    <div className="glance-block">
      <h3 className="glance-h">Where Chinese players review most</h3>
      <p className="glance-sub">Median share of reviews in Simplified Chinese, by Steam tag ({m!.games} games, Valve data)</p>
      <ul className="tagbars">
        {rows.map((r) => (
          <li key={r.tag} title={`${r.tag}: ${pct(r.share)} across ${r.n} games`}>
            <span className="tagbar-name">{r.tag}</span>
            <span className="tagbar-track">
              <span style={{ width: `${(r.share / max) * 100}%` }} />
            </span>
            <span className="tagbar-val num">{pct(r.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function ChinaPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { week } = await searchParams;
  const [all, claude] = await Promise.all([listChina(), checkClaude()]);
  const done = all.filter((c) => c.state === "done" && c.result);
  const requested = week ? await getChina(week) : null;
  const selected = requested?.state === "done" && requested.result ? requested : done[0] ?? null;
  const isLatest = !selected || selected.week === done[0]?.week;
  const prev = selected ? done.find((c) => c.week < selected.week) ?? null : null;
  const r = selected?.result;
  const report = selected ? asReport(selected) : null;
  const cmp = report && prev ? compareReports(report, asReport(prev)) : null;
  const [m, ai] = await Promise.all([getChinaMeasured(new Date().toISOString(), r?.categories ?? []).catch(() => null), getAiMeasured(new Date().toISOString()).catch(() => null)]);
  const art = r ? await getArt([...r.categories.flatMap((c) => (c.examples ?? []).map((e) => e.appid ?? 0)), ...r.breakouts.map((b) => b.appid ?? 0)]).catch(() => ({})) : {};
  const running = chinaBusy() || all.some((c) => c.state === "running");
  const lastFailed = all[0]?.state === "failed" ? all[0] : null;
  const passcodeRequired = Boolean(process.env.UPDATE_PASSCODE);
  const disabledReason = claude.ok ? undefined : claude.message;
  const sources = r?.sources ?? [];
  const [lede, rest] = r ? splitLede(r.headline) : ["", ""];
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = r?.events.some((e) => (e.endDate ?? e.date) >= today);

  const nav = [
    r && { id: "answer", label: "Short answer" },
    cmp || r?.changed.length ? { id: "changes", label: "What changed" } : null,
    r?.categories.length ? { id: "board", label: "Categories" } : null,
    { id: "measured", label: "Measured" },
    { id: "ai", label: "AI" },
    r?.blend.length ? { id: "blend", label: "China & West" } : null,
    r?.breakouts.length ? { id: "breakouts", label: "Breakouts" } : null,
    r?.likes.length ? { id: "rewards", label: "Deep dive" } : null,
    r && (r.recommendations.length || r.niches.length) ? { id: "next", label: "Next steps" } : null,
    r && { id: "market", label: "Key numbers" },
    r?.channels.length ? { id: "channels", label: "Channels" } : null,
    r && { id: "sources", label: "Sources" },
  ].filter((x): x is { id: string; label: string } => Boolean(x));

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>China</h1>
            <p className="muted">Chinese players on Steam: which kinds of games to bring them, what they reward and refund, and how to reach them alongside Western players.</p>
          </div>
        </div>
        <div className="controls">
          <Link className="nav-link" href="/">← Daily report</Link>
          <ChinaRunner running={running} label={r ? "Research again now" : "Research the Chinese market"} passcodeRequired={passcodeRequired} disabledReason={disabledReason} />
        </div>
      </header>

      {selected && report && (
        <div className="meta-bar">
          <span className="meta-status" title={fmtDate(report.generatedAt)}>
            <i className={`meta-dot${isLatest ? "" : " old"}`} aria-hidden />
            <b>China research</b> {relative(report.generatedAt)}
          </span>
          {done.length > 1 && (
            <span className="meta-item cn-weeks">
              Earlier:{" "}
              {done
                .filter((c) => c.week !== selected.week)
                .slice(0, 4)
                .map((c, i) => (
                  <span key={c.week}>
                    {i > 0 && " · "}
                    <a href={`/china?week=${c.week}`}>{shortDay(c.finishedAt ?? c.createdAt)}</a>
                  </span>
                ))}
            </span>
          )}
          <span className="meta-item">↻ Weekly, after the weekly review</span>
          <span className="meta-item">{sources.length} sources</span>
          <span className="meta-item">
            <CopySummary text={reportSummary(report, shortDay(report.generatedAt)).replace(/^Steam Trend Desk,/, "Steam Trend Desk China,")} />
          </span>
        </div>
      )}

      {nav.length > 1 && <SectionNav items={nav} />}

      {!claude.ok && (
        <p className="banner warn">
          <b>Research is paused.</b> {claude.message}
        </p>
      )}
      {lastFailed && (
        <p className="banner warn">
          <b>The latest China research didn&apos;t finish{r ? " (showing the one before)" : ""}.</b> {lastFailed.error}
        </p>
      )}
      {r && !isLatest && (
        <p className="banner">
          You&apos;re viewing earlier China research. <a href="/china">Go to the latest</a>.
        </p>
      )}

      {r && report ? (
        <section className="hero" id="answer">
          <p className="eyebrow">For your game in China: the short answer</p>
          <div className="hero-top">
            <div>
              <p className="lede">
                <Hl text={lede} />
              </p>
              {rest && (
                <p className="lede-rest">
                  <Hl text={rest} />
                </p>
              )}
              {r.summary && (
                <p className="lede-rest">
                  <Hl text={r.summary} />
                </p>
              )}
            </div>
            <ChinaTiles m={m} research={r} report={report} />
          </div>
          <TopBets report={report} art={art} />
          <div className="hero-grid">
            <div>
              <h3 className="glance-h">Key facts</h3>
              {r.tldr.length ? (
                <ul className="tldr">
                  {r.tldr.map((t, i) => (
                    <li key={i}>
                      <Hl text={t} />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="tldr">
                  {r.numbers.map((n, i) => (
                    <li key={i}>
                      <b>{n.label}:</b> <Hl text={`${n.value}. ${n.note}`} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Glance report={report} extra={<ChineseTagsBlock m={m} />} />
          </div>
        </section>
      ) : (
        <section className="hero" id="answer">
          <p className="eyebrow">For your game in China</p>
          <p className="lede">The China research hasn&apos;t run yet.</p>
          <p className="lede-rest">
            It runs once a week, right after the weekly review: which kinds of games to bring to Chinese players, what they reward and refund, the culture, what works in
            both China and the West, breakouts, channels, events and pricing. Start it now with the button above (about 10–20 minutes on your Claude subscription).
          </p>
        </section>
      )}

      {r && <Changes title="Since the last China research" notes={r.changed} cmp={cmp} prevHref={prev ? `/china?week=${prev.week}` : undefined} showMarket={false} prevNoun="China research" />}

      {r && r.categories.length > 0 && (
        <section className="panel board" id="board">
          <h2>Categories to look at for Chinese players</h2>
          <p className="muted small">Each kind of game is scored for a solo Western indie selling to Chinese players on Steam, best bet first. Prices are in yuan. Game names link to SteamDB.</p>
          {m && Object.keys(m.byCategory).length > 0 && (
            <p className="muted small cm-note">
              <span className="kind kind-data">Measured</span> The &ldquo;China&rdquo; line on a card is Valve&apos;s own number, not the researcher&apos;s: the median share of reviews written in
              Simplified Chinese for measured games carrying the category&apos;s Steam tags (shown with {MIN_GAMES}+ games).
            </p>
          )}
          <CategoryBoard categories={r.categories} sources={sources} art={art} china={m?.byCategory} watchable={false} />
        </section>
      )}

      <section className="panel" id="measured">
        <div className="lp-head">
          <h2>Measured on Steam</h2>
          <span className="kind kind-data">Data</span>
        </div>
        {m && m.games > 0 ? (
          <>
            <p className="muted small">
              Valve&apos;s own numbers, not research: for {m.games} weekly top sellers and popular new indie releases with {MIN_REVIEWS}+ reviews, seen in {m.snapshots} daily snapshot
              {m.snapshots === 1 ? "" : "s"} over the last {m.windowDays} days, how many of their reviews are written in Simplified Chinese.
            </p>
            <div className="tiles cn-tiles">
              {m.topShare && (
                <div className="tile">
                  <span className="tile-label">Top sellers</span>
                  <span className="tile-value num">{pct(m.topShare.share)}</span>
                  <span className="tile-sub">median share of reviews in Chinese · {m.topShare.n} games</span>
                </div>
              )}
              {m.newShare && (
                <div className="tile">
                  <span className="tile-label">New indie releases</span>
                  <span className="tile-value num">{pct(m.newShare.share)}</span>
                  <span className="tile-sub">median share of reviews in Chinese · {m.newShare.n} games</span>
                </div>
              )}
              {m.support.top && (
                <div className="tile">
                  <span className="tile-label">Top sellers in Chinese</span>
                  <span className="tile-value num">{pct(m.support.top.yes / m.support.top.of)}</span>
                  <span className="tile-sub">
                    {m.support.top.yes} of {m.support.top.of} support Simplified Chinese
                    {m.support.new ? ` · new indie: ${m.support.new.yes} of ${m.support.new.of}` : ""}
                  </span>
                </div>
              )}
            </div>
            <div className="grid-2 lp-two cn-two">
              <div>
                <h3 className="glance-h">Where Chinese players review most, by tag</h3>
                {m.byTag.length ? <TagShareBars rows={m.byTag} /> : <p className="muted">Needs a few more games per tag.</p>}
              </div>
              <div>
                <h3 className="glance-h">New releases with Simplified Chinese</h3>
                {m.pace ? <PaceCompare pace={m.pace} /> : <p className="muted">Needs a few new releases with and without Simplified Chinese.</p>}
                {m.wanted.length > 0 && (
                  <>
                    <h3 className="glance-h cn-sub">Big Chinese audiences, no Chinese yet</h3>
                    <p className="muted small">Games with many Chinese reviews but no Simplified Chinese support: players buy them anyway, and usually ask for it.</p>
                    <ul className="cn-wanted">
                      {m.wanted.map((g) => (
                        <li key={g.appid}>
                          <a href={steamdbApp(g.appid)} target="_blank" rel="noreferrer">
                            {g.name}
                          </a>
                          <span className="num">{pct(g.share)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
            {m.topGames.length > 0 && (
              <>
                <h3 className="glance-h cn-sub">Most reviewed in Chinese</h3>
                <div className="cn-table-wrap">
                  <table className="cn-table">
                    <thead>
                      <tr>
                        <th>Game</th>
                        <th>Reviews in Chinese</th>
                        <th>Chinese</th>
                        <th>Price US</th>
                        <th>Price China</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.topGames.map((g) => (
                        <tr key={g.appid}>
                          <td>
                            <a href={steamdbApp(g.appid)} target="_blank" rel="noreferrer">
                              {g.name}
                            </a>
                            <span className="muted small cn-hide-sm"> {g.list === "top" ? "top seller" : "new indie"}</span>
                          </td>
                          <td>
                            <span className="cn-mini cn-hide-sm" aria-hidden>
                              <span style={{ width: `${g.share * 100}%` }} />
                            </span>
                            <span className="num">{pct(g.share)}</span>
                            <span className="muted small num cn-hide-sm"> of {g.total.toLocaleString("en-US")}</span>
                          </td>
                          <td>{g.supported === undefined ? <span className="muted">?</span> : g.supported ? "Yes" : <span className="muted">No</span>}</td>
                          <td className="num">{g.price ?? "–"}</td>
                          <td className="num">{g.priceCN ?? "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        ) : (
          <p className="muted">
            The Chinese numbers come with each daily report from now on (Simplified Chinese reviews, language support and Chinese store prices for the games in the store lists).
            They&apos;ll show here after the next one.
          </p>
        )}
      </section>

      <AiPanel m={ai} view="china" />

      {r && r.blend.length > 0 && (
        <section className="panel" id="blend">
          <h2>What works in China and the West</h2>
          <p className="muted small">How well each kind of game does with each audience. Strong in both is where one game grows furthest.</p>
          <div className="cn-table-wrap">
            <table className="cn-table cn-blend">
              <thead>
                <tr>
                  <th>Kind of game</th>
                  <th>China</th>
                  <th>West</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {[...r.blend]
                  .sort((a, b) => fitScore(b) - fitScore(a))
                  .map((b, i) => (
                    <tr key={i} className={b.china === "strong" && b.west === "strong" ? "both" : undefined}>
                      <td>
                        <b>{b.genre}</b>
                      </td>
                      <td>
                        <span className={`vpill ${LEVEL[b.china].cls}`}>{LEVEL[b.china].label}</span>
                      </td>
                      <td>
                        <span className={`vpill ${LEVEL[b.west].cls}`}>{LEVEL[b.west].label}</span>
                      </td>
                      <td className="muted">{b.note}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {r.mix.length > 0 && (
            <>
              <h3 className="glance-h cn-sub">Growing with both audiences</h3>
              <ol className="recs">
                {r.mix.map((x, i) => (
                  <li key={i}>
                    <span className="rec-n num" aria-hidden>
                      {i + 1}
                    </span>
                    <span>
                      <b>{x.title}.</b> <Hl text={x.detail} />
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      {r && r.breakouts.length > 0 && (
        <section className="panel" id="breakouts">
          <h2>Breakouts with Chinese players</h2>
          <p className="muted small">Games Chinese players took to recently, Western indies first; bigger games are shown only as context.</p>
          <div className="cards">
            {[...r.breakouts]
              .sort((a, b) => tierRank(a.tier) - tierRank(b.tier))
              .map((b) => (
                <article key={b.name} className="card">
                  <header>
                    <h3>{b.name}</h3>
                    <span className={`tag tier-${b.tier}`}>{TIER[b.tier] ?? b.tier}</span>
                  </header>
                  {b.price && <p className="price num">{b.price}</p>}
                  <p>
                    <Hl text={b.note} />
                  </p>
                  <p className="card-links">
                    <a href={b.appid ? steamdbApp(b.appid) : steamdbSearch(b.name)} target="_blank" rel="noreferrer">
                      SteamDB
                    </a>
                    {b.appid && (
                      <a href={steamStore(b.appid)} target="_blank" rel="noreferrer">
                        Store
                      </a>
                    )}
                  </p>
                </article>
              ))}
          </div>
        </section>
      )}

      {r && r.likes.length > 0 && (
        <section className="panel section" id="rewards">
          <h2>What Chinese players reward</h2>
          <ul className="findings">
            {r.likes.map((l, i) => (
              <li key={i}>
                <span className={`kind kind-${l.kind}`}>{l.kind === "data" ? "Data" : "Opinion"}</span>
                <span>
                  <b>{l.title}.</b> <Hl text={l.detail} />
                  {l.examples.length > 0 && <span className="muted"> e.g. {l.examples.join(", ")}.</span>}
                  <Cite ids={l.sources} sources={sources} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r && r.refunds.length > 0 && (
        <section className="panel section" id="refunds">
          <h2>What gets refunded or reviewed badly</h2>
          <ul className="findings">
            {r.refunds.map((x, i) => (
              <li key={i}>
                <span className={`kind kind-${x.kind}`}>{x.kind === "data" ? "Data" : "Opinion"}</span>
                <span>
                  <b>{x.trigger}.</b> <Hl text={x.detail} />
                  <Cite ids={x.sources} sources={sources} />
                  {x.avoid && (
                    <span className="cn-avoid">
                      <b>Avoid it:</b> {x.avoid}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r && r.vibe.length > 0 && (
        <section className="panel section" id="culture">
          <h2>The player culture</h2>
          <ul className="findings">
            {r.vibe.map((v, i) => (
              <li key={i}>
                <span className={`kind kind-${v.kind}`}>{v.kind === "data" ? "Data" : "Opinion"}</span>
                <span>
                  <b>{v.title}.</b> <Hl text={v.detail} />
                  <Cite ids={v.sources} sources={sources} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r && (r.recommendations.length > 0 || r.niches.length > 0 || r.avoid.length > 0) && (
        <div className="grid-2" id="next">
          {r.recommendations.length > 0 && (
            <section className="panel next-steps">
              <h2>Your next steps for China</h2>
              <ol className="recs">
                {r.recommendations.map((x, i) => (
                  <li key={i}>
                    <span className="rec-n num" aria-hidden>
                      {i + 1}
                    </span>
                    <span>
                      <Hl text={x} />
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {(r.niches.length > 0 || r.avoid.length > 0) && (
            <section className="panel">
              <h2>Underserved for Chinese players</h2>
              <ul className="niches">
                {r.niches.map((n) => (
                  <li key={n.name}>
                    <b>{n.name}</b>
                    <span>
                      <Hl text={n.why} />
                    </span>
                  </li>
                ))}
              </ul>
              {r.avoid.length > 0 && (
                <>
                  <h3 className="avoid-h">Avoid for China</h3>
                  <ul className="avoid">
                    {r.avoid.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      )}

      {r && (
        <div className="grid-2" id="market">
          <section className="panel">
            <h2>Market context: key numbers</h2>
            <dl className="metrics">
              {r.numbers.map((n, i) => (
                <div key={i} className="metric">
                  <dt>
                    {n.label} <span className={`kind kind-${n.kind}`}>{n.kind === "data" ? "Data" : "Opinion"}</span>
                  </dt>
                  <dd className="metric-value">
                    <Hl text={n.value} />
                    <Cite ids={n.sources} sources={sources} />
                  </dd>
                  <dd className="metric-imp">{n.note}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel" id="events">
            <h2>Coming up for Chinese players</h2>
            {upcoming ? <EventsStrip events={r.events} weeks={16} /> : <p className="muted">No dated events in the next weeks in this research.</p>}
          </section>
        </div>
      )}

      {r && (r.channels.length > 0 || r.pricing.advice || r.localization.length > 0) && (
        <div className="grid-2" id="channels">
          {r.channels.length > 0 && (
            <section className="panel">
              <h2>Where to reach them</h2>
              <ul className="niches">
                {r.channels.map((c, i) => (
                  <li key={i}>
                    <b>{c.name}</b>
                    <span>
                      {c.what} <span className="muted">How: {c.how}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="panel" id="pricing">
            <h2>Pricing and Simplified Chinese</h2>
            {r.pricing.advice && (
              <p>
                <span className={`kind kind-${r.pricing.kind}`}>{r.pricing.kind === "data" ? "Data" : "Opinion"}</span> <Hl text={r.pricing.advice} />
                <Cite ids={r.pricing.sources} sources={sources} />
              </p>
            )}
            {r.localization.length > 0 && (
              <>
                <h3 className="glance-h cn-sub">Localization checklist</h3>
                <ul className="cn-check">
                  {r.localization.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      {r && sources.length > 0 && (
        <section className="panel" id="sources">
          <h2>Sources</h2>
          <p className="muted small">Includes Chinese-language sources. Revenue and unit figures are third-party estimates.</p>
          <ol className="sources">
            {sources.map((s, i) => (
              <li key={i} id={`src-${i + 1}`} className={isSteamDB(s.url) ? "sdb" : undefined}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
                <span className="host">{hostOf(s.url)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {r && r.caveats.length > 0 && (
        <footer className="caveats">
          <h2>Caveats</h2>
          <ul>
            {r.caveats.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </footer>
      )}
    </main>
  );
}
