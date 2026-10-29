import { fmtPace } from "@/components/MeasuredStrip";
import { AI_LEVELS, AI_USES } from "@/lib/ai-shared";
import type { AiGroup, AiMeasured } from "@/lib/ai";
import { MIN_AI_GAMES } from "@/lib/ai";
import { steamdbApp } from "@/lib/steam";

/**
 * "AI on Steam": how games that disclose AI use do against games that don't, by severity and by kind
 * of use (lib/ai.ts). `view="china"` measures the same games with Chinese players (share of reviews
 * in Chinese, Chinese reviewers' positive share). One hue for bars; severity pills step one hue too.
 */

const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function AiPanel({ m, view = "steam", id = "ai" }: { m: AiMeasured | null; view?: "steam" | "china"; id?: string }) {
  const china = view === "china";
  const value = (g: AiGroup) => (china ? g.zhShare : g.medianPace);
  const enough = (g: AiGroup) => (china ? g.zhN : g.paced) >= MIN_AI_GAMES;
  const show = (g: AiGroup) => (china ? (g.zhShare !== undefined ? pct(g.zhShare) : "–") : g.medianPace !== undefined ? `${fmtPace(g.medianPace)}/day` : "–");
  const second = (g: AiGroup) => (china ? (g.zhPositive !== undefined ? `${g.zhPositive}% positive in Chinese` : "") : g.medianPositive !== undefined ? `${g.medianPositive}% positive` : "");
  const rows = m?.byLevel ?? [];
  const max = Math.max(0.0001, ...rows.filter((r) => enough(r.group)).map((r) => value(r.group) ?? 0));
  const ratio = m && enough(m.withAi) && enough(m.withoutAi) && value(m.withoutAi) ? value(m.withAi)! / value(m.withoutAi)! : undefined;

  return (
    <section className="panel" id={id}>
      <div className="ai-head">
        <h2>{china ? "AI games with Chinese players" : "AI on Steam: how disclosed games do"}</h2>
        <span className="kind kind-data">Data</span>
      </div>
      {!m || m.known < 2 * MIN_AI_GAMES ? (
        <p className="muted">
          Steam has no AI tag; developers fill in an <b>AI Generated Content Disclosure</b> on the store page. The app reads it for every game in the daily store lists from
          now on (a few dozen a day, then only new ones), so these numbers fill in over the next few reports.
        </p>
      ) : (
        <>
          <p className="muted small">
            Steam has no AI tag: this reads the <b>AI Generated Content Disclosure</b> on the store pages of {m.known} weekly top sellers and popular new indie releases
            (last {m.windowDays} days) and sorts each developer&apos;s own words into what AI was used for and how heavily.{" "}
            {china ? "Measured with Chinese players: the share of reviews written in Simplified Chinese, and how many of those are positive." : "Review pace is reviews per day since release (new indie releases)."}
          </p>
          <div className="tiles ai-tiles">
            {m.share.top && (
              <div className="tile">
                <span className="tile-label">Top sellers with AI</span>
                <span className="tile-value num">{pct(m.share.top.yes / m.share.top.of)}</span>
                <span className="tile-sub">{m.share.top.yes} of {m.share.top.of} disclose AI use</span>
              </div>
            )}
            {m.share.new && (
              <div className="tile">
                <span className="tile-label">New indie releases with AI</span>
                <span className="tile-value num">{pct(m.share.new.yes / m.share.new.of)}</span>
                <span className="tile-sub">{m.share.new.yes} of {m.share.new.of} disclose AI use</span>
              </div>
            )}
            {ratio !== undefined && (
              <div className="tile">
                <span className="tile-label">{china ? "Chinese share, AI vs not" : "Review pace, AI vs not"}</span>
                <span className="tile-value num">{ratio.toFixed(1)}×</span>
                <span className="tile-sub">
                  {show(m.withAi)} with AI vs {show(m.withoutAi)} without
                </span>
              </div>
            )}
            {(china ? m.withAi.zhPositive !== undefined && m.withoutAi.zhPositive !== undefined : m.withAi.medianPositive !== undefined && m.withoutAi.medianPositive !== undefined) && (
              <div className="tile">
                <span className="tile-label">{china ? "Chinese reviews positive" : "Reviews positive"}</span>
                <span className="tile-value num">
                  {china ? m.withAi.zhPositive : m.withAi.medianPositive}% <span className="ai-vs">vs {china ? m.withoutAi.zhPositive : m.withoutAi.medianPositive}%</span>
                </span>
                <span className="tile-sub">median, with AI vs without</span>
              </div>
            )}
          </div>

          <div className="grid-2 ai-two">
            <div>
              <h3 className="glance-h">By how much AI is used</h3>
              <div className="ai-levels">
                {rows.map(({ level, group }) => (
                  <div key={level} className="ai-level-row" title={`${AI_LEVELS[level].label}: ${group.n} games · ${show(group)}${second(group) ? ` · ${second(group)}` : ""}`}>
                    <span className="ai-level-name">
                      <span className={`ai-pill ai-l-${level}`}>{AI_LEVELS[level].label}</span>
                      <span className="muted small">{AI_LEVELS[level].blurb}</span>
                    </span>
                    <span className="cn-bar-track">{enough(group) && <span className={`cn-bar${level === "none" ? " ai-base" : ""}`} style={{ width: `${((value(group) ?? 0) / max) * 100}%` }} />}</span>
                    <span className="ai-level-val num">
                      {enough(group) ? show(group) : <span className="muted">few games</span>}
                      <span className="muted"> · {group.n}</span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="ai-key">
                <span>
                  {china ? "Median share of reviews in Simplified Chinese" : "Median reviews per day since release, new indie releases"} · number of games. Shown with {MIN_AI_GAMES}+ games.
                </span>
              </p>
            </div>
            <div>
              <h3 className="glance-h">What AI is used for</h3>
              {m.byUse.length ? (
                <div className="ai-uses">
                  {m.byUse.map(({ use, group }) => (
                    <div key={use} className="cn-bar-row" title={`${AI_USES[use]}: ${group.n} of ${m.disclosed} disclosed games${second(group) ? ` · ${second(group)}` : ""}`}>
                      <span className="cn-bar-label">{AI_USES[use]}</span>
                      <span className="cn-bar-track">
                        <span className="cn-bar" style={{ width: `${(group.n / Math.max(1, m.disclosed)) * 100}%` }} />
                      </span>
                      <span className="cn-bar-val num">
                        {group.n}
                        <span className="muted"> · {enough(group) ? show(group) : "few"}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">No disclosures yet.</p>
              )}
              <p className="ai-key">
                <span>Disclosed games naming each use (a game can name several) · {china ? "their median Chinese share" : "their median review pace"}.</span>
              </p>
            </div>
          </div>

          {m.games.length > 0 && (
            <details className="ai-games">
              <summary>
                The {m.games.length} disclosed game{m.games.length === 1 ? "" : "s"}, heaviest use first, with what the developers wrote
              </summary>
              <ul>
                {m.games.map((g) => (
                  <li key={g.appid}>
                    <div className="ai-game-head">
                      <a href={steamdbApp(g.appid)} target="_blank" rel="noreferrer">
                        {g.name}
                      </a>
                      <span className={`ai-pill ai-l-${g.level}`}>{AI_LEVELS[g.level].label}</span>
                      {g.uses.map((u) => (
                        <span key={u} className="tag">
                          {AI_USES[u]}
                        </span>
                      ))}
                      <span className="muted small num">
                        {g.reviews ? `${g.reviews.toLocaleString("en-US")} reviews` : ""}
                        {g.positivePct !== undefined ? ` · ${g.positivePct}% positive` : ""}
                        {china && g.zhShare !== undefined ? ` · ${pct(g.zhShare)} in Chinese` : ""}
                      </span>
                    </div>
                    {g.text && <p className="ai-quote">&ldquo;{g.text}&rdquo;</p>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="fine muted">
            Sorted from each developer&apos;s own words by keywords, so it&apos;s a reading of the disclosure, not a check of the game. Small samples: compare groups loosely.
          </p>
        </>
      )}
    </section>
  );
}
