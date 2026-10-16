import Link from "next/link";
import IdeaForm, { type IdeaPrefill } from "@/components/IdeaForm";
import IdeaHistory from "@/components/IdeaHistory";
import IdeaName from "@/components/IdeaName";
import MeasuredStrip, { fmtPace } from "@/components/MeasuredStrip";
import { checkClaude } from "@/lib/claude";
import { fmtDate, fmtInt, hostOf, relative, shortDay } from "@/lib/format";
import { getIdea, ideaTitle, listIdeas, type IdeaCheck } from "@/lib/idea";
import { getComparables, signalFor, type Comparables } from "@/lib/measured";
import { steamdbApp, steamdbSearch, steamStore } from "@/lib/steam";
import type { Verdict } from "@/lib/types";
import "./idea.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Check my idea · Steam Trend Desk" };

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const BLURB: Record<Verdict, string> = {
  build: "Strong bet for a small team now",
  consider: "Good with the right scope",
  careful: "Demand, but crowded or risky",
  avoid: "Poor odds without a standout hook",
};

function List({ title, items, cls }: { title: string; items: string[]; cls?: string }) {
  if (!items.length) return null;
  return (
    <div className={cls}>
      <h3 className="glance-h">{title}</h3>
      <ul className="idea-list">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/** Real games near the idea from saved Steam snapshots (Valve data, no Claude call). */
function MeasuredComparables({ c, verdict }: { c: Comparables; verdict: Verdict }) {
  return (
    <section className="idea-measured" aria-label="Measured comparables">
      <h3 className="glance-h">Closest new indie releases on Steam</h3>
      <p className="muted small">
        Valve&apos;s own numbers from {c.snapshots} saved snapshot{c.snapshots === 1 ? "" : "s"} (last {c.windowDays} days, {c.apps} popular new indie
        releases), matched on {c.tags.join(", ")} {c.tagSource === "check" ? "(tags from this check)" : "(tags read from your genre or pitch)"}.
      </p>
      <MeasuredStrip m={{ ...c.measure, signal: signalFor(c.measure, verdict, c.apps) }} />
      {c.closest.length > 0 && (
        <ul className="cmp-list">
          {c.closest.map((x) => (
            <li key={x.appid}>
              <div className="cmp-name">
                <a href={steamdbApp(x.appid)} target="_blank" rel="noreferrer" title="Open on SteamDB">
                  {x.name}
                </a>
                <span className="cmp-tags">{x.shared.join(" · ")}</span>
              </div>
              <div className="cmp-nums">
                <span>
                  <b className="num">{fmtPace(x.pace)}</b>/day
                </span>
                <span>
                  <b className="num">{fmtInt(x.reviews)}</b> reviews
                </span>
                {x.positivePct != null && <span>{x.positivePct}% positive</span>}
                {x.price && <span className="num">{x.price}</span>}
                {x.released && <span>out {shortDay(x.released)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {c.upcoming.length > 0 && (
        <p className="cm-line cmp-upcoming">
          <b>Coming up:</b> {c.upcoming.length} of Steam&apos;s most-wishlisted upcoming indie games share these tags:{" "}
          {c.upcoming.map((u, i) => (
            <span key={u.appid}>
              {i > 0 && ", "}
              <a href={steamdbApp(u.appid)} target="_blank" rel="noreferrer">
                {u.name}
              </a>
            </span>
          ))}
          .
        </p>
      )}
    </section>
  );
}

function Result({ check, comparables }: { check: IdeaCheck; comparables?: Comparables | null }) {
  if (check.state === "running") {
    return (
      <section className="panel">
        <p className="muted">This idea is still being checked. The form above shows its progress.</p>
      </section>
    );
  }
  if (check.state === "failed" || !check.result) {
    return (
      <section className="panel">
        <p className="banner warn">
          <b>This check didn&apos;t finish.</b> {check.error}
        </p>
        <p className="idea-pitch">{check.input.pitch}</p>
        <p className="idea-again">
          <Link href={`/idea?edit=${check.id}#form`}>Edit and try again →</Link>
        </p>
      </section>
    );
  }
  const r = check.result;
  return (
    <article className="panel idea-result">
      <p className="eyebrow">Idea check · {fmtDate(check.finishedAt ?? check.createdAt)}</p>
      <IdeaName id={check.id} name={check.name} fallback="Untitled idea" />
      <p className="idea-pitch">&ldquo;{check.input.pitch}&rdquo;</p>
      <div className={`idea-verdict v-${r.verdict}`}>
        <span className="idea-verdict-label">{LABEL[r.verdict]}</span>
        <span className="idea-verdict-blurb">{BLURB[r.verdict]}</span>
      </div>
      <p className="headline">{r.headline}</p>
      <p>{r.summary}</p>

      <div className="tiles">
        {r.pricing.suggested && (
          <div className="tile">
            <span className="tile-label">Suggested price</span>
            <span className={`tile-value num${r.pricing.suggested.length > 16 ? " tile-long" : ""}`}>{r.pricing.suggested}</span>
            <span className="tile-sub">{r.pricing.why}</span>
          </div>
        )}
        {r.scope.assessment && (
          <div className="tile">
            <span className="tile-label">Scope for your team</span>
            <span className={`tile-value${r.scope.assessment.length > 16 ? " tile-long" : ""}`}>{r.scope.assessment}</span>
            <span className="tile-sub">{r.scope.why}</span>
          </div>
        )}
      </div>

      {r.boardFit.length > 0 && (
        <>
          <h3 className="glance-h">Where it sits on today&apos;s board</h3>
          <ul className="fit">
            {r.boardFit.map((b, i) => (
              <li key={i}>
                <span className={`vpill v-${b.verdict}`}>{LABEL[b.verdict]}</span>
                <b>{b.category}</b>
                <span className="muted">{b.why}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {r.comparables.length > 0 && (
        <>
          <h3 className="glance-h">Comparable games</h3>
          <div className="cards">
            {r.comparables.map((c) => (
              <article key={c.name} className="card">
                <header>
                  <h3>{c.name}</h3>
                </header>
                {c.price && <p className="price num">{c.price}</p>}
                <p>{c.note}</p>
                <p className="card-links">
                  <a href={c.appid ? steamdbApp(c.appid) : steamdbSearch(c.name)} target="_blank" rel="noreferrer">SteamDB</a>
                  {c.appid && <a href={steamStore(c.appid)} target="_blank" rel="noreferrer">Store</a>}
                </p>
              </article>
            ))}
          </div>
        </>
      )}

      {comparables && <MeasuredComparables c={comparables} verdict={r.verdict} />}

      <div className="grid-2 idea-cols">
        <List title="Strengths" items={r.strengths} />
        <List title="Risks" items={r.risks} />
        <List title="Sharpen the hook" items={r.sharpen} />
        <List title="Next steps" items={r.nextSteps} />
      </div>

      {r.sources.length > 0 && (
        <>
          <h3 className="glance-h">Sources</h3>
          <ol className="sources">
            {r.sources.map((s, i) => (
              <li key={i}>
                <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
                <span className="host">{hostOf(s.url)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="idea-again">
        <Link href={`/idea?edit=${check.id}#form`}>Edit and check again →</Link>
        <span className="muted"> Tweaks the pitch, team or price and scores it against the latest report; the old check stays for comparison.</span>
      </p>
      <p className="fine muted">Scored against the report {check.reportId ? <Link href={`/?run=${check.reportId}`}>from that day</Link> : "of that day"}. Revenue and unit figures are third-party estimates.</p>
    </article>
  );
}

export default async function IdeaPage({ searchParams }: { searchParams: Promise<{ id?: string; edit?: string }> }) {
  const { id, edit } = await searchParams;
  const [checks, claude] = await Promise.all([listIdeas(), checkClaude()]);
  const running = checks.find((c) => c.state === "running");
  const selected = (id && (await getIdea(id))) || checks.find((c) => c.state !== "running") || null;
  const source = edit ? await getIdea(edit) : null;
  const comparables =
    selected?.state === "done"
      ? await getComparables({ ...selected.input, steamTags: selected.result?.steamTags }, selected.finishedAt ?? selected.createdAt).catch(() => null)
      : null;
  const prefill: IdeaPrefill | undefined = source ? { from: source.id, name: source.name ?? "", ...source.input } : undefined;

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Check my idea</h1>
            <p className="muted">Score a game idea against today&apos;s Steam market.</p>
          </div>
        </div>
        <Link className="nav-link" href="/">← Back to the report</Link>
      </header>

      <IdeaForm
        key={`${running?.id ?? "idle"}:${prefill?.from ?? ""}`}
        prefill={running ? undefined : prefill}
        runningId={running?.id}
        passcodeRequired={Boolean(process.env.UPDATE_PASSCODE)}
        disabledReason={claude.ok ? undefined : claude.message}
      />

      {selected && <Result check={selected} comparables={comparables} />}

      {checks.length > 0 && (
        <IdeaHistory
          selectedId={selected?.id}
          items={checks.map((c) => ({
            id: c.id,
            title: ideaTitle(c),
            named: Boolean(c.name),
            verdict: c.result?.verdict,
            state: c.state,
            when: relative(c.createdAt),
          }))}
        />
      )}
    </main>
  );
}
