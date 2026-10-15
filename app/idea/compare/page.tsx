import Link from "next/link";
import { fmtDate } from "@/lib/format";
import { getIdea, ideaTitle, type IdeaCheck, type IdeaResult } from "@/lib/idea";
import { getReport } from "@/lib/storage";
import { steamdbApp, steamdbSearch } from "@/lib/steam";
import type { Verdict } from "@/lib/types";
import "../idea.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare ideas · Steam Trend Desk" };

/**
 * Side-by-side view of 2–4 finished idea checks. Built only from saved checks, so it costs nothing.
 * Ideas are ordered best verdict first; ties keep the order they were picked in.
 */

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const RANK: Record<Verdict, number> = { build: 0, consider: 1, careful: 2, avoid: 3 };
const SCOPE_RANK = (s: string) => (/too big/i.test(s) ? 2 : /tight/i.test(s) ? 1 : /fit/i.test(s) ? 0 : 1);
const MAX = 4;

type Done = IdeaCheck & { result: IdeaResult };

function Bullets({ items, max = 5 }: { items: string[]; max?: number }) {
  if (!items.length) return <span className="muted">—</span>;
  const extra = items.length - max;
  return (
    <ul className="cmp-list">
      {items.slice(0, max).map((t, i) => (
        <li key={i}>{t}</li>
      ))}
      {extra > 0 && <li className="muted">+{extra} more on the full check</li>}
    </ul>
  );
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { ids = "" } = await searchParams;
  const wanted = [...new Set(ids.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX);
  const loaded = await Promise.all(wanted.map((id) => getIdea(id)));
  const ideas = loaded
    .filter((c): c is Done => c !== null && c.state === "done" && Boolean(c.result))
    .map((c, i) => ({ c, i }))
    .sort((a, b) => RANK[a.c.result.verdict] - RANK[b.c.result.verdict] || SCOPE_RANK(a.c.result.scope.assessment) - SCOPE_RANK(b.c.result.scope.assessment) || a.i - b.i)
    .map((x) => x.c);
  const missing = wanted.length - ideas.length;

  const reportIds = [...new Set(ideas.map((c) => c.reportId).filter((x): x is string => Boolean(x)))];
  const reports = await Promise.all(reportIds.map((id) => getReport(id)));
  const reportAt = new Map(reports.filter(Boolean).map((r) => [r!.id, r!.generatedAt]));
  const bestRank = ideas.length ? RANK[ideas[0].result.verdict] : 0;
  const tied = ideas.filter((c) => RANK[c.result.verdict] === bestRank).length;

  const rows: { label: string; cell: (c: Done) => React.ReactNode }[] = [
    {
      label: "Verdict",
      cell: (c) => (
        <div className={`idea-verdict compact v-${c.result.verdict}`}>
          <span className="idea-verdict-label">{LABEL[c.result.verdict]}</span>
        </div>
      ),
    },
    { label: "Short answer", cell: (c) => <p className="cmp-headline">{c.result.headline}</p> },
    { label: "The pitch", cell: (c) => <p className="idea-pitch cmp-pitch">&ldquo;{c.input.pitch}&rdquo;</p> },
    {
      label: "Suggested price",
      cell: (c) => (
        <>
          <b className="num cmp-big">{c.result.pricing.suggested || "—"}</b>
          {c.input.price && <span className="muted cmp-sub">You planned {c.input.price}</span>}
        </>
      ),
    },
    {
      label: "Scope",
      cell: (c) => (
        <>
          <b className={`cmp-big scope-${SCOPE_RANK(c.result.scope.assessment)}`}>{c.result.scope.assessment || "—"}</b>
          <span className="muted cmp-sub">{[c.input.team, c.input.timeline, c.input.engine].filter(Boolean).join(" · ") || "No team or timeline given"}</span>
        </>
      ),
    },
    {
      label: "On the board",
      cell: (c) =>
        c.result.boardFit.length ? (
          <ul className="cmp-fit">
            {c.result.boardFit.slice(0, 4).map((b, i) => (
              <li key={i}>
                <span className={`vpill v-${b.verdict}`}>{LABEL[b.verdict]}</span> {b.category}
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted">—</span>
        ),
    },
    {
      label: "Comparable games",
      cell: (c) =>
        c.result.comparables.length ? (
          <ul className="cmp-list cmp-games">
            {c.result.comparables.slice(0, 5).map((g) => (
              <li key={g.name}>
                <a href={g.appid ? steamdbApp(g.appid) : steamdbSearch(g.name)} target="_blank" rel="noreferrer">
                  {g.name}
                </a>
                {g.price && <span className="muted num"> {g.price}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted">—</span>
        ),
    },
    { label: "Strengths", cell: (c) => <Bullets items={c.result.strengths} /> },
    { label: "Risks", cell: (c) => <Bullets items={c.result.risks} /> },
    { label: "Sharpen the hook", cell: (c) => <Bullets items={c.result.sharpen} max={3} /> },
    { label: "Next steps", cell: (c) => <Bullets items={c.result.nextSteps} max={3} /> },
    {
      label: "Checked",
      cell: (c) => (
        <span className="muted cmp-sub">
          {fmtDate(c.finishedAt ?? c.createdAt)}
          {c.reportId && reportAt.get(c.reportId) && (
            <>
              <br />
              against the <Link href={`/?run=${c.reportId}`}>{fmtDate(reportAt.get(c.reportId)!).replace(/,? \d{1,2}:\d{2}.*$/, "")} report</Link>
            </>
          )}
        </span>
      ),
    },
  ];

  return (
    <main>
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden>▲</span>
          <div>
            <h1>Compare ideas</h1>
            <p className="muted">Saved idea checks side by side, best verdict first.</p>
          </div>
        </div>
        <Link className="nav-link" href="/idea">← Back to Check my idea</Link>
      </header>

      {missing > 0 && (
        <p className="banner">
          {missing === 1 ? "One of the picked checks isn't" : `${missing} of the picked checks aren't`} finished or no longer exist{missing === 1 ? "s" : ""}, so{" "}
          {missing === 1 ? "it's" : "they're"} left out.
        </p>
      )}

      {ideas.length < 2 ? (
        <section className="panel">
          <p className="muted">
            Pick at least two finished checks to compare. On <Link href="/idea">Check my idea</Link>, tick them in the Past checks list and press
            Compare.
          </p>
        </section>
      ) : (
        <>
          <ol className="cmp-rank" style={{ ["--n" as string]: ideas.length }}>
            {ideas.map((c, i) => (
              <li key={c.id} className={`cmp-card v-${c.result.verdict}`}>
                <span className="cmp-pos num" aria-hidden>
                  {i + 1}
                </span>
                {i === 0 && tied === 1 && <span className="cmp-best">Strongest</span>}
                <Link href={`/idea?id=${c.id}`} className="cmp-name">
                  {ideaTitle(c, 70)}
                </Link>
                <span className="cmp-meta">
                  <span className={`vpill v-${c.result.verdict}`}>{LABEL[c.result.verdict]}</span>
                  {c.result.pricing.suggested && <span className="num">{c.result.pricing.suggested}</span>}
                  {c.result.scope.assessment && <span>{c.result.scope.assessment}</span>}
                </span>
              </li>
            ))}
          </ol>
          {tied > 1 && <p className="muted small-note cmp-tie">{tied} ideas share the best verdict; read the risks and scope rows to separate them.</p>}
          {reportIds.length > 1 && (
            <p className="banner small-banner">
              These were scored against different reports, so part of the difference may be the market moving. Use <b>Check again</b> on the older ones
              to score them against the latest report.
            </p>
          )}

          <p className="muted small-note cmp-swipe">Swipe sideways to see every idea.</p>
          <section className="panel cmp-panel">
            <div className="cmp-scroll">
              <table className="cmp" style={{ ["--n" as string]: ideas.length }}>
                <thead>
                  <tr>
                    <th scope="col" className="cmp-corner">
                      <span className="sr-only">Detail</span>
                    </th>
                    {ideas.map((c) => (
                      <th key={c.id} scope="col">
                        <Link href={`/idea?id=${c.id}`}>{ideaTitle(c, 60)}</Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label}>
                      <th scope="row">{r.label}</th>
                      {ideas.map((c) => (
                        <td key={c.id}>{r.cell(c)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <p className="fine muted">Revenue and unit figures in the checks are third-party estimates. Comparing costs nothing; it only reads saved checks.</p>
        </>
      )}
    </main>
  );
}
