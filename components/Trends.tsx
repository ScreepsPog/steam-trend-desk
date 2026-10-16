import Link from "next/link";
import type { TagRow, Trends as TrendData } from "@/lib/trends";
import type { Verdict } from "@/lib/types";

/** Trends over the last 30 days: verdict timeline per category and tag share among new indie hits. */

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const short = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const W = 180;
const H = 34;
const PAD = 5;

export function Spark({ row, days }: { row: TagRow; days: string[] }) {
  const pts = row.shares
    .map((v, i) => (v == null ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p !== null);
  const max = Math.max(10, ...pts.map((p) => p.v));
  const x = (i: number) => (days.length < 2 ? W / 2 : PAD + (i / (days.length - 1)) * (W - PAD * 2));
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  // Break the line where a day has no Steam data.
  const segments: string[] = [];
  let cur: string[] = [];
  row.shares.forEach((v, i) => {
    if (v == null) {
      if (cur.length) segments.push(cur.join(" "));
      cur = [];
    } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length) segments.push(cur.join(" "));
  const last = pts[pts.length - 1];

  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${row.tag}: ${pts.map((p) => `${short(days[p.i])} ${p.v}%`).join(", ")}`}>
      <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="spark-base" />
      {segments.map((s, i) => (
        <polyline key={i} points={s} className="spark-line" />
      ))}
      {last && <circle cx={x(last.i)} cy={y(last.v)} r={4} className="spark-dot" />}
      {pts.map((p) => (
        <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={9} className="spark-hit">
          <title>{`${short(days[p.i])}: ${p.v}% of new indie hits`}</title>
        </circle>
      ))}
    </svg>
  );
}

export default function Trends({ data }: { data: TrendData }) {
  const { days, verdictRows, tagRows, marketDays } = data;
  const enoughDays = days.length >= 2;

  return (
    <section className="panel trends" id="trends">
      <div className="trends-head">
        <h2>Trends over time</h2>
        <Link className="trends-more" href="/trends">Open full trends →</Link>
      </div>
      <p className="muted small">
        One report per day (the last one each day), for the last {Math.max(days.length, 1)} day{days.length === 1 ? "" : "s"}. Built from saved
        reports, so it costs nothing to keep.
      </p>

      {!enoughDays ? (
        <p className="trends-wait">
          Trends fill in as daily reports build up. There is {days.length} day of reports so far; check back after tomorrow&apos;s 6 AM
          run.
        </p>
      ) : (
        <div className="trends-grid">
          <div>
            <h3 className="glance-h">Category verdicts, day by day</h3>
            <div className="vtl" style={{ ["--cols" as string]: days.length }}>
              <span />
              <span className="vtl-days">
                <span>{short(days[0])}</span>
                <span>{short(days[days.length - 1])}</span>
              </span>
              {verdictRows.map((r) => (
                <div key={r.name} className="vtl-row">
                  <span className="vtl-name" title={r.name}>{r.name}</span>
                  <span className="vtl-cells">
                    {r.cells.map((v, i) => (
                      <span key={i} className={v ? `vtl-cell v-${v}` : "vtl-cell none"} title={`${short(days[i])}: ${v ? LABEL[v] : "not on the board"}`} />
                    ))}
                  </span>
                </div>
              ))}
            </div>
            <ul className="vlegend">
              {(Object.keys(LABEL) as Verdict[]).map((v) => (
                <li key={v} className={`v-${v}`}>
                  <i aria-hidden /> {LABEL[v]}
                </li>
              ))}
              <li className="none-key">
                <i aria-hidden /> Not on the board
              </li>
            </ul>
          </div>

          <div>
            <h3 className="glance-h">Tags among popular new indie releases</h3>
            {marketDays < 2 ? (
              <p className="trends-wait">Tag trends start once two days have saved Steam data ({marketDays} so far).</p>
            ) : (
              <ul className="sparks">
                {tagRows.map((r) => {
                  const known = r.shares.filter((v): v is number => v != null);
                  const now = known[known.length - 1] ?? 0;
                  const delta = now - (known[0] ?? now);
                  return (
                    <li key={r.tag}>
                      <span className="spark-name">{r.tag}</span>
                      <Spark row={r} days={days} />
                      <span className="num spark-now">{now}%</span>
                      <span className={`num spark-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`} title={`Change since ${short(days[r.shares.findIndex((v) => v != null)])}`}>
                        {delta > 0 ? `▲ ${delta}` : delta < 0 ? `▼ ${-delta}` : "■ 0"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="muted tiny">Share of each day&apos;s popular indie releases from the last 90 days that carry the tag. Change is in percentage points.</p>
          </div>
        </div>
      )}
    </section>
  );
}
