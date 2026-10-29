import { fmtPace } from "@/components/MeasuredStrip";
import type { ChinaMeasured } from "@/lib/china";

/** Charts for the China page's measured section (Valve data). One hue; values labelled; hover adds detail. */

export const pct = (x: number) => `${Math.round(x * 100)}%`;
const ceilTo = (x: number, step: number) => Math.max(step, Math.ceil(x / step) * step);

/** Share of reviews written in Simplified Chinese, by Steam tag: horizontal bars, highest first. */
export function TagShareBars({ rows, max = 12 }: { rows: ChinaMeasured["byTag"]; max?: number }) {
  const shown = rows.slice(0, max);
  const top = ceilTo(Math.max(...shown.map((r) => r.share)), 0.1);
  return (
    <div className="cn-bars" role="list">
      {shown.map((r) => (
        <div key={r.tag} className="cn-bar-row" role="listitem" title={`${r.tag}: median ${pct(r.share)} of reviews in Simplified Chinese across ${r.n} games`}>
          <span className="cn-bar-label">{r.tag}</span>
          <span className="cn-bar-track">
            <span className="cn-bar" style={{ width: `${(r.share / top) * 100}%` }} />
          </span>
          <span className="cn-bar-val num">
            {pct(r.share)}
            <span className="muted"> · {r.n}</span>
          </span>
        </div>
      ))}
      <p className="lp-key">
        <span>Median share of a game&apos;s reviews written in Simplified Chinese · number of games measured. Scale 0–{pct(top)}.</span>
      </p>
    </div>
  );
}

/** Review pace of new indie releases with and without Simplified Chinese. */
export function PaceCompare({ pace }: { pace: NonNullable<ChinaMeasured["pace"]> }) {
  const top = Math.max(pace.with.pace, pace.without.pace, 0.1);
  const ratio = pace.without.pace > 0 ? pace.with.pace / pace.without.pace : 0;
  const rows = [
    { label: "With Simplified Chinese", ...pace.with },
    { label: "Without", ...pace.without },
  ];
  return (
    <div className="cn-pace">
      <p className="cn-pace-head">
        {ratio > 0 && (
          <>
            <b className="num">{ratio.toFixed(1)}×</b> the review pace
          </>
        )}
      </p>
      {rows.map((r) => (
        <div key={r.label} className="cn-bar-row" title={`${r.label}: median ${fmtPace(r.pace)} reviews/day across ${r.n} new indie releases`}>
          <span className="cn-bar-label">{r.label}</span>
          <span className="cn-bar-track">
            <span className="cn-bar" style={{ width: `${(r.pace / top) * 100}%` }} />
          </span>
          <span className="cn-bar-val num">
            {fmtPace(r.pace)}/day<span className="muted"> · {r.n}</span>
          </span>
        </div>
      ))}
      <p className="lp-key">
        <span>Median reviews per day since release, popular new indie releases · number of games. Games that add Chinese are often bigger productions too, so read it as a pattern, not proof.</span>
      </p>
    </div>
  );
}
