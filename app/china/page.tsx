import Link from "next/link";
import { PaceCompare, pct, TagShareBars } from "@/components/ChinaCharts";
import { ChinaRunner } from "@/components/ChinaParts";
import { LEVEL } from "@/components/ChinaFit";
import EventsStrip from "@/components/EventsStrip";
import { chinaBusy, getChinaMeasured, latestChina, listChina, MIN_REVIEWS, type ChinaResult, type Level } from "@/lib/china";
import { checkClaude } from "@/lib/claude";
import { hostOf } from "@/lib/format";
import { steamdbApp } from "@/lib/steam";
import { getLatestReport } from "@/lib/storage";
import "../launch/launch.css";
import "../weekly/weekly.css";
import "./china.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "China · Steam Trend Desk" };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Cites({ ids, sources }: { ids?: number[]; sources: ChinaResult["sources"] }) {
  if (!ids?.length) return null;
  return (
    <span className="cites">
      {ids.map((n) => (
        <a key={n} href={sources[n]?.url} target="_blank" rel="noreferrer" className="cite" title={sources[n]?.title}>
          {n + 1}
        </a>
      ))}
    </span>
  );
}

const Kind = ({ k }: { k: "data" | "opinion" }) => <span className={`kind kind-${k}`}>{k === "data" ? "Data" : "Opinion"}</span>;

export default async function ChinaPage() {
  const [report, claude, all, latest] = await Promise.all([getLatestReport(), checkClaude(), listChina(), latestChina()]);
  const m = await getChinaMeasured(new Date().toISOString(), report.categories ?? []).catch(() => null);
  const running = chinaBusy() || all.some((r) => r.state === "running");
  const lastFailed = all[0]?.state === "failed" ? all[0] : null;
  const r = latest?.result;
  const passcodeRequired = Boolean(process.env.UPDATE_PASSCODE);
  const disabledReason = claude.ok ? undefined : claude.message;
  const supportPct = (s?: { yes: number; of: number }) => (s && s.of ? s.yes / s.of : undefined);

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>China</h1>
            <p className="muted">Chinese players on Steam: the market, what they reward, what they refund, and how to reach them alongside Western players.</p>
          </div>
        </div>
        <Link className="nav-link" href="/">← Back to the report</Link>
      </header>

      {r ? (
        <article className="panel lp-hero" id="market">
          <p className="eyebrow">Chinese Steam market · researched {day(latest!.finishedAt ?? latest!.createdAt)}</p>
          <p className="headline">{r.headline}</p>
          <p className="lp-summary">{r.summary}</p>
          {r.numbers.length > 0 && (
            <div className="tiles cn-tiles">
              {r.numbers.map((n, i) => (
                <div key={i} className="tile">
                  <span className="tile-label">
                    {n.label} <Cites ids={n.sources} sources={r.sources} />
                  </span>
                  <span className={`tile-value num${n.value.length > 12 ? " tile-long" : ""}`}>{n.value}</span>
                  <span className="tile-sub">
                    <Kind k={n.kind} /> {n.note}
                  </span>
                </div>
              ))}
            </div>
          )}
          {r.changed.length > 0 && (
            <div className="lp-changed">
              <b>Since last time</b>
              <ul>
                {r.changed.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="cn-refresh">
            <ChinaRunner running={running} label="Research again now" passcodeRequired={passcodeRequired} disabledReason={disabledReason} />
          </div>
        </article>
      ) : (
        <section className="panel">
          <h2>The Chinese market</h2>
          {lastFailed && (
            <p className="banner warn">
              <b>The last China research didn&apos;t finish.</b> {lastFailed.error}
            </p>
          )}
          <p className="muted">
            The China research runs once a week, right after the weekly review: the market, what Chinese players reward and refund, the culture, genres that work in both China and the
            West, channels, events and pricing. It hasn&apos;t run yet; you can start it now.
          </p>
          <ChinaRunner running={running} label="Research the Chinese market" passcodeRequired={passcodeRequired} disabledReason={disabledReason} />
        </section>
      )}
      {r && lastFailed && (
        <p className="banner warn">
          <b>The latest refresh didn&apos;t finish</b> (showing the one before). {lastFailed.error}
        </p>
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
                  <span className="tile-value num">{pct(supportPct(m.support.top)!)}</span>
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
          <p className="muted">The Chinese numbers come with each daily report from now on (Simplified Chinese reviews, language support and Chinese store prices for the games in the store lists). They&apos;ll show here after the next one.</p>
        )}
      </section>

      {r && (
        <>
          <div className="grid-2 lp-two">
            <section className="panel" id="likes">
              <h2>What they reward</h2>
              <ul className="cn-list">
                {r.likes.map((l, i) => (
                  <li key={i}>
                    <h3>
                      <Kind k={l.kind} /> {l.title} <Cites ids={l.sources} sources={r.sources} />
                    </h3>
                    <p>{l.detail}</p>
                    {l.examples.length > 0 && <p className="muted small">e.g. {l.examples.join(", ")}</p>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel" id="refunds">
              <h2>What gets refunded or reviewed badly</h2>
              <ul className="cn-list">
                {r.refunds.map((x, i) => (
                  <li key={i}>
                    <h3>
                      <Kind k={x.kind} /> {x.trigger} <Cites ids={x.sources} sources={r.sources} />
                    </h3>
                    <p>{x.detail}</p>
                    {x.avoid && (
                      <p className="cn-avoid">
                        <b>Avoid it:</b> {x.avoid}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {r.blend.length > 0 && (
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
                      .sort((a, b) => score(b) - score(a))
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
                  <ol className="cn-mix">
                    {r.mix.map((x, i) => (
                      <li key={i}>
                        <b>{x.title}</b> <span>{x.detail}</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </section>
          )}

          <div className="grid-2 lp-two">
            {r.vibe.length > 0 && (
              <section className="panel" id="vibe">
                <h2>The player culture</h2>
                <ul className="cn-list">
                  {r.vibe.map((v, i) => (
                    <li key={i}>
                      <h3>
                        <Kind k={v.kind} /> {v.title} <Cites ids={v.sources} sources={r.sources} />
                      </h3>
                      <p>{v.detail}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="panel" id="pricing">
              <h2>Pricing</h2>
              {r.pricing.advice && (
                <p>
                  <Kind k={r.pricing.kind} /> {r.pricing.advice} <Cites ids={r.pricing.sources} sources={r.sources} />
                </p>
              )}
              {r.localization.length > 0 && (
                <>
                  <h3 className="glance-h cn-sub">Simplified Chinese checklist</h3>
                  <ul className="cn-check">
                    {r.localization.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          {r.channels.length > 0 && (
            <section className="panel" id="channels">
              <h2>Where to reach them</h2>
              <div className="cn-channels">
                {r.channels.map((c, i) => (
                  <article key={i} className="card">
                    <h3>{c.name}</h3>
                    <p>{c.what}</p>
                    <p className="muted small">
                      <b>How:</b> {c.how}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          )}

          {r.events.some((e) => (e.endDate ?? e.date) >= new Date().toISOString().slice(0, 10)) && (
            <section className="panel" id="events">
              <h2>Coming up for Chinese players</h2>
              <EventsStrip events={r.events} weeks={16} />
            </section>
          )}

          {r.sources.length > 0 && (
            <section className="panel" id="sources">
              <h2>Sources</h2>
              <ol className="sources">
                {r.sources.map((s, i) => (
                  <li key={i}>
                    <a href={s.url} target="_blank" rel="noreferrer">
                      {s.title}
                    </a>
                    <span className="host">{hostOf(s.url)}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </main>
  );
}

const RANK: Record<Level, number> = { strong: 2, good: 1, weak: 0 };
const score = (b: { china: Level; west: Level }) => RANK[b.china] + RANK[b.west];
