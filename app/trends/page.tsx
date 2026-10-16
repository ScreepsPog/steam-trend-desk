import Link from "next/link";
import Hl from "@/components/Hl";
import { MixChart, StepChart } from "@/components/TrendCharts";
import { Spark } from "@/components/Trends";
import { shortDay } from "@/lib/format";
import { steamdbApp, steamdbSearch } from "@/lib/steam";
import { getTrackRecord, HORIZON_DAYS, type TrackRecord } from "@/lib/track-record";
import { getTrendHistory, parseRange, RANGES, VERDICTS, type CategoryHistory, type TrendEvent, type TrendRange } from "@/lib/trends";
import type { Verdict } from "@/lib/types";
import "./trends.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trends · Steam Trend Desk" };

/** Long-range trends: board mix, per-category verdict history, a change log and tag shares. Reads saved reports only. */

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const RANGE_LABEL = (r: TrendRange) => (r === "all" ? "All" : `${r} days`);
const slug = (s: string) => s.trim().toLowerCase();

function href(range: TrendRange, cat?: string) {
  const q = new URLSearchParams();
  if (range !== 30) q.set("range", String(range));
  if (cat) q.set("cat", cat);
  const s = q.toString();
  return s ? `/trends?${s}#detail` : "/trends";
}

function Pill({ v }: { v: Verdict }) {
  return <span className={`vpill v-${v}`}>{LABEL[v]}</span>;
}

function EventLine({ e, range }: { e: TrendEvent; range: TrendRange }) {
  const name = (
    <Link href={href(range, e.name)} className="ev-name">
      {e.name}
    </Link>
  );
  if (e.kind === "move") {
    return (
      <>
        <span className={`ev-dir ${e.dir}`} aria-label={e.dir === "up" ? "Better bet" : "Worse bet"}>
          {e.dir === "up" ? "▲" : "▼"}
        </span>
        {name}
        <span className="ev-pills">
          <Pill v={e.from!} /> → <Pill v={e.to!} />
        </span>
      </>
    );
  }
  return (
    <>
      <span className="ev-dir" aria-hidden>
        {e.kind === "added" ? "+" : "−"}
      </span>
      {name}
      <span className="ev-pills">
        {e.kind === "added" ? (
          <>
            joined the board as <Pill v={e.to!} />
          </>
        ) : (
          <>
            left the board (was <Pill v={e.from!} />)
          </>
        )}
      </span>
    </>
  );
}

/** What the report before a move said would change the verdict: was the move the one it predicted? */
function Expected({ text }: { text: string }) {
  return (
    <p className="ev-expected">
      <span>Flagged beforehand:</span> {text}
    </p>
  );
}

function Detail({ c, days, range, events }: { c: CategoryHistory; days: string[]; range: TrendRange; events: TrendEvent[] }) {
  const now = c.cells[c.cells.length - 1];
  const onDays = VERDICTS.reduce((s, v) => s + c.daysAt[v], 0);
  const mine = events.filter((e) => e.name === c.name);
  const lc = c.latest;
  return (
    <section className={`panel tr-detail${now ? ` v-${now}` : ""}`} id="detail">
      <div className="tr-detail-head">
        <div>
          <p className="eyebrow">Category history</p>
          <h2>{c.name}</h2>
        </div>
        <Link href={href(range)} className="link-close" aria-label="Close category history">
          ✕ Close
        </Link>
      </div>

      <div className="tiles tr-tiles">
        <div className="tile">
          <span className="tile-label">Today</span>
          <span className="tile-value">{now ? LABEL[now] : "Off the board"}</span>
          <span className="tile-sub">{now ? `${c.streak} report day${c.streak === 1 ? "" : "s"} in a row` : c.latestDay ? `Last seen ${shortDay(c.latestDay)}` : ""}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Changes</span>
          <span className="tile-value num">{c.changes}</span>
          <span className="tile-sub">verdict changes in this range</span>
        </div>
        <div className="tile">
          <span className="tile-label">Direction</span>
          <span className={`tile-value ${c.net > 0 ? "up" : c.net < 0 ? "down" : ""}`}>{c.net > 0 ? "▲ Better" : c.net < 0 ? "▼ Worse" : "■ Same"}</span>
          <span className="tile-sub">first day vs last day on the board</span>
        </div>
        <div className="tile">
          <span className="tile-label">Time at each verdict</span>
          <span className="tr-split" aria-label={VERDICTS.map((v) => `${LABEL[v]} ${c.daysAt[v]} days`).join(", ")}>
            {VERDICTS.filter((v) => c.daysAt[v]).map((v) => (
              <span key={v} className={`v-${v}`} style={{ flex: c.daysAt[v] }} title={`${LABEL[v]}: ${c.daysAt[v]} of ${onDays} days`} />
            ))}
          </span>
          <span className="tile-sub">
            {VERDICTS.filter((v) => c.daysAt[v])
              .map((v) => `${LABEL[v]} ${Math.round((c.daysAt[v] / Math.max(onDays, 1)) * 100)}%`)
              .join(" · ")}
          </span>
        </div>
      </div>

      <h3 className="glance-h">Verdict by day</h3>
      <StepChart days={days} cells={c.cells} name={c.name} />

      <div className="grid-2 tr-detail-cols">
        <div>
          {lc && (
            <>
              <h3 className="glance-h">As of {c.latestDay ? shortDay(c.latestDay) : "the latest report"}</h3>
              <p className="tr-pitch">
                <Hl text={lc.pitch} />
              </p>
              <dl className="tr-facts">
                {lc.odds && (
                  <>
                    <dt>Odds / demand</dt>
                    <dd>
                      <Hl text={lc.odds} />
                    </dd>
                  </>
                )}
                {lc.winningHook && (
                  <>
                    <dt>Winning hook</dt>
                    <dd>{lc.winningHook}</dd>
                  </>
                )}
                {lc.risks && (
                  <>
                    <dt>Risks</dt>
                    <dd>{lc.risks}</dd>
                  </>
                )}
                {lc.engineFit && (
                  <>
                    <dt>Engine fit</dt>
                    <dd>{lc.engineFit}</dd>
                  </>
                )}
                {lc.flipIf && (
                  <>
                    <dt>Would change if</dt>
                    <dd>{lc.flipIf}</dd>
                  </>
                )}
                {lc.confidence && (
                  <>
                    <dt>Confidence</dt>
                    <dd className="cap">{lc.confidence}</dd>
                  </>
                )}
              </dl>
              {lc.examples && lc.examples.length > 0 && (
                <p className="tr-ex">
                  {lc.examples.map((e) => (
                    <a key={e.name} href={e.appid ? steamdbApp(e.appid) : steamdbSearch(e.name)} target="_blank" rel="noreferrer">
                      {e.name}
                    </a>
                  ))}
                </p>
              )}
            </>
          )}
        </div>
        <div>
          {(c.prices.length > 0 || c.scopes.length > 0) && (
            <>
              <h3 className="glance-h">Price band and scope over time</h3>
              <ul className="tr-hist">
                {c.prices.map((p, i) => (
                  <li key={`p${i}`}>
                    <span className="muted num">{shortDay(p.since)}</span> Price <b className="num">{p.value}</b>
                  </li>
                ))}
                {c.scopes.map((p, i) => (
                  <li key={`s${i}`}>
                    <span className="muted num">{shortDay(p.since)}</span> Scope <b>{p.value}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3 className="glance-h">Changes</h3>
          {mine.length ? (
            <ul className="events">
              {mine.map((e, i) => (
                <li key={i}>
                  <span className="ev-day num">{shortDay(e.day)}</span>
                  <EventLine e={e} range={range} />
                  {e.expected && <Expected text={e.expected} />}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No verdict changes in this range.</p>
          )}
        </div>
      </div>
    </section>
  );
}

const fmtRatio = (r: number) => `${r.toFixed(1)}×`;

/** How past calls held up against the games released after them (lib/track-record.ts). */
function TrackRecordPanel({ t, range }: { t: TrackRecord; range: TrendRange }) {
  const judged = t.results.length;
  return (
    <section className="panel tr-record" id="record">
      <h2>How the calls held up</h2>
      <p className="muted small">
        <span className="kind kind-data">Measured</span> Each verdict is checked {t.horizonDays} days after it was given, against the new indie releases that came
        out after it (Valve review pace). A Build or Consider call holds up when releases with the category&apos;s Steam tags beat the median new release;
        Careful or Avoid when they trail it.
      </p>
      {!judged ? (
        <p className="trends-wait">
          No call is old enough to check yet{t.pending ? ` (${t.pending} waiting)` : ""}.
          {t.nextDue ? ` The first can be checked around ${shortDay(t.nextDue)}.` : ` Checks start ${HORIZON_DAYS} days after the first report with Steam data.`}
        </p>
      ) : (
        <>
          <div className="tiles">
            <div className="tile">
              <span className="tile-label">Held up</span>
              <span className="tile-value num">
                {t.held} of {judged}
              </span>
              <span className="tile-sub">{Math.round((t.held / judged) * 100)}% of checked calls</span>
            </div>
            {VERDICTS.filter((v) => t.byVerdict[v].calls).map((v) => (
              <div className="tile" key={v}>
                <span className="tile-label">
                  <Pill v={v} /> calls
                </span>
                <span className="tile-value num">{fmtRatio(t.byVerdict[v].medianRatio)}</span>
                <span className="tile-sub">
                  median vs new releases · {t.byVerdict[v].held}/{t.byVerdict[v].calls} held
                </span>
              </div>
            ))}
          </div>
          <ul className="events tr-calls">
            {t.results.slice(0, 20).map((r, i) => (
              <li key={i}>
                <span className="ev-day num">{shortDay(r.day)}</span>
                <span className={`ev-dir ${r.held ? "up" : "down"}`} aria-label={r.held ? "Held up" : "Missed"}>
                  {r.held ? "✓" : "✗"}
                </span>
                <Link href={href(range, r.name)} className="ev-name">
                  {r.name}
                </Link>
                <span className="ev-pills">
                  <Pill v={r.verdict} />{" "}
                  {r.n ? (
                    <>
                      went on to <b className="num">{fmtRatio(r.ratio)}</b> ({r.n} of {r.pool} releases)
                    </>
                  ) : (
                    <>none of the {r.pool} new releases after it carried these tags</>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {(t.pending > 0 || t.unjudged > 0) && judged > 0 && (
        <p className="muted tiny">
          {t.pending > 0 && `${t.pending} newer call${t.pending === 1 ? " is" : "s are"} still inside ${t.horizonDays} days. `}
          {t.unjudged > 0 && `${t.unjudged} couldn't be checked (no matching tags, or too few releases in their window).`}
        </p>
      )}
    </section>
  );
}

export default async function TrendsPage({ searchParams }: { searchParams: Promise<{ range?: string; cat?: string }> }) {
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const [t, record] = await Promise.all([getTrendHistory(range), getTrackRecord(new Date().toISOString()).catch(() => null)]);
  const { days, categories, events } = t;
  const selected = sp.cat ? categories.find((c) => slug(c.name) === slug(sp.cat!)) : undefined;
  const enough = days.length >= 2;

  const moves = events.filter((e) => e.kind === "move");
  const busiest = [...categories].sort((a, b) => b.changes - a.changes)[0];
  const riser = [...categories].sort((a, b) => b.net - a.net)[0];
  const faller = [...categories].sort((a, b) => a.net - b.net)[0];
  const current = categories.filter((c) => c.cells[c.cells.length - 1]);
  const gone = categories.filter((c) => !c.cells[c.cells.length - 1]);

  const Row = ({ c }: { c: CategoryHistory }) => {
    const now = c.cells[c.cells.length - 1];
    return (
      <li className={selected?.name === c.name ? "tl-row on" : "tl-row"}>
        <Link href={href(range, c.name)} className="tl-name" title={`${c.name}: open its history`}>
          {c.name}
        </Link>
        <span className="tl-changes num" title="Verdict changes in this range">
          {c.changes ? `${c.changes}×` : "—"}
        </span>
        <span className="tl-now">{now ? <Pill v={now} /> : <span className="muted small-note">off</span>}</span>
        <span className="tl-cells" style={{ ["--cols" as string]: days.length }}>
          {c.cells.map((v, i) => (
            <span key={i} className={v ? `vtl-cell v-${v}` : "vtl-cell none"} title={`${shortDay(days[i])}: ${v ? LABEL[v] : "not on the board"}`} />
          ))}
        </span>
      </li>
    );
  };

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Trends over time</h1>
            <p className="muted">How the category board and Steam&apos;s new indie hits have moved, one report per day.</p>
          </div>
        </div>
        <Link className="nav-link" href="/">← Back to the report</Link>
      </header>

      <div className="tr-bar">
        <nav className="chips" aria-label="Time range">
          {RANGES.map((r) => (
            <Link key={String(r)} href={href(r, selected?.name).replace("#detail", "")} className={r === range ? "chip on" : "chip"} aria-current={r === range ? "page" : undefined}>
              {RANGE_LABEL(r)}
            </Link>
          ))}
        </nav>
        <span className="muted small-note">
          {days.length} report day{days.length === 1 ? "" : "s"}
          {days.length > 1 && ` · ${shortDay(days[0])} – ${shortDay(days[days.length - 1])}`}
          {range !== "all" && t.totalDays > days.length && ` · ${t.totalDays} saved in all`}
          {" · "}costs nothing: built from saved reports
        </span>
        {days.length > 0 && (
          <span className="tr-csv">
            Download CSV:{" "}
            <a href={`/api/trends/csv?range=${range}&kind=verdicts`} download>
              verdicts
            </a>
            {t.tagRows.length > 0 && (
              <>
                {" · "}
                <a href={`/api/trends/csv?range=${range}&kind=tags`} download>
                  tag shares
                </a>
              </>
            )}
          </span>
        )}
      </div>

      {!enough ? (
        <section className="panel">
          <p className="trends-wait">
            Trends fill in as daily reports build up. There {days.length === 1 ? "is 1 day" : `are ${days.length} days`} of reports so far; check back after
            the next 6 AM run.
          </p>
        </section>
      ) : (
        <>
          <div className="tiles tr-summary">
            <div className="tile">
              <span className="tile-label">Verdict changes</span>
              <span className="tile-value num">{moves.length}</span>
              <span className="tile-sub">
                {moves.filter((m) => m.dir === "up").length} better · {moves.filter((m) => m.dir === "down").length} worse
              </span>
            </div>
            <div className="tile">
              <span className="tile-label">Most changeable</span>
              <span className="tile-value tile-name">{busiest?.changes ? <Link href={href(range, busiest.name)}>{busiest.name}</Link> : "Nothing moved"}</span>
              <span className="tile-sub">{busiest?.changes ? `${busiest.changes} changes` : "every verdict held"}</span>
            </div>
            <div className="tile">
              <span className="tile-label">Biggest riser</span>
              <span className="tile-value tile-name">{riser && riser.net > 0 ? <Link href={href(range, riser.name)}>{riser.name}</Link> : "None"}</span>
              <span className="tile-sub">{riser && riser.net > 0 ? `▲ ${riser.net} step${riser.net === 1 ? "" : "s"} toward Build` : "no category improved"}</span>
            </div>
            <div className="tile">
              <span className="tile-label">Biggest faller</span>
              <span className="tile-value tile-name">{faller && faller.net < 0 ? <Link href={href(range, faller.name)}>{faller.name}</Link> : "None"}</span>
              <span className="tile-sub">{faller && faller.net < 0 ? `▼ ${-faller.net} step${faller.net === -1 ? "" : "s"} toward Avoid` : "no category got worse"}</span>
            </div>
          </div>

          {selected && <Detail c={selected} days={days} range={range} events={events} />}

          {record && <TrackRecordPanel t={record} range={range} />}

          <section className="panel">
            <h2>Category verdicts, day by day</h2>
            <p className="muted small">Pick a category for its full history. Today&apos;s board first, best bet first; categories that dropped off are listed after.</p>
            <ul className="tl">
              <li className="tl-axis" aria-hidden>
                <span />
                <span className="tl-days">
                  <span>{shortDay(days[0])}</span>
                  <span>{shortDay(days[days.length - 1])}</span>
                </span>
                <span>Moves</span>
                <span>Today</span>
              </li>
              {current.map((c) => (
                <Row key={c.name} c={c} />
              ))}
              {gone.length > 0 && (
                <li className="tl-sep" aria-hidden>
                  No longer on the board
                </li>
              )}
              {gone.map((c) => (
                <Row key={c.name} c={c} />
              ))}
            </ul>
            <ul className="vlegend">
              {VERDICTS.map((v) => (
                <li key={v} className={`v-${v}`}>
                  <i aria-hidden /> {LABEL[v]}
                </li>
              ))}
              <li className="none-key">
                <i aria-hidden /> Not on the board
              </li>
            </ul>
          </section>

          <section className="panel">
            <h2>Board mix</h2>
            <p className="muted small">How many categories sat at each verdict on each day. More green at the bottom means more good bets for a small team.</p>
            <ul className="vlegend tr-legend">
              {VERDICTS.map((v) => (
                <li key={v} className={`v-${v}`}>
                  <i aria-hidden /> {LABEL[v]}
                </li>
              ))}
            </ul>
            <MixChart days={days} mix={t.mix} />
          </section>

          <div className="grid-2">
            <section className="panel">
              <h2>Change log</h2>
              <p className="muted small">Every verdict change, newest first.</p>
              {events.length ? (
                <ul className="events">
                  {events.slice(0, 60).map((e, i) => (
                    <li key={i}>
                      <span className="ev-day num">{shortDay(e.day)}</span>
                      <EventLine e={e} range={range} />
                      {e.expected && <Expected text={e.expected} />}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No changes in this range: every category kept its verdict.</p>
              )}
              {events.length > 60 && <p className="muted tiny">Showing the latest 60 of {events.length}.</p>}
            </section>

            <section className="panel">
              <h2>Tags among new indie hits</h2>
              <p className="muted small">Share of each day&apos;s popular indie releases (last 90 days, from Steam) carrying the tag. Change is in percentage points.</p>
              {t.marketDays < 2 ? (
                <p className="trends-wait">Tag trends start once two days have saved Steam data ({t.marketDays} so far).</p>
              ) : (
                <ul className="sparks tr-sparks">
                  {t.tagRows.map((r) => {
                    const known = r.shares.filter((v): v is number => v != null);
                    const now = known[known.length - 1] ?? 0;
                    const delta = now - (known[0] ?? now);
                    return (
                      <li key={r.tag}>
                        <span className="spark-name">{r.tag}</span>
                        <Spark row={r} days={days} />
                        <span className="num spark-now">{now}%</span>
                        <span className={`num spark-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>
                          {delta > 0 ? `▲ ${delta}` : delta < 0 ? `▼ ${-delta}` : "■ 0"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}
