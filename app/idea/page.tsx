import Link from "next/link";
import IdeaForm from "@/components/IdeaForm";
import { checkClaude } from "@/lib/claude";
import { fmtDate, hostOf, relative } from "@/lib/format";
import { getIdea, listIdeas, type IdeaCheck } from "@/lib/idea";
import { steamdbApp, steamdbSearch, steamStore } from "@/lib/steam";
import type { Verdict } from "@/lib/types";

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

function Result({ check }: { check: IdeaCheck }) {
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
      </section>
    );
  }
  const r = check.result;
  return (
    <article className="panel idea-result">
      <p className="eyebrow">Idea check · {fmtDate(check.finishedAt ?? check.createdAt)}</p>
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
      <p className="fine muted">Scored against the report {check.reportId ? <Link href={`/?run=${check.reportId}`}>from that day</Link> : "of that day"}. Revenue and unit figures are third-party estimates.</p>
    </article>
  );
}

export default async function IdeaPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const [checks, claude] = await Promise.all([listIdeas(), checkClaude()]);
  const running = checks.find((c) => c.state === "running");
  const selected = (id && (await getIdea(id))) || checks.find((c) => c.state !== "running") || null;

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
        key={running?.id ?? "idle"}
        runningId={running?.id}
        passcodeRequired={Boolean(process.env.UPDATE_PASSCODE)}
        disabledReason={claude.ok ? undefined : claude.message}
      />

      {selected && <Result check={selected} />}

      {checks.length > 0 && (
        <section className="panel">
          <h2>Past checks</h2>
          <ul className="idea-history">
            {checks.map((c) => (
              <li key={c.id} className={c.id === selected?.id ? "on" : undefined}>
                {c.result ? <span className={`vpill v-${c.result.verdict}`}>{LABEL[c.result.verdict]}</span> : <span className="vpill">{c.state === "running" ? "Running" : "Failed"}</span>}
                <Link href={`/idea?id=${c.id}`}>{c.input.pitch.length > 110 ? `${c.input.pitch.slice(0, 107)}…` : c.input.pitch}</Link>
                <span className="muted">{relative(c.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
