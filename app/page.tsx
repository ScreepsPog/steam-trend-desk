import Link from "next/link";
import CategoryBoard from "@/components/CategoryBoard";
import Changes from "@/components/Changes";
import Cite from "@/components/Cite";
import Glance, { GlanceTiles, TopBets } from "@/components/Glance";
import Hl, { splitLede } from "@/components/Hl";
import SectionNav from "@/components/SectionNav";
import CopySummary from "@/components/CopySummary";
import HistoryPicker from "@/components/HistoryPicker";
import LiveChart from "@/components/LiveChart";
import Trends from "@/components/Trends";
import UpdateButton from "@/components/UpdateButton";
import { compareReports } from "@/lib/compare";
import { fmtDate, hostOf, isSteamDB, relative } from "@/lib/format";
import { checkClaude } from "@/lib/claude";
import { currentStatus } from "@/lib/runner";
import { getArt, getLiveCharts, steamdbApp, steamdbSearch, steamStore } from "@/lib/steam";
import { getLatestReport, getReport, listReports } from "@/lib/storage";
import { getTrends } from "@/lib/trends";
import { reportSummary } from "@/lib/summary";
import { getAppUpdate } from "@/lib/app-update";
import { CheckForUpdates } from "@/components/DeskTitleBar";
import EventsStrip from "@/components/EventsStrip";
import { ReportSwitch } from "@/components/WeeklyParts";
import { getWatchlist } from "@/lib/watchlist";
import { latestReview } from "@/lib/weekly-review";
import "./weekly/weekly.css";
import "./ideas/ideas.css";
import "./china/china.css";
import { getChinaMeasured, latestChina } from "@/lib/china";
import AiPanel from "@/components/AiPanel";
import { getAiMeasured } from "@/lib/ai";
import { ScoreBar } from "@/components/IdeaCard";
import { listPitches } from "@/lib/pitch";
import { getMeasured, MIN_APPS } from "@/lib/measured";
import { getSchedule, type ReportSchedule } from "@/lib/schedule";

export const dynamic = "force-dynamic";

const TIER: Record<string, string> = { indie: "Indie", aa: "AA", aaa: "AAA", f2p: "Free-to-play" };
const tierRank = (t: string) => (t === "indie" ? 0 : t === "aa" ? 1 : 2);
const ORIGIN: Record<string, string> = { seed: "Initial report", manual: "Manual update", scheduled: "Daily update" };

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  const [latest, history, live, status, claude, trends] = await Promise.all([
    getLatestReport(),
    listReports(),
    getLiveCharts(15),
    currentStatus(),
    checkClaude(),
    getTrends(),
  ]);
  const report = (run && (await getReport(run))) || latest;
  const isLatest = report.id === latest.id;
  // History is newest first, so the report before this one is the next entry.
  const prevSummary = history[history.findIndex((h) => h.id === report.id) + 1];
  const prev = prevSummary ? await getReport(prevSummary.id) : null;
  const cmp = prev ? compareReports(report, prev) : null;
  const sources = report.sources;
  const steamdbCount = sources.filter((s) => isSteamDB(s.url)).length;
  const maxRate = Math.max(...report.genreRates.rows.map((r) => r.rate), report.genreRates.average, 1);
  const [lede, rest] = splitLede(report.headline);
  // A note shared by every genre row is shown once in the chart key instead of under each bar.
  const rateRows = report.genreRates.rows;
  const sharedNote = rateRows.length > 1 && rateRows[0].note && rateRows.every((r) => r.note === rateRows[0].note) ? rateRows[0].note : undefined;
  // Cover art for the live chart and the games behind the best bets (one cached Steam API call).
  const chart = isLatest && live.ok ? live : report.chartSnapshot ?? live;
  const art = await getArt([
    ...chart.games.slice(0, 15).map((g) => g.appid ?? 0),
    ...(report.categories ?? []).flatMap((c) => (c.examples ?? []).map((e) => e.appid ?? 0)),
  ]);
  const [update, weekly, watch, dailies, schedule] = await Promise.all([getAppUpdate(), latestReview(), getWatchlist(), listPitches("daily", 3), getSchedule()]);
  const ideaToday = dailies.find((p) => p.state === "done" && p.result?.ideas.length);
  const idea = ideaToday?.result?.ideas[0];
  const watchedCats = watch.filter((w) => w.type === "category").map((w) => w.key);
  const freshUpdate = update?.updatedAt && Date.now() - new Date(update.updatedAt).getTime() < 24 * 3_600_000 ? update : null;
  // Valve review pace per category from saved snapshots up to this report (no Claude call).
  const measured = report.categories?.length ? await getMeasured(report.categories, report.generatedAt).catch(() => null) : null;
  // Chinese share of reviews per category, from the same saved snapshots (no Claude call), and the latest China research.
  const [china, chinaResearch, ai] = await Promise.all([
    report.categories?.length ? getChinaMeasured(report.generatedAt, report.categories).catch(() => null) : null,
    latestChina().catch(() => null),
    getAiMeasured(report.generatedAt).catch(() => null),
  ]);
  const nav = [
    { id: "answer", label: "Short answer" },
    { id: "changes", label: "What changed" },
    report.categories?.length ? { id: "board", label: "Categories" } : null,
    { id: "trends", label: "Trends" },
    report.genreRates.rows.length ? { id: "odds", label: "Genre odds" } : null,
    { id: "ai", label: "AI" },
    { id: "breakouts", label: "Breakouts" },
    // Research section ids are prefixed so they can't collide with the page's own anchors.
    report.sections[0] ? { id: `s-${report.sections[0].id}`, label: "Deep dive" } : null,
    { id: "next", label: "Next steps" },
    { id: "market", label: "Market" },
    { id: "sources", label: "Sources" },
  ].filter((x): x is { id: string; label: string } => x !== null);

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Steam Trend Desk</h1>
            <p className="muted">Which kinds of PC games an indie team should look at on Steam, updated daily.</p>
          </div>
        </div>
        <div className="controls">
          <ReportSwitch active="daily" />
          <Link className="nav-link" href="/idea">Check my idea →</Link>
          <Link className="nav-link" href="/ideas">Game ideas</Link>
          <Link className="nav-link" href="/china">China</Link>
          <Link className="nav-link" href="/launch">Launch plan</Link>
          <UpdateButton
            initial={{ ...status, claude, passcodeRequired: Boolean(process.env.UPDATE_PASSCODE) }}
            currentReportId={latest.id}
          />
        </div>
      </header>

      <div className="meta-bar">
        <span className="meta-status" title={fmtDate(report.generatedAt)}>
          <i className={`meta-dot${isLatest ? "" : " old"}`} aria-hidden />
          <b>{ORIGIN[report.origin]}</b> {relative(report.generatedAt)}
        </span>
        <HistoryPicker reports={history} selected={report.id} latestId={latest.id} />
        <span className="meta-item" title="Automatic reports come 24 hours after the last one started. Opening the app doesn't start one.">
          ↻ {nextReportLabel(schedule)}
        </span>
        <span className="meta-item">
          {sources.length} sources · {steamdbCount} SteamDB
        </span>
        <span className="meta-item">
          <CopySummary
            text={reportSummary(report, new Date(report.generatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }))}
          />
        </span>
      </div>

      <SectionNav items={nav} />

      {!claude.ok && (
        <p className="banner warn">
          <b>Research is paused.</b> {claude.message} Nothing is ever billed to an API key: the app only runs research
          through Claude Code signed in with your Claude subscription.
        </p>
      )}
      {claude.ok && claude.warning && (
        <p className="banner">
          <b>Renew soon.</b> {claude.warning}
        </p>
      )}
      {status.state === "failed" && status.error && (
        <p className="banner warn">
          <b>The last research run didn't finish.</b> {status.error}
        </p>
      )}

      {freshUpdate && freshUpdate.changes && freshUpdate.changes.length > 0 && (
        <details className="banner update-banner">
          <summary>
            <b>Updated</b> {relative(freshUpdate.updatedAt!)} with {freshUpdate.changes.length} change{freshUpdate.changes.length === 1 ? "" : "s"} from GitHub.{" "}
            <span className="link-like">What&apos;s new</span>
          </summary>
          <ul>
            {freshUpdate.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </details>
      )}
      {update?.status === "failed" && (
        <p className="banner warn">
          <b>The last update didn&apos;t finish.</b> {update.message}
        </p>
      )}

      {!isLatest && (
        <p className="banner">
          You're viewing an older report. <a href="/">Go to the latest</a>.
        </p>
      )}

      <section className="hero" id="answer">
        <p className="eyebrow">For indie devs: the short answer</p>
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
          </div>
          <GlanceTiles report={report} />
        </div>
        <TopBets report={report} art={art} />
        <div className="hero-grid">
          <div>
            <h3 className="glance-h">Key facts</h3>
            <ul className="tldr">
              {report.tldr.map((t, i) => (
                <li key={i}>
                  <Hl text={t} />
                </li>
              ))}
            </ul>
          </div>
          <Glance report={report} />
        </div>
      </section>

      {idea && ideaToday && (
        <section className="panel gi-teaser" id="idea">
          <div>
            <p className="eyebrow">Idea of the day · {new Date(Date.parse(`${ideaToday.date}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</p>
            <h2>{idea.title}</h2>
            <p className="gi-hook">{idea.hook}</p>
            <Link href={`/ideas?id=${ideaToday.id}`} className="small-note">
              The twist, the loop and where it could go →
            </Link>
          </div>
          <div className="gi-teaser-scores">
            <ScoreBar label="Originality" score={idea.originality.score} />
            <ScoreBar label="Chance of success" score={idea.success.score} />
          </div>
        </section>
      )}

      {weekly?.result && weekly.result.events.length > 0 && (
        <section className="panel" id="upcoming">
          <div className="lp-head">
            <h2>Coming up on Steam</h2>
            <Link href={`/weekly?week=${weekly.week}#events`} className="small-note">
              From the weekly review
            </Link>
          </div>
          <EventsStrip events={weekly.result.events} />
        </section>
      )}

      <Changes notes={report.whatChanged ?? []} cmp={cmp} />

      {report.categories && report.categories.length > 0 && (
        <section className="panel board" id="board">
          <h2>Categories to look at</h2>
          <p className="muted small">Each category is scored for a small indie team, best bet first. Game names link to SteamDB.</p>
          {measured && measured.apps > 0 && (
            <p className="muted small cm-note">
              <span className="kind kind-data">Measured</span> Valve&apos;s own numbers, not the researcher&apos;s: reviews per day since release for {measured.apps}{" "}
              popular new indie releases in {measured.snapshots} saved snapshot{measured.snapshots === 1 ? "" : "s"} (last {measured.windowDays} days), against the
              median of that pool. The pool already leans toward hits, so compare tags with each other; agreement is only called with {MIN_APPS}+ releases.
            </p>
          )}
          <CategoryBoard categories={report.categories} sources={sources} art={art} measured={measured?.byCategory} watched={watchedCats} china={china?.byCategory} />
        </section>
      )}

      {chinaResearch?.result && (
        <section className="panel cn-teaser" id="china">
          <div>
            <p className="eyebrow">Chinese players on Steam</p>
            <p className="headline">{chinaResearch.result.headline}</p>
          </div>
          <Link href="/china" className="small-note">
            What they reward, refund and play →
          </Link>
        </section>
      )}

      <Trends data={trends} />

      {report.genreRates.rows.length > 0 && (
        <section className="panel" id="odds">
          <h2>Odds of success by genre</h2>
          <p className="muted small">{report.genreRates.basis}</p>
          <div className="rates" style={{ ["--avg" as string]: `${(report.genreRates.average / maxRate) * 100}%` }}>
            <ul className="chart-key" aria-label="Chart key">
              <li>
                <i className="key-swatch up" aria-hidden /> Above Steam average
              </li>
              <li>
                <i className="key-swatch down" aria-hidden /> Below
              </li>
              <li>
                <i className="key-avg" aria-hidden /> Steam average <b className="num">{report.genreRates.average}%</b>
              </li>
              {sharedNote && <li className="key-note">↺ {sharedNote}</li>}
            </ul>
            {report.genreRates.rows.map((r) => (
              <div key={r.genre} className={`rate ${r.rate >= report.genreRates.average ? "up" : "down"}`}>
                <span className="rate-name">{r.genre}</span>
                <span className="rate-bar">
                  <span style={{ width: `${Math.max(0.6, (r.rate / maxRate) * 100)}%` }} />
                </span>
                <span className="rate-val num">{r.rate}%</span>
                {r.note && !sharedNote && <span className="rate-note">{r.note}</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      <AiPanel m={ai} />

      <section className="panel" id="breakouts">
        <h2>Indie breakouts to learn from</h2>
        <p className="muted small">Small-team hits first; bigger games are shown only as context.</p>
        <div className="cards">
          {[...report.breakouts].sort((a, b) => tierRank(a.tier) - tierRank(b.tier)).map((b) => (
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
                <a href={b.appid ? steamdbApp(b.appid) : steamdbSearch(b.name)} target="_blank" rel="noreferrer">SteamDB</a>
                {b.appid && (
                  <a href={steamStore(b.appid)} target="_blank" rel="noreferrer">Store</a>
                )}
              </p>
            </article>
          ))}
        </div>
      </section>

      {report.sections.map((s) => (
        <section key={s.id} className="panel section" id={`s-${s.id}`}>
          <h2>{s.title}</h2>
          <p className="section-sum">
            <Hl text={s.summary} />
          </p>
          <ul className="findings">
            {s.findings.map((f, i) => (
              <li key={i}>
                <span className={`kind kind-${f.kind}`}>{f.kind === "data" ? "Data" : "Opinion"}</span>
                <span>
                  <Hl text={f.text} />
                  <Cite ids={f.sources} sources={sources} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <div className="grid-2" id="next">
        <section className="panel next-steps">
          <h2>Your next steps</h2>
          <ol className="recs">
            {report.recommendations.map((r, i) => (
              <li key={i}>
                <span className="rec-n num" aria-hidden>{i + 1}</span>
                <span>
                  <Hl text={r} />
                </span>
              </li>
            ))}
          </ol>
        </section>
        <section className="panel">
          <h2>Underserved niches</h2>
          <ul className="niches">
            {report.niches.map((n) => (
              <li key={n.name}>
                <b>{n.name}</b>
                <span>
                  <Hl text={n.why} />
                </span>
              </li>
            ))}
          </ul>
          {report.avoid.length > 0 && (
            <>
              <h3 className="avoid-h">Avoid without a standout hook</h3>
              <ul className="avoid">
                {report.avoid.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <div className="grid-2" id="market">
        <section className="panel">
          <h2>Market context: playing right now</h2>
          <LiveChart live={isLatest ? live : { ...live, ok: false }} snapshot={report.chartSnapshot} art={art} />
        </section>

        <section className="panel">
          <h2>Market context: key numbers</h2>
          <dl className="metrics">
            {report.metrics.map((m, i) => (
              <div key={i} className="metric">
                <dt>{m.area}</dt>
                <dd className="metric-value">
                  <Hl text={m.value} />
                  <Cite ids={m.sources} sources={sources} />
                </dd>
                <dd className="metric-imp">{m.implication}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <section className="panel" id="sources">
        <h2>Sources</h2>
        <p className="muted small">SteamDB pages are marked — they show Steam's own data. Revenue and unit figures elsewhere are third-party estimates.</p>
        <ol className="sources">
          {sources.map((s, i) => (
            <li key={i} id={`src-${i + 1}`} className={isSteamDB(s.url) ? "sdb" : undefined}>
              <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
              <span className="host">{hostOf(s.url)}</span>
            </li>
          ))}
        </ol>
      </section>

      {report.caveats.length > 0 && (
        <footer className="caveats">
          <h2>Caveats</h2>
          <ul>
            {report.caveats.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          <p className="fine">
            Generated by {report.model ?? "Claude"}. Not affiliated with Valve or SteamDB. <a href="/api/report">Raw JSON</a>
          </p>
        </footer>
      )}
      <p className="app-version muted">
        {update?.head ? <>Version {update.head}</> : "Version unknown"}
        {update?.updatedAt && <> · updated {relative(update.updatedAt)}</>}
        <CheckForUpdates />
      </p>
    </main>
  );
}

/** "Next report today 6:04 AM" in the PC's own time zone (the server runs on the owner's PC). */
function nextReportLabel(s: ReportSchedule) {
  if (s.reportDue || !s.nextReportAt) return "Next report: due now, starts a few minutes after the app opens";
  const at = new Date(s.nextReportAt);
  const dayKey = (d: Date) => d.toLocaleDateString("en-CA");
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const day =
    dayKey(at) === dayKey(today) ? "today" : dayKey(at) === dayKey(tomorrow) ? "tomorrow" : at.toLocaleDateString("en-US", { weekday: "long" });
  return `Next report ${day} ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}
