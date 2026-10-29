import type { Comparison } from "@/lib/compare";
import { fmtCompact, fmtDate, relative } from "@/lib/format";
import { steamdbApp } from "@/lib/steam";
import type { MarketApp, Verdict } from "@/lib/types";
import Hl from "./Hl";

/** "Since the last report": the researcher's notes beside the measured differences. */

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };

const Pill = ({ v }: { v: Verdict }) => <span className={`vpill v-${v}`}>{LABEL[v]}</span>;

function AppList({ apps, max = 6 }: { apps: MarketApp[]; max?: number }) {
  const shown = apps.slice(0, max);
  return (
    <span className="applist">
      {shown.map((a, i) => (
        <span key={a.appid}>
          {i > 0 && ", "}
          <a href={steamdbApp(a.appid)} target="_blank" rel="noreferrer">{a.name}</a>
        </span>
      ))}
      {apps.length > max && <span className="muted"> and {apps.length - max} more</span>}
    </span>
  );
}

export default function Changes({
  notes,
  cmp,
  title = "Since the last report",
  prevHref,
  showMarket = true,
  prevNoun = "report",
}: {
  notes: string[];
  cmp: Comparison | null;
  title?: string;
  /** Link to the earlier report (default: the daily report at ?run=). */
  prevHref?: string;
  /** The "On Steam" list changes (daily reports only). */
  showMarket?: boolean;
  /** What the earlier one is called in "Compared with the … from". */
  prevNoun?: string;
}) {
  const m = cmp?.market;
  const hasBoard = cmp && (cmp.verdictMoves.length || cmp.added.length || cmp.dropped.length);
  const hasMarket = m && (m.enteredTop.length || m.newIndieHits.length || m.reviewJumps.length);
  if (!notes.length && !cmp) return null;
  const maxJump = m?.reviewJumps.length ? Math.max(...m.reviewJumps.map((j) => j.to - j.from)) : 1;

  return (
    <section className="changed" id="changes">
      <h2>{title}</h2>
      {cmp && (
        <p className="muted small">
          Compared with the {prevNoun} from {fmtDate(cmp.prevAt)} ({relative(cmp.prevAt)}). <a href={prevHref ?? `/?run=${cmp.prevId}`}>Open it</a>
        </p>
      )}
      <div className="changed-grid">
        {notes.length > 0 && (
          <div>
            <h3 className="changed-h">What the research noticed</h3>
            <ul>
              {notes.map((c, i) => (
                <li key={i}>
                  <Hl text={c} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {cmp && (
          <div>
            <h3 className="changed-h">On the category board</h3>
            {!hasBoard && <p className="muted small">No verdicts changed, and the same categories are on the board.</p>}
            {cmp.renamed && (
              <p className="muted small">
                Most categories were named differently this time, so verdicts can&apos;t be matched one to one. Read the lists below as
                &ldquo;this run&rsquo;s board&rdquo; and &ldquo;last run&rsquo;s board&rdquo;.
              </p>
            )}
            {cmp.verdictMoves.length > 0 && (
              <ul className="moves">
                {cmp.verdictMoves.map((mv) => (
                  <li key={mv.name}>
                    <span className={`move-dir ${mv.dir}`} aria-label={mv.dir === "up" ? "better bet" : "weaker bet"}>
                      {mv.dir === "up" ? "▲" : "▼"}
                    </span>
                    <span className="move-name">{mv.name}</span>
                    <span className="move-pills">
                      <Pill v={mv.from} /> <span aria-hidden>→</span> <Pill v={mv.to} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {cmp.added.length > 0 && (
              <p className="small">
                <b>{cmp.renamed ? "This run's board:" : "New on the board:"}</b>{" "}
                {cmp.added.map((c, i) => (
                  <span key={c.name}>
                    {i > 0 && ", "}
                    {c.name} <Pill v={c.verdict} />
                  </span>
                ))}
              </p>
            )}
            {cmp.dropped.length > 0 && (
              <p className="small muted">
                <b>{cmp.renamed ? "Last run's board:" : "No longer on the board:"}</b> {cmp.dropped.map((c) => c.name).join(", ")}
              </p>
            )}

            {showMarket && <h3 className="changed-h">On Steam</h3>}
            {showMarket && !m && <p className="muted small">Steam list changes show up once two reports in a row have the saved Steam data (from the next report on).</p>}
            {m && !hasMarket && <p className="muted small">The weekly top sellers and new indie hits are the same as last time.</p>}
            {m && m.enteredTop.length > 0 && (
              <p className="small">
                <b>Entered the weekly top sellers:</b> <AppList apps={m.enteredTop} />
              </p>
            )}
            {m && m.newIndieHits.length > 0 && (
              <p className="small">
                <b>New among popular indie releases:</b> <AppList apps={m.newIndieHits} />
              </p>
            )}
            {m && m.reviewJumps.length > 0 && (
              <>
                <p className="small"><b>Biggest review gains</b> <span className="muted">(a rough sales signal)</span></p>
                <ul className="jumps">
                  {m.reviewJumps.map((j) => (
                    <li key={j.app.appid} title={`${j.from.toLocaleString("en-US")} → ${j.to.toLocaleString("en-US")} reviews`}>
                      <a href={steamdbApp(j.app.appid)} target="_blank" rel="noreferrer">{j.app.name}</a>
                      <span className="jump-track">
                        <span style={{ width: `${((j.to - j.from) / maxJump) * 100}%` }} />
                      </span>
                      <span className="num">+{fmtCompact(j.to - j.from)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
