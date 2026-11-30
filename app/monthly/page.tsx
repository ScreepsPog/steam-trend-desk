import Link from "next/link";
import WatchStar from "@/components/WatchStar";
import { BoardMove, MomentumChart, MonthPicker, ReportSwitch, ShareDumbbell } from "@/components/WeeklyParts";
import { getArt, steamdbApp } from "@/lib/steam";
import { getWatchlist } from "@/lib/watchlist";
import { isMonthId, listMonths, monthEnd, monthLabel, monthStart, prevMonth, thisMonth, getMonth } from "@/lib/monthly";
import { weekOf } from "@/lib/weekly";
import { getReview } from "@/lib/weekly-review";
import "../launch/launch.css";
import "../weekly/weekly.css";
import "./monthly.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monthly results · Steam Trend Desk" };

/**
 * Month-over-month results (lib/monthly.ts): the weekly review's charts over a calendar month against
 * the month before, with the games' Steam art. Measured from saved daily reports only; no Claude call.
 */

const day = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
type Art = Record<number, { capsule?: string; header?: string }>;

function Thumb({ art, appid, name }: { art: Art; appid: number; name: string }) {
  const src = art[appid]?.capsule;
  return src ? <img className="mo-thumb" src={src} alt="" loading="lazy" title={name} /> : <span className="mo-thumb empty" aria-hidden />;
}

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const months = await listMonths();
  const current = thisMonth();
  // Default: the last finished month that has reports, else this month so far.
  const month = isMonthId(sp.month) ? sp.month : months.find((m) => m < current) ?? months[0] ?? current;
  const [stats, watch] = await Promise.all([getMonth(month), getWatchlist()]);
  const inProgress = month === current;
  const watchedTags = watch.filter((w) => w.type === "tag").map((w) => w.key);
  const watchedGames = new Set(watch.filter((w) => w.type === "game").map((w) => Number(w.key)));
  const art = await getArt([
    ...stats.topOfPeriod.map((g) => g.appid),
    ...stats.breakouts.map((b) => b.appid),
    ...stats.sellersIn.map((s) => s.appid),
    ...stats.sellersOut.map((s) => s.appid),
    ...stats.wishlist.map((w) => w.appid),
  ]).catch(() => ({}) as Art);
  const maxGain = Math.max(1, ...stats.breakouts.map((b) => b.perDay));
  const featured = stats.topOfPeriod.filter((g) => art[g.appid]?.header).slice(0, 6);
  const rest = stats.topOfPeriod.filter((g) => !featured.includes(g));

  // The weekly reviews written for weeks in this month.
  const weeks: string[] = [];
  for (let w = weekOf(monthStart(month)); w <= monthEnd(month); w = new Date(Date.parse(`${w}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)) weeks.push(w);
  const reviews = (await Promise.all(weeks.map((w) => getReview(w)))).filter((r) => r?.state === "done" && r.result);

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Monthly results</h1>
            <p className="muted">What moved over the month, compared with the month before.</p>
          </div>
        </div>
        <ReportSwitch active="monthly" />
      </header>

      <div className="wk-bar">
        <MonthPicker month={month} months={months} />
        <span className="muted small-note">
          {monthLabel(month)}
          {inProgress && " (so far)"} · {stats.days.length} daily report{stats.days.length === 1 ? "" : "s"} · compared with {stats.prevDays.length} from {monthLabel(prevMonth(month))}
        </span>
      </div>

      {stats.days.length === 0 ? (
        <section className="panel">
          <p className="muted">No daily reports in {monthLabel(month)} yet.</p>
        </section>
      ) : (
        <>
          {stats.topOfPeriod.length > 0 && (
            <section className="panel" id="games">
              <h2>The month&apos;s biggest games</h2>
              <p className="muted small">Weekly top sellers by how many days of the month they were on the list, from Valve&apos;s store data.</p>
              {featured.length > 0 && (
                <div className="mo-gallery">
                  {featured.map((g, i) => (
                    <a key={g.appid} className="mo-feature" href={steamdbApp(g.appid)} target="_blank" rel="noreferrer">
                      <img src={art[g.appid]!.header} alt={g.name} loading="lazy" />
                      <span className="mo-feature-rank num">{i + 1}</span>
                      <span className="mo-feature-text">
                        <b>{g.name}</b>
                        <span>
                          {g.days} day{g.days === 1 ? "" : "s"} on the list · best #{g.best}
                          {g.price ? ` · ${g.price}` : ""}
                        </span>
                      </span>
                    </a>
                  ))}
                </div>
              )}
              {rest.length > 0 && (
                <ol className="mo-list" start={featured.length + 1}>
                  {rest.map((g) => (
                    <li key={g.appid}>
                      <Thumb art={art} appid={g.appid} name={g.name} />
                      <a href={steamdbApp(g.appid)} target="_blank" rel="noreferrer">
                        {g.name}
                      </a>
                      <span className="muted small num">
                        {g.days} days · best #{g.best}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {stats.board.length > 0 && (
            <section className="panel" id="board">
              <h2>The board over two months</h2>
              <p className="muted small">Each square is one day&apos;s verdict; the right end is where the category finished the month.</p>
              <BoardMove
                rows={stats.board}
                days={stats.calendar.map((d) => day(d))}
                split={stats.split}
                labels={[monthLabel(prevMonth(month), true), monthLabel(month, true)]}
                steadyLabel="all month"
              />
            </section>
          )}

          <div className="grid-2 lp-two">
            <section className="panel" id="momentum">
              <h2>Momentum by tag</h2>
              <MomentumChart rows={stats.momentum} watched={watchedTags} period="month" />
            </section>
            <section className="panel" id="shares">
              <h2>Tag shares</h2>
              <ShareDumbbell rows={stats.shares} period="month" />
            </section>
          </div>

          <section className="panel" id="breakouts">
            <h2>Breakout radar</h2>
            <p className="muted small">Reviews gained per day over the month, from Valve&apos;s store data. A review is a rough sales signal.</p>
            {stats.breakouts.length ? (
              <ol className="wk-radar mo-radar">
                {stats.breakouts.map((b) => (
                  <li key={b.appid} title={`+${b.gained.toLocaleString("en-US")} reviews this month; ${b.reviews.toLocaleString("en-US")} total`}>
                    <Thumb art={art} appid={b.appid} name={b.name} />
                    <span className="wk-radar-name">
                      <a href={steamdbApp(b.appid)} target="_blank" rel="noreferrer">
                        {b.name}
                      </a>
                      {b.isNew && <span className="wk-new">new</span>}
                      <span className="muted wk-radar-tags">{b.tags.join(" · ")}</span>
                    </span>
                    <span className="wk-radar-track">
                      <span style={{ width: `${(b.perDay / maxGain) * 100}%` }} />
                    </span>
                    <span className="num wk-radar-val">
                      {Math.round(b.perDay).toLocaleString("en-US")}/day
                      <span className="muted"> +{b.gained.toLocaleString("en-US")}</span>
                    </span>
                    <WatchStar type="game" label={b.name} appid={b.appid} watched={watchedGames.has(b.appid)} />
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">Not enough store data across the month yet.</p>
            )}
          </section>

          <div className="grid-2 lp-two">
            <section className="panel" id="sellers">
              <h2>Weekly top sellers</h2>
              <p className="muted small">End of {monthLabel(month, true)} against the end of {monthLabel(prevMonth(month), true)}.</p>
              {stats.sellersIn.length || stats.sellersOut.length ? (
                <div className="wk-inout">
                  <div>
                    <h3 className="glance-h">Came in</h3>
                    <ul className="mo-rows">
                      {stats.sellersIn.map((s) => (
                        <li key={s.appid}>
                          <Thumb art={art} appid={s.appid} name={s.name} />
                          <span className="num muted">#{s.after}</span>
                          <a href={steamdbApp(s.appid)} target="_blank" rel="noreferrer">
                            {s.name}
                          </a>
                        </li>
                      ))}
                      {!stats.sellersIn.length && <li className="muted">None</li>}
                    </ul>
                  </div>
                  <div>
                    <h3 className="glance-h">Dropped out</h3>
                    <ul className="mo-rows">
                      {stats.sellersOut.map((s) => (
                        <li key={s.appid}>
                          <Thumb art={art} appid={s.appid} name={s.name} />
                          <span className="num muted">was #{s.before}</span>
                          <a href={steamdbApp(s.appid)} target="_blank" rel="noreferrer">
                            {s.name}
                          </a>
                        </li>
                      ))}
                      {!stats.sellersOut.length && <li className="muted">None</li>}
                    </ul>
                  </div>
                </div>
              ) : (
                <p className="muted">No change, or not enough data for both months.</p>
              )}
            </section>
            <section className="panel" id="wishlist">
              <h2>Most-wishlisted upcoming indies</h2>
              {stats.wishlist.length ? (
                <ul className="wk-ranks mo-ranks">
                  {stats.wishlist.map((m) => {
                    const up = m.before && m.after ? m.after < m.before : !m.before;
                    return (
                      <li key={m.appid}>
                        <span className={`wk-dir ${!m.after ? "down" : m.before === m.after ? "same" : up ? "up" : "down"}`} aria-hidden>
                          {!m.after ? "▼" : m.before === m.after ? "■" : up ? "▲" : "▼"}
                        </span>
                        <Thumb art={art} appid={m.appid} name={m.name} />
                        <a href={steamdbApp(m.appid)} target="_blank" rel="noreferrer">
                          {m.name}
                        </a>
                        <span className="num muted">
                          {m.before ? `#${m.before}` : "new"} → {m.after ? `#${m.after}` : "off the list"}
                        </span>
                        <WatchStar type="game" label={m.name} appid={m.appid} watched={watchedGames.has(m.appid)} />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">No wishlist chart data for both months yet.</p>
              )}
            </section>
          </div>

          <div className="grid-2 lp-two">
            <section className="panel" id="weeks">
              <h2>The weeks of {monthLabel(month, true)}</h2>
              {reviews.length ? (
                <ul className="mo-weeks">
                  {reviews.map((r) => (
                    <li key={r!.week}>
                      <Link href={`/weekly?week=${r!.week}`} className="small-note">
                        Week of {day(r!.week)}
                      </Link>
                      <p>{r!.result!.headline}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No weekly reviews were written for weeks in this month.</p>
              )}
            </section>
            <section className="panel" id="calls">
              <h2>How the calls are holding up</h2>
              <p className="wk-record">
                <span className="tile-value num">
                  {stats.record.held} of {stats.record.judged}
                </span>{" "}
                <span className="muted">verdict calls held up by the end of the month (judged 30 days after each call, on Valve&apos;s data).</span>
              </p>
              <Link href="/trends#record" className="small-note">
                The full track record →
              </Link>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
