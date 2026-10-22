import Link from "next/link";
import EventsStrip from "@/components/EventsStrip";
import WatchStar from "@/components/WatchStar";
import { BoardMove, MomentumChart, ReportSwitch, ReviewRunner, ShareDumbbell, WeekPicker } from "@/components/WeeklyParts";
import { checkClaude } from "@/lib/claude";
import { hostOf } from "@/lib/format";
import { steamdbApp } from "@/lib/steam";
import { getWatchlist } from "@/lib/watchlist";
import { getWeek, isWeekId, listWeeks, prevWeek, thisWeek, weekEnd } from "@/lib/weekly";
import { FULL_WEEK, getReview, MIN_DAYS, planCheckins, reviewBusy, watchMoves, type WeeklyResult } from "@/lib/weekly-review";
import "../launch/launch.css";
import "./weekly.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Weekly review · Steam Trend Desk" };

const day = (d: string, year = false) => new Date(Date.parse(`${d}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const STATUS = { ahead: { label: "Ahead", cls: "v-build" }, "on-track": { label: "On track", cls: "v-consider" }, behind: { label: "Behind", cls: "v-careful" } } as const;

function Cites({ ids, sources }: { ids?: number[]; sources: WeeklyResult["sources"] }) {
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

export default async function WeeklyPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const sp = await searchParams;
  const weeks = await listWeeks();
  const current = thisWeek();
  // Default: the last finished week that has reports, else this week so far.
  const week = isWeekId(sp.week) ? sp.week : weeks.find((w) => w < current) ?? weeks[0] ?? current;
  const [stats, review, watch, plans, claude] = await Promise.all([getWeek(week), getReview(week), getWatchlist(), planCheckins(week), checkClaude()]);
  const moves = watchMoves(watch, stats);
  const r = review?.state === "done" ? review.result : undefined;
  const inProgress = week === current;
  const watchedTags = watch.filter((w) => w.type === "tag").map((w) => w.key);
  const watchedGames = new Set(watch.filter((w) => w.type === "game").map((w) => Number(w.key)));
  const days14 = Array.from({ length: 14 }, (_, i) => addDays(prevWeek(week), i));
  const maxGain = Math.max(1, ...stats.breakouts.map((b) => b.perDay));

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Weekly review</h1>
            <p className="muted">What moved over the week, compared with the week before.</p>
          </div>
        </div>
        <ReportSwitch active="weekly" />
      </header>

      <div className="wk-bar">
        <WeekPicker week={week} weeks={weeks} />
        <span className="muted small-note">
          {day(week)} – {day(weekEnd(week), true)}
          {inProgress && " (so far)"} · {stats.days.length} of 7 daily reports · compared with {stats.prevDays.length} from the week of {day(prevWeek(week))}
        </span>
      </div>

      {r ? (
        <article className="panel lp-hero" id="week">
          <p className="eyebrow">Week in review</p>
          <p className="headline">{r.headline}</p>
          <p className="lp-summary">{r.summary}</p>
          {r.shifts.length > 0 && (
            <ol className="wk-shifts">
              {r.shifts.map((s, i) => (
                <li key={i}>
                  <h3>
                    <span className={`kind kind-${s.kind}`}>{s.kind === "data" ? "Data" : "Opinion"}</span> {s.title}
                  </h3>
                  <p>
                    {s.evidence} <Cites ids={s.sources} sources={r.sources} />
                  </p>
                  <p className="wk-meaning">
                    <b>For you:</b> {s.meaning}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </article>
      ) : (
        <section className="panel">
          <h2>Week in review</h2>
          {review?.state === "running" || reviewBusy() ? (
            <p className="muted">The review for this week is being written.</p>
          ) : review?.state === "failed" ? (
            <p className="banner warn">
              <b>The review didn&apos;t finish.</b> {review.error}
            </p>
          ) : stats.days.length < MIN_DAYS ? (
            <p className="muted">
              A written review needs at least {MIN_DAYS} daily reports in the week; this one has {stats.days.length}. The numbers below are measured from what there is.
            </p>
          ) : (
            <p className="muted">
              {stats.days.length >= FULL_WEEK
                ? "All 7 daily reports are in. The review is written automatically after the daily report; you can also write it now."
                : `${stats.days.length} of 7 daily reports so far. The review is written automatically once all 7 are in${inProgress ? "" : " (this week has fewer, so it won't be)"}; you can write one now from what there is.`}
            </p>
          )}
          {stats.days.length >= MIN_DAYS && (
            <ReviewRunner
              week={week}
              running={review?.state === "running"}
              label={review?.state === "failed" ? "Try again" : inProgress ? "Write a review of the week so far" : "Write this week's review"}
              passcodeRequired={Boolean(process.env.UPDATE_PASSCODE)}
              disabledReason={claude.ok ? undefined : claude.message}
            />
          )}
        </section>
      )}

      <div className="grid-2 lp-two">
        <section className="panel" id="follow">
          <h2>What you follow</h2>
          {moves.length ? (
            <ul className="wk-follow">
              {moves.map((m) => {
                const note = r?.watchlist.find((w) => w.item.toLowerCase().includes(m.item.label.toLowerCase()) || m.item.label.toLowerCase().includes(w.item.toLowerCase()));
                return (
                  <li key={`${m.item.type}:${m.item.key}`}>
                    <span className={`wk-dir ${m.dir}`} aria-hidden>
                      {m.dir === "up" ? "▲" : m.dir === "down" ? "▼" : m.dir === "same" ? "■" : "·"}
                    </span>
                    <div>
                      <b>
                        {m.item.type === "game" && m.item.appid ? (
                          <a href={steamdbApp(m.item.appid)} target="_blank" rel="noreferrer">
                            {m.item.label}
                          </a>
                        ) : (
                          m.item.label
                        )}
                      </b>{" "}
                      <span className="ev-kind">{m.item.type}</span>
                      <p className="muted">{m.text}</p>
                      {note && <p className="wk-note">{note.note}</p>}
                    </div>
                    <WatchStar type={m.item.type} label={m.item.label} appid={m.item.appid} watched />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">
              Nothing followed yet. Star a category on the <Link href="/#board">report&apos;s board</Link>, or a tag or game below; the weekly review then starts with how they moved.
            </p>
          )}
        </section>

        <section className="panel" id="plans">
          <h2>Launch plan check-in</h2>
          {plans.length ? (
            <ul className="wk-plans">
              {plans.map((p) => {
                const rp = r?.plans.find((x) => x.planId === p.id);
                return (
                  <li key={p.id}>
                    <div className="wk-plan-head">
                      <Link href={`/launch?id=${p.id}`}>{p.title}</Link>
                      {rp && <span className={`vpill ${STATUS[rp.status].cls}`}>{STATUS[rp.status].label}</span>}
                    </div>
                    <div className="lp-bar" role="img" aria-label={`${p.doneDue} of ${p.due} steps due by the end of the week are done`}>
                      <span style={{ width: `${p.due ? (p.doneDue / p.due) * 100 : 100}%` }} />
                    </div>
                    <p className="muted small-note">
                      {p.doneDue} of {p.due} steps due by {day(weekEnd(week))} done · {p.nextWeek} next week · {p.total} in the plan
                    </p>
                    {p.overdue.length > 0 && <p className="wk-note">Still open: {p.overdue.slice(0, 3).join("; ")}{p.overdue.length > 3 ? "…" : ""}</p>}
                    {rp?.note && <p>{rp.note}</p>}
                    {rp && rp.adjust.length > 0 && (
                      <ul className="idea-list">
                        {rp.adjust.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">
              No launch plans yet. <Link href="/launch">Make one</Link> and the weekly review checks its progress.
            </p>
          )}
        </section>
      </div>

      {stats.board.length > 0 && (
        <section className="panel" id="board">
          <h2>The board over two weeks</h2>
          <p className="muted small">Each square is one day&apos;s verdict; the right end is where the category finished the week.</p>
          <BoardMove rows={stats.board} days={days14.map((d) => day(d))} />
        </section>
      )}

      <div className="grid-2 lp-two">
        <section className="panel" id="momentum">
          <h2>Momentum by tag</h2>
          <MomentumChart rows={stats.momentum} watched={watchedTags} />
          {stats.momentum.length > 0 && (
            <p className="wk-follow-tags">
              Follow a tag:{" "}
              {[...new Set([...stats.momentum.slice(0, 4), ...stats.momentum.slice(-4)].map((m) => m.tag))].map((t) => (
                <span key={t} className="wk-tag">
                  {t} <WatchStar type="tag" label={t} watched={watchedTags.includes(t.toLowerCase())} />
                </span>
              ))}
            </p>
          )}
        </section>
        <section className="panel" id="shares">
          <h2>Tag shares</h2>
          <ShareDumbbell rows={stats.shares} />
        </section>
      </div>

      <section className="panel" id="breakouts">
        <h2>Breakout radar</h2>
        <p className="muted small">Reviews gained per day during the week, from Valve&apos;s store data. A review is a rough sales signal.</p>
        {stats.breakouts.length ? (
          <ol className="wk-radar">
            {stats.breakouts.map((b) => (
              <li key={b.appid} title={`+${b.gained.toLocaleString("en-US")} reviews this week; ${b.reviews.toLocaleString("en-US")} total`}>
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
          <p className="muted">Not enough store data across the week yet.</p>
        )}
      </section>

      <div className="grid-2 lp-two">
        <section className="panel" id="sellers">
          <h2>Weekly top sellers</h2>
          {stats.sellersIn.length || stats.sellersOut.length ? (
            <div className="wk-inout">
              <div>
                <h3 className="glance-h">Came in</h3>
                <ul>
                  {stats.sellersIn.map((s) => (
                    <li key={s.appid}>
                      <span className="num muted">#{s.after}</span>{" "}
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
                <ul>
                  {stats.sellersOut.map((s) => (
                    <li key={s.appid}>
                      <span className="num muted">was #{s.before}</span>{" "}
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
            <p className="muted">No change, or not enough data for both weeks.</p>
          )}
        </section>
        <section className="panel" id="wishlist">
          <h2>Most-wishlisted upcoming indies</h2>
          {stats.wishlist.length ? (
            <ul className="wk-ranks">
              {stats.wishlist.map((m) => {
                const up = m.before && m.after ? m.after < m.before : !m.before;
                return (
                  <li key={m.appid}>
                    <span className={`wk-dir ${!m.after ? "down" : m.before === m.after ? "same" : up ? "up" : "down"}`} aria-hidden>
                      {!m.after ? "▼" : m.before === m.after ? "■" : up ? "▲" : "▼"}
                    </span>
                    <a href={steamdbApp(m.appid)} target="_blank" rel="noreferrer">
                      {m.name}
                    </a>
                    <span className="num muted">{m.before ? `#${m.before}` : "new"} → {m.after ? `#${m.after}` : "off the list"}</span>
                    <WatchStar type="game" label={m.name} appid={m.appid} watched={watchedGames.has(m.appid)} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No wishlist chart data for both weeks yet.</p>
          )}
        </section>
      </div>

      <div className="grid-2 lp-two">
        <section className="panel" id="calls">
          <h2>How the calls are holding up</h2>
          <p className="wk-record">
            <span className="tile-value num">
              {stats.record.held} of {stats.record.judged}
            </span>{" "}
            <span className="muted">checked calls held up so far</span>
          </p>
          {r?.calls && <p>{r.calls}</p>}
          <p className="small-note">
            <Link href="/trends#record">See every checked call</Link>
          </p>
        </section>
        {r && r.nextWeek.length > 0 && (
          <section className="panel" id="next">
            <h2>Watch next week</h2>
            <ul className="idea-list">
              {r.nextWeek.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {r && r.events.length > 0 && (
        <section className="panel" id="events">
          <h2>Coming up</h2>
          <EventsStrip events={r.events} />
        </section>
      )}

      {r && r.sources.length > 0 && (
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
    </main>
  );
}
