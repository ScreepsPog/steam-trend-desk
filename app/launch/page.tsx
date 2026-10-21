import Link from "next/link";
import { EffortBar, PlanTimeline, WishlistChart } from "@/components/LaunchCharts";
import LaunchForm, { type IdeaOption, type LaunchPrefill } from "@/components/LaunchForm";
import MeasuredComparables from "@/components/MeasuredComparables";
import PlanBoard from "@/components/PlanBoard";
import { checkClaude } from "@/lib/claude";
import { fmtDate, hostOf, relative } from "@/lib/format";
import { getIdea, ideaTitle, listIdeas } from "@/lib/idea";
import { DEMO, GRANULARITY, getPlan, listPlans, planTitle, STAGES, STEAM_PAGE, type LaunchPlan, type LaunchResult } from "@/lib/launch";
import { getComparables } from "@/lib/measured";
import "../idea/idea.css";
import "../trends/trends.css";
import "./launch.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Launch plan · Steam Trend Desk" };

const DAY = 86_400_000;
const HOOK: Record<LaunchResult["hook"]["verdict"], { label: string; cls: string }> = {
  strong: { label: "Strong", cls: "v-build" },
  "needs-work": { label: "Needs work", cls: "v-careful" },
  unclear: { label: "Unclear", cls: "v-avoid" },
};
const isHtmag = (url: string) => /(^|\.)howtomarketagame\.com$/.test(hostOf(url));
const day = (d: string, year = true) => new Date(Date.parse(d)).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const endOf = (p: LaunchPlan) => new Date(Date.parse(p.input.start) + p.input.spanDays * DAY).toISOString().slice(0, 10);

function Cites({ ids, sources }: { ids?: number[]; sources: LaunchResult["sources"] }) {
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

function Plan({ plan, comps }: { plan: LaunchPlan; comps: Awaited<ReturnType<typeof getComparables>> | null }) {
  if (plan.state === "running") {
    return (
      <section className="panel">
        <p className="muted">This plan is still being made. The form above shows its progress.</p>
      </section>
    );
  }
  if (plan.state === "failed" || !plan.result) {
    return (
      <section className="panel">
        <p className="banner warn">
          <b>This plan didn&apos;t finish.</b> {plan.error}
        </p>
        <p className="idea-again">
          <Link href={`/launch?refresh=${plan.id}#form`}>Try again with the same details</Link>
        </p>
      </section>
    );
  }
  const r = plan.result;
  const end = endOf(plan);
  const now = new Date().toLocaleDateString("en-CA");
  const nextEvent = r.events.find((e) => e.date >= now);
  const goal = r.wishlists[r.wishlists.length - 1];
  const daysTo = (d: string) => Math.round((Date.parse(d) - Date.parse(now)) / DAY);

  return (
    <>
      <article className="panel lp-hero" id="plan">
        <p className="eyebrow">
          Launch plan · {GRANULARITY[plan.input.granularity].split(":")[0]} · {day(plan.input.start, false)} – {day(end)}
        </p>
        <h2 className="lp-title">{planTitle(plan)}</h2>
        <p className="headline">{r.headline}</p>
        <p className="lp-summary">{r.summary}</p>
        <div className="tiles lp-tiles">
          <div className="tile">
            <span className="tile-label">Stage</span>
            <span className="tile-value tile-long">{r.stage.label || STAGES[plan.input.stage]}</span>
            <span className="tile-sub">
              Steam page {STEAM_PAGE[plan.input.steamPage].toLowerCase()} · {DEMO[plan.input.demo].toLowerCase()}
            </span>
          </div>
          <div className="tile">
            <span className="tile-label">Hook</span>
            <span className={`tile-value tile-long lp-hook-v ${HOOK[r.hook.verdict].cls}`}>{HOOK[r.hook.verdict].label}</span>
            <span className="tile-sub">{r.hook.line}</span>
          </div>
          <div className="tile">
            <span className="tile-label">Wishlists</span>
            <span className="tile-value num">
              {plan.input.wishlists !== undefined ? plan.input.wishlists.toLocaleString("en-US") : "—"}
              {goal && <span className="lp-goal"> → {goal.target.toLocaleString("en-US")}</span>}
            </span>
            <span className="tile-sub">{goal ? `goal by ${day(goal.date)} (${goal.kind === "data" ? "sourced" : "plan's judgement"})` : "no goal set"}</span>
          </div>
          <div className="tile">
            <span className="tile-label">Next event</span>
            <span className="tile-value tile-long">{nextEvent ? nextEvent.name : "None in the window"}</span>
            <span className="tile-sub">
              {nextEvent ? `${day(nextEvent.date)} · in ${daysTo(nextEvent.date)} days${nextEvent.deadline ? ` · submit by ${day(nextEvent.deadline, false)}` : ""}` : ""}
            </span>
          </div>
        </div>
        {r.changed.length > 0 && (
          <div className="lp-changed">
            <h3 className="glance-h">What changed since the last plan</h3>
            <ul>
              {r.changed.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}
      </article>

      <section className="panel" id="road">
        <h2>Road to launch</h2>
        <PlanTimeline r={r} start={plan.input.start} end={end} />
        <ol className="lp-phases">
          {r.phases.map((p) => (
            <li key={p.id}>
              <b>{p.name}</b>
              <span className="muted num">
                {day(p.start, false)} – {day(p.end)}
              </span>
              <p>{p.goal}</p>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid-2 lp-two">
        <section className="panel" id="path">
          <h2>Your path</h2>
          <p className="lp-path">{r.path.name}</p>
          <p>{r.path.why}</p>
          {r.path.alternatives.length > 0 && (
            <>
              <h3 className="glance-h">Considered instead</h3>
              <ul className="lp-alts">
                {r.path.alternatives.map((a, i) => (
                  <li key={i}>
                    <b>{a.name}</b> <span className="muted">{a.whyNot}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section className="panel" id="hook">
          <h2>Hook check</h2>
          <p className="lp-hook-line">&ldquo;{r.hook.line}&rdquo;</p>
          <p>
            <span className={`vpill ${HOOK[r.hook.verdict].cls}`}>{HOOK[r.hook.verdict].label}</span> {r.hook.notes}
          </p>
          {r.hook.fixes.length > 0 && (
            <>
              <h3 className="glance-h">Make it sharper</h3>
              <ul className="idea-list">
                {r.hook.fixes.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {r.thisWeek.length > 0 && (
        <section className="panel lp-week" id="week">
          <h2>This week</h2>
          <ol>
            {r.thisWeek.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ol>
        </section>
      )}

      <PlanBoard planId={plan.id} result={r} initialDone={plan.done ?? []} granularity={plan.input.granularity} />

      <div className="grid-2 lp-two">
        {r.wishlists.length > 0 && (
          <section className="panel" id="wishlists">
            <h2>Wishlist goals</h2>
            <WishlistChart points={r.wishlists} current={plan.input.wishlists} />
            <ul className="lp-wl-notes">
              {r.wishlists.map((w, i) => (
                <li key={i}>
                  <span className="num">{day(w.date, false)}</span> <b className="num">{w.target.toLocaleString("en-US")}</b>{" "}
                  <span className={`kind kind-${w.kind}`}>{w.kind === "data" ? "Data" : "Opinion"}</span> <span className="muted">{w.basis}</span>
                  <Cites ids={w.sources} sources={r.sources} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {r.effort.length > 0 && (
          <section className="panel" id="effort">
            <h2>Where your time goes</h2>
            <EffortBar effort={r.effort} />
          </section>
        )}
      </div>

      {r.benchmarks.length > 0 && (
        <section className="panel" id="benchmarks">
          <h2>Numbers worth knowing</h2>
          <div className="tiles">
            {r.benchmarks.map((b, i) => (
              <div className="tile" key={i}>
                <span className="tile-label">{b.label}</span>
                <span className="tile-value tile-long">{b.value}</span>
                <span className="tile-sub">
                  {b.note} <Cites ids={b.sources} sources={r.sources} />
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {r.events.length > 0 && (
        <section className="panel" id="events">
          <h2>Events in the window</h2>
          <ul className="lp-events">
            {r.events.map((e, i) => (
              <li key={i} className={e.date < now ? "past" : undefined}>
                <span className="lp-ev-date num">
                  {day(e.date, false)}
                  {e.endDate ? ` – ${day(e.endDate, false)}` : ""}
                </span>
                <div>
                  <b>{e.name}</b>
                  {e.deadline && <span className="lp-ev-deadline"> Submit by {day(e.deadline)}</span>}
                  <p className="muted">
                    {e.fit} <Cites ids={e.sources} sources={r.sources} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {comps && (
        <section className="panel" id="comparables">
          <MeasuredComparables c={comps} verdict="consider" />
        </section>
      )}

      {r.risks.length > 0 && (
        <section className="panel" id="risks">
          <h2>Risks</h2>
          <ul className="lp-risks">
            {r.risks.map((x, i) => (
              <li key={i}>
                <b>{x.risk}</b>
                <span className="muted">{x.mitigation}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.sources.length > 0 && (
        <section className="panel" id="sources">
          <h2>Sources</h2>
          <p className="muted small">How To Market A Game articles are highlighted.</p>
          <ol className="sources">
            {r.sources.map((s, i) => (
              <li key={i} className={isHtmag(s.url) ? "sdb" : undefined}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
                <span className="host">{hostOf(s.url)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="idea-again">
        <Link href={`/launch?refresh=${plan.id}#form`}>Refresh this plan</Link>
        <span className="muted"> when something changes (new wishlist numbers, a demo, a slipped date). Ticked steps carry over.</span>
      </p>
      <p className="fine muted">
        Made {fmtDate(plan.finishedAt ?? plan.createdAt)} against the report {plan.reportId ? <Link href={`/?run=${plan.reportId}`}>from that day</Link> : "of that day"}. Advice follows
        How To Market A Game where cited; numbers marked opinion are the plan&apos;s own judgement.
      </p>
    </>
  );
}

export default async function LaunchPage({ searchParams }: { searchParams: Promise<{ id?: string; idea?: string; refresh?: string }> }) {
  const { id, idea, refresh } = await searchParams;
  const [plans, ideas, claude] = await Promise.all([listPlans(), listIdeas(), checkClaude()]);
  const running = plans.find((p) => p.state === "running");
  const selected = (id && (await getPlan(id))) || (!idea && !refresh ? plans.find((p) => p.state !== "running") : null) || null;

  const options: IdeaOption[] = ideas
    .filter((c) => c.state === "done")
    .map((c) => ({ id: c.id, title: ideaTitle(c, 70), pitch: c.input.pitch, genre: c.input.genre, team: c.input.team, price: c.result?.pricing.suggested || c.input.price }));

  let prefill: LaunchPrefill | undefined;
  if (refresh) {
    const p = await getPlan(refresh);
    if (p) {
      const { wishlists, hoursPerWeek, ...rest } = p.input;
      prefill = {
        from: p.state === "done" ? p.id : undefined,
        name: p.name,
        values: {
          ...rest,
          ideaId: rest.ideaId ?? "",
          wishlists: wishlists !== undefined ? String(wishlists) : "",
          hoursPerWeek: hoursPerWeek ? String(hoursPerWeek) : "",
          start: new Date().toLocaleDateString("en-CA"),
        } as never,
      };
    }
  } else if (idea) {
    const c = await getIdea(idea);
    if (c) prefill = { name: c.name, values: { ideaId: c.id, pitch: c.input.pitch, genre: c.input.genre ?? "", team: c.input.team ?? "", price: c.result?.pricing.suggested || c.input.price || "" } };
  }

  const comps =
    selected?.state === "done"
      ? await getComparables(
          { pitch: selected.input.pitch, genre: selected.input.genre, steamTags: selected.input.ideaId ? (await getIdea(selected.input.ideaId))?.result?.steamTags : undefined },
          selected.finishedAt ?? selected.createdAt,
        ).catch(() => null)
      : null;

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Launch plan</h1>
            <p className="muted">A marketing plan for getting your game onto Steam, at the level of detail you choose.</p>
          </div>
        </div>
        <Link className="nav-link" href="/">← Back to the report</Link>
      </header>

      <LaunchForm
        key={`${running?.id ?? "idle"}:${prefill?.from ?? ""}:${idea ?? ""}`}
        ideas={options}
        prefill={running ? undefined : prefill}
        runningId={running?.id}
        passcodeRequired={Boolean(process.env.UPDATE_PASSCODE)}
        disabledReason={claude.ok ? undefined : claude.message}
      />

      {selected && <Plan plan={selected} comps={comps} />}

      {plans.length > 0 && (
        <section className="panel" id="history">
          <h2>Your plans</h2>
          <ul className="lp-history">
            {plans.map((p) => {
              const total = p.result?.schedule.length ?? 0;
              const d = p.result ? p.result.schedule.filter((s) => p.done?.includes(s.id)).length : 0;
              return (
                <li key={p.id} className={p.id === selected?.id ? "on" : undefined}>
                  <Link href={`/launch?id=${p.id}`}>{planTitle(p, 70)}</Link>
                  <span className="muted small-note">
                    {p.state === "running" ? "being made" : p.state === "failed" ? "didn't finish" : `${GRANULARITY[p.input.granularity].split(":")[0]} · ${d}/${total} done`} · {relative(p.createdAt)}
                  </span>
                  {total > 0 && (
                    <div className="lp-bar small" aria-hidden>
                      <span style={{ width: `${(d / total) * 100}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
