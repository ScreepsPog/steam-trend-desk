import Link from "next/link";
import { IdeaReact } from "@/components/IdeaParts";
import ChinaFit from "@/components/ChinaFit";
import MeasuredComparables from "@/components/MeasuredComparables";
import type { Comparables } from "@/lib/measured";
import type { Pitch, PitchIdea, PitchResult } from "@/lib/pitch";
import { steamdbApp } from "@/lib/steam";
import type { Verdict } from "@/lib/types";

/** One generated game idea, in full: seed, twist, loop, scores, evidence, nearest games, directions. */

const FIT = { fits: { label: "Fits solo", cls: "v-build" }, tight: { label: "Tight for solo", cls: "v-careful" }, stretch: { label: "A stretch solo", cls: "v-avoid" } } as const;
const SCOPE_MAX = 24;

function Cites({ ids, sources }: { ids?: number[]; sources: PitchResult["sources"] }) {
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

/** A 1–10 score as ten blocks. */
export function ScoreBar({ label, score, why }: { label: string; score: number; why?: string }) {
  return (
    <div className="gi-score">
      <div className="gi-score-head">
        <span className="tile-label">{label}</span>
        <b className="num">
          {score}
          <span className="muted">/10</span>
        </b>
      </div>
      <div className="gi-blocks" role="img" aria-label={`${label}: ${score} out of 10`}>
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} className={i < score ? "on" : undefined} />
        ))}
      </div>
      {why && <p className="gi-score-why">{why}</p>}
    </div>
  );
}

/** "8–12" → [8, 12]; "10" → [10, 10]. */
function monthRange(s: string): [number, number] | null {
  const n = (s.match(/\d+(\.\d+)?/g) ?? []).map(Number).filter((x) => x > 0 && x <= 60);
  if (!n.length) return null;
  return [Math.min(...n), Math.max(...n)];
}

function ScopeBar({ scope }: { scope: PitchIdea["scope"] }) {
  const r = monthRange(scope.months);
  const fit = FIT[scope.fit];
  const x = (m: number) => `${(Math.min(m, SCOPE_MAX) / SCOPE_MAX) * 100}%`;
  return (
    <div className="gi-scope">
      <div className="gi-score-head">
        <span className="tile-label">Solo build time</span>
        <span className={`vpill ${fit.cls}`}>{fit.label}</span>
      </div>
      {r ? (
        <>
          <div className="gi-scope-track" role="img" aria-label={`About ${scope.months} months for one person`}>
            {[6, 12, 18].map((m) => (
              <span key={m} className="gi-scope-tick" style={{ left: x(m) }} aria-hidden />
            ))}
            <span className={`gi-scope-band ${fit.cls}`} style={{ left: x(r[0]), width: `max(8px, calc(${x(r[1])} - ${x(r[0])}))` }} />
          </div>
          <div className="gi-scope-scale" aria-hidden>
            <span>0</span>
            <span>6</span>
            <span>12</span>
            <span>18</span>
            <span>24 mo</span>
          </div>
          <p className="gi-score-why">
            <b className="num">{scope.months} months</b> for one person in Unreal.
          </p>
        </>
      ) : (
        <p className="gi-score-why">{scope.months}</p>
      )}
    </div>
  );
}

export default function IdeaCard({
  pitch,
  index,
  idea,
  eyebrow,
  comparables,
  boardVerdict,
  basedOnTitle,
}: {
  pitch: Pitch;
  index: number;
  idea: PitchIdea;
  eyebrow: string;
  comparables: Comparables | null;
  boardVerdict?: Verdict;
  basedOnTitle?: string;
}) {
  const sources = pitch.result?.sources ?? [];
  return (
    <article className="panel gi-card" id={`idea-${index + 1}`}>
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="gi-title">{idea.title}</h2>
      <p className="gi-hook">{idea.hook}</p>
      <div className="gi-base">
        <span className="muted small">Stands on</span>
        {boardVerdict ? (
          <a href="/#board" className={`vpill v-${boardVerdict}`} title={`On today's board as ${boardVerdict}`}>
            {idea.base.category}
          </a>
        ) : (
          <span className="tag">{idea.base.category}</span>
        )}
        {idea.base.tags.map((t) => (
          <span key={t} className="tag">
            {t}
          </span>
        ))}
        {basedOnTitle && pitch.result?.ideas[index]?.basedOn && (
          <Link className="small-note" href={`/ideas?id=${idea.basedOn}`}>
            Developed from the idea of the day “{basedOnTitle}”
          </Link>
        )}
      </div>

      <div className="gi-grid">
        <div className="gi-main">
          <p className="gi-pitch">{idea.pitch}</p>
          <div className="gi-twist">
            <span className="tile-label">The twist</span>
            <p>{idea.twist}</p>
          </div>
          {idea.loop.length > 0 && (
            <div>
              <span className="tile-label">Core loop</span>
              <ol className="gi-loop">
                {idea.loop.map((s, i) => (
                  <li key={i}>
                    <span className="gi-loop-n num">{i + 1}</span>
                    {s}
                  </li>
                ))}
                <li className="gi-loop-back" aria-label="and repeat">
                  ↺
                </li>
              </ol>
            </div>
          )}
          {idea.moment && (
            <p className="gi-moment">
              <span className="tile-label">The 5-second clip</span> {idea.moment}
            </p>
          )}
        </div>
        <aside className="gi-side">
          <ScoreBar label="Originality" score={idea.originality.score} why={idea.originality.why} />
          <ScoreBar label="Chance of success" score={idea.success.score} why={idea.success.why} />
          <ScopeBar scope={idea.scope} />
          <dl className="gi-facts">
            {idea.price && (
              <>
                <dt>Price</dt>
                <dd className="num">{idea.price}</dd>
              </>
            )}
            {idea.audience && (
              <>
                <dt>Who buys it</dt>
                <dd>{idea.audience}</dd>
              </>
            )}
            {idea.scope.unreal && (
              <>
                <dt>In Unreal</dt>
                <dd>{idea.scope.unreal}</dd>
              </>
            )}
            {idea.scope.cut && (
              <>
                <dt>Cut first</dt>
                <dd>{idea.scope.cut}</dd>
              </>
            )}
          </dl>
        </aside>
      </div>

      {idea.why.length > 0 && (
        <section className="gi-sec">
          <h3 className="glance-h">Why it could work</h3>
          <ul className="findings gi-why-list">
            {idea.why.map((w, i) => (
              <li key={i}>
                <span className={`kind kind-${w.kind}`}>{w.kind === "data" ? "Data" : "Opinion"}</span>
                <span>
                  {w.point} <Cites ids={w.sources} sources={sources} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid-2 gi-two">
        <section className="gi-sec">
          <h3 className="glance-h">Nearest games, and how this differs</h3>
          {idea.originality.nearest.length ? (
            <ul className="gi-nearest">
              {idea.originality.nearest.map((n, i) => (
                <li key={i}>
                  <b>
                    {n.appid ? (
                      <a href={steamdbApp(n.appid)} target="_blank" rel="noreferrer" title="Open on SteamDB">
                        {n.name}
                      </a>
                    ) : (
                      n.name
                    )}
                  </b>
                  <span>{n.differs}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No close match found.</p>
          )}
        </section>
        {comparables ? (
          <MeasuredComparables c={comparables} verdict={boardVerdict ?? "consider"} />
        ) : (
          <section className="gi-sec">
            <h3 className="glance-h">Closest new indie releases on Steam</h3>
            <p className="muted small">Not enough saved store data with these tags yet.</p>
          </section>
        )}
      </div>

      <div className="grid-2 gi-two">
        <section className="gi-sec">
          <h3 className="glance-h">Left to you</h3>
          {idea.open.length > 0 && (
            <ul className="gi-open">
              {idea.open.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
          )}
          {idea.directions.length > 0 && (
            <div className="gi-dirs">
              {idea.directions.map((d, i) => (
                <div key={i} className="gi-dir">
                  <span className="gi-dir-n num">{String.fromCharCode(65 + i)}</span>
                  <div>
                    <b>{d.name}</b>
                    <p>{d.sketch}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="gi-sec">
          {idea.prototype && (
            <>
              <h3 className="glance-h">Prototype first (2 weeks)</h3>
              <p>{idea.prototype}</p>
            </>
          )}
          {idea.risks.length > 0 && (
            <>
              <h3 className="glance-h">Risks</h3>
              <ul className="gi-risks">
                {idea.risks.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {idea.china && (
        <ChinaFit fit={idea.china.fit} cls="gi-china">
          <p>{idea.china.note}</p>
          {idea.china.blend && (
            <p>
              <b>For both audiences:</b> {idea.china.blend}
            </p>
          )}
        </ChinaFit>
      )}

      <footer className="gi-foot">
        <IdeaReact id={pitch.id} index={index} initial={pitch.feedback?.[index]} />
        <Link className="nav-link" href={`/idea?pitch=${pitch.id}.${index}#form`}>
          Check this idea →
        </Link>
      </footer>
    </article>
  );
}
