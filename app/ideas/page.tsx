import Link from "next/link";
import IdeaCard, { ScoreBar } from "@/components/IdeaCard";
import IdeaMap, { type MapPoint } from "@/components/IdeaMap";
import { PitchRunner } from "@/components/IdeaParts";
import { checkClaude } from "@/lib/claude";
import { hostOf } from "@/lib/format";
import { getComparables } from "@/lib/measured";
import { getPitch, listPitches, pitchId, today, WEEKLY_IDEAS, type Pitch } from "@/lib/pitch";
import { getLatestReport } from "@/lib/storage";
import type { Verdict } from "@/lib/types";
import { dayOf, getWeek, prevWeek, thisWeek, weekEnd } from "@/lib/weekly";
import { getReview, MIN_DAYS } from "@/lib/weekly-review";
import "../idea/idea.css";
import "../launch/launch.css";
import "../weekly/weekly.css";
import "./ideas.css";
import "../china/china.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Game ideas · Steam Trend Desk" };

const day = (d: string, year = false) => new Date(Date.parse(`${d}T12:00:00Z`)).toLocaleDateString("en-US", { weekday: year ? undefined : "short", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const when = (p: Pitch) => (p.kind === "daily" ? day(p.date) : `Week of ${day(p.date, true)}`);

function Switch({ view }: { view: "daily" | "weekly" }) {
  return (
    <nav className="rs-switch" aria-label="Idea view">
      <Link href="/ideas?view=daily" className={view === "daily" ? "on" : undefined} aria-current={view === "daily" ? "page" : undefined}>
        Idea of the day
      </Link>
      <Link href="/ideas?view=weekly" className={view === "weekly" ? "on" : undefined} aria-current={view === "weekly" ? "page" : undefined}>
        Ideas of the week
      </Link>
    </nav>
  );
}

export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ id?: string; view?: string }> }) {
  const sp = await searchParams;
  const [all, claude, report] = await Promise.all([listPitches(), checkClaude(), getLatestReport()]);
  const requested = sp.id ? await getPitch(sp.id) : null;
  const view: "daily" | "weekly" = requested?.kind ?? (sp.view === "weekly" ? "weekly" : "daily");
  const list = all.filter((p) => p.kind === view);
  const shown = requested ?? list.find((p) => p.state === "done") ?? list[0] ?? null;
  const at = shown ? list.findIndex((p) => p.id === shown.id) : -1;
  const older = at >= 0 ? list[at + 1] : undefined;
  const newer = at > 0 ? list[at - 1] : undefined;
  const running = all.find((p) => p.state === "running");
  const runningHere = list.find((p) => p.state === "running");
  const passcodeRequired = Boolean(process.env.UPDATE_PASSCODE);
  const disabledReason = claude.ok ? undefined : claude.message;

  // What can be written now for this view.
  const todayId = pitchId("daily", today());
  const todays = all.find((p) => p.id === todayId);
  const reportToday = report.origin !== "seed" && dayOf(report.generatedAt) === today();
  let weekTarget: { week: string; days: number; reviewed: boolean } | null = null;
  if (view === "weekly") {
    for (const week of [thisWeek(), prevWeek(thisWeek())]) {
      const existing = all.find((p) => p.id === pitchId("weekly", week));
      if (existing && existing.state !== "failed") continue;
      const days = (await getWeek(week)).days.length;
      if (days < MIN_DAYS && week !== thisWeek()) continue;
      weekTarget = { week, days, reviewed: (await getReview(week))?.state === "done" };
      break;
    }
  }

  // Board verdicts and measured comparables for the ideas on screen.
  const verdictOf = (name: string): Verdict | undefined => report.categories?.find((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase())?.verdict;
  const ideas = shown?.state === "done" ? shown.result?.ideas ?? [] : [];
  const comparables = await Promise.all(ideas.map((i) => getComparables({ steamTags: i.base.tags, pitch: `${i.hook} ${i.pitch}` }, shown!.finishedAt ?? shown!.createdAt).catch(() => null)));
  const titleOf = (id?: string) => (id ? all.find((p) => p.id === id)?.result?.ideas[0]?.title : undefined);

  // The map and the history: every finished idea.
  const done = all.filter((p) => p.state === "done" && p.result);
  const points: MapPoint[] = done.flatMap((p) =>
    p.result!.ideas.map((i, n) => ({
      key: `${p.id}.${n}`,
      href: `/ideas?id=${p.id}#idea-${n + 1}`,
      title: i.title,
      o: i.originality.score,
      s: i.success.score,
      reaction: p.feedback?.[n]?.reaction,
      current: p.id === shown?.id,
    })),
  );
  const rated = points.filter((p) => p.reaction).length;

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Game ideas</h1>
            <p className="muted">Original game ideas for a solo Unreal developer, built on what&apos;s working on Steam, with room left for you.</p>
          </div>
        </div>
        <Switch view={view} />
      </header>

      {view === "daily" && (!todays || todays.state === "failed") && (
        <section className="panel gi-status">
          <h2>Today&apos;s idea</h2>
          {todays?.state === "failed" && (
            <p className="banner warn">
              <b>Today&apos;s idea didn&apos;t finish.</b> {todays.error}
            </p>
          )}
          <p className="muted">
            {reportToday
              ? "Today's report is in, but its idea hasn't been written. You can write it now."
              : "The idea of the day is written right after the daily report (6 AM, or when the app catches up). You can also write one now from the latest report."}
          </p>
          <PitchRunner kind="daily" id={todayId} running={false} label={todays ? "Try again" : "Write today's idea"} note="About 5–10 minutes on your Claude subscription. You can leave this page." passcodeRequired={passcodeRequired} disabledReason={disabledReason ?? (running ? "Ideas are being written." : undefined)} />
        </section>
      )}
      {view === "weekly" && weekTarget && (
        <section className="panel gi-status">
          <h2>Ideas for the week of {day(weekTarget.week, true)}</h2>
          <p className="muted">
            {WEEKLY_IDEAS} deeply researched ideas are written after the weekly review: the week&apos;s best idea of the day developed further, two built on the week&apos;s strongest movement and one bolder long shot.{" "}
            {weekTarget.reviewed
              ? "This week's review is done; its ideas can be written now."
              : weekTarget.days >= MIN_DAYS
                ? `The review is written automatically once all 7 daily reports are in (${weekTarget.days} so far); you can write the ideas now from what there is.`
                : `The week has ${weekTarget.days} of the ${MIN_DAYS} daily reports needed.`}
          </p>
          {weekTarget.days >= MIN_DAYS && (
            <PitchRunner kind="weekly" week={weekTarget.week} id={pitchId("weekly", weekTarget.week)} running={false} label="Write this week's ideas" note="A deep run: about 20–30 minutes on your Claude subscription. You can leave this page." passcodeRequired={passcodeRequired} disabledReason={disabledReason ?? (running ? "Ideas are being written." : undefined)} />
          )}
        </section>
      )}

      {shown && (
        <div className="wk-bar">
          <div className="wk-picker">
            {older ? (
              <Link className="chip" href={`/ideas?id=${older.id}`} aria-label="Older">
                ‹
              </Link>
            ) : (
              <span className="chip" aria-disabled>
                ‹
              </span>
            )}
            <b className="gi-when">{when(shown)}</b>
            {newer ? (
              <Link className="chip" href={`/ideas?id=${newer.id}`} aria-label="Newer">
                ›
              </Link>
            ) : (
              <span className="chip" aria-disabled>
                ›
              </span>
            )}
          </div>
          <span className="muted small-note">
            {shown.kind === "weekly" ? `${day(shown.date)} – ${day(weekEnd(shown.date), true)} · ` : ""}
            {list.length} {view === "daily" ? "ideas of the day" : "weekly sets"} so far
          </span>
        </div>
      )}

      {runningHere && (
        <section className="panel gi-status">
          <h2>{runningHere.kind === "daily" ? "Today's idea" : `Ideas for the week of ${day(runningHere.date, true)}`}</h2>
          <PitchRunner kind={runningHere.kind} week={runningHere.kind === "weekly" ? runningHere.date : undefined} id={runningHere.id} running label="" note={runningHere.kind === "daily" ? "Researching it and checking it's original: about 5–10 minutes." : "A deep run: about 20–30 minutes. You can leave this page."} passcodeRequired={passcodeRequired} />
        </section>
      )}
      {shown?.state === "failed" && shown.id !== todays?.id && (
        <p className="banner warn">
          <b>These ideas didn&apos;t finish.</b> {shown.error}
        </p>
      )}
      {!shown && view === "weekly" && !weekTarget && <p className="muted">No ideas of the week yet.</p>}

      {shown?.state === "done" && shown.result && (
        <>
          {shown.kind === "weekly" && (
            <section className="panel lp-hero gi-week">
              <p className="eyebrow">Ideas of the week</p>
              {shown.result.theme && <p className="headline">{shown.result.theme}</p>}
              <ol className="gi-overview">
                {shown.result.ideas.map((i, n) => (
                  <li key={n}>
                    <a href={`#idea-${n + 1}`} className="gi-ov-link">
                      <span className="gi-ov-n num">{n + 1}</span>
                      <span className="gi-ov-text">
                        <b>{i.title}</b>
                        <span className="muted">{i.hook}</span>
                      </span>
                    </a>
                    <div className="gi-ov-scores">
                      <ScoreBar label="Originality" score={i.originality.score} />
                      <ScoreBar label="Success" score={i.success.score} />
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {ideas.map((idea, n) => (
            <IdeaCard
              key={`${shown.id}.${n}`}
              pitch={shown}
              index={n}
              idea={idea}
              eyebrow={shown.kind === "daily" ? `Idea of the day · ${day(shown.date)}` : `Idea ${n + 1} of ${ideas.length}${idea.basedOn ? " · developed further" : n === ideas.length - 1 && ideas.length >= WEEKLY_IDEAS ? " · the long shot" : ""}`}
              comparables={comparables[n]}
              boardVerdict={verdictOf(idea.base.category)}
              basedOnTitle={titleOf(idea.basedOn)}
            />
          ))}
        </>
      )}

      {points.length > 0 && (
        <div className="grid-2 lp-two">
          <section className="panel" id="map">
            <h2>Every idea so far</h2>
            <p className="muted small">
              Where each idea landed on the two scores. {rated ? `You've rated ${rated} of ${points.length}; ` : ""}your 👍 and 👎 (and why) steer the next ideas, so rating them is how they get better.
            </p>
            <IdeaMap points={points} />
          </section>
          <section className="panel" id="history">
            <h2>Past ideas</h2>
            <ul className="gi-history">
              {done.slice(0, 30).flatMap((p) =>
                p.result!.ideas.map((i, n) => {
                  const r = p.feedback?.[n]?.reaction;
                  return (
                    <li key={`${p.id}.${n}`} className={p.id === shown?.id ? "on" : undefined}>
                      <span className={`gi-h-mark ${r ?? "none"}`} aria-label={r === "up" ? "Liked" : r === "down" ? "Not for you" : "Not rated"}>
                        {r === "up" ? "▲" : r === "down" ? "▼" : "·"}
                      </span>
                      <div>
                        <Link href={`/ideas?id=${p.id}#idea-${n + 1}`}>{i.title}</Link>
                        <span className="muted small">
                          {" "}
                          {p.kind === "daily" ? day(p.date) : `Week of ${day(p.date)}`} · {i.base.category}
                        </span>
                      </div>
                      <span className="num gi-h-scores" title="Originality / chance of success">
                        {i.originality.score}·{i.success.score}
                      </span>
                    </li>
                  );
                }),
              )}
            </ul>
          </section>
        </div>
      )}

      {shown?.state === "done" && shown.result && shown.result.sources.length > 0 && (
        <section className="panel" id="sources">
          <h2>Sources</h2>
          <ol className="sources">
            {shown.result.sources.map((s, i) => (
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
