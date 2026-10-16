"use client";

import { useEffect, useRef, useState } from "react";
import { shortDay } from "@/lib/format";
import type { Verdict } from "@/lib/types";

/** Charts for the /trends page. Plain SVG; hover shows the day's numbers. */

const ORDER: Verdict[] = ["build", "consider", "careful", "avoid"];
const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };

/** About five evenly spaced day labels, always including the first and last day. */
function ticks(n: number, w = 900) {
  if (n <= 1) return [0];
  const want = Math.min(n, w < 500 ? 3 : 6);
  const out = new Set<number>();
  for (let k = 0; k < want; k++) out.add(Math.round((k * (n - 1)) / (want - 1)));
  return [...out];
}

/** Draws at the container's real width so text stays readable on a phone instead of shrinking with the SVG. */
function useWidth(fallback = 900) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function Tip({ x, w, children }: { x: number; w: number; children: React.ReactNode }) {
  // Keep the tooltip inside the chart: anchor left, centre or right depending on position.
  const side = x < w * 0.25 ? "l" : x > w * 0.75 ? "r" : "c";
  return (
    <div className={`tc-tip tc-tip-${side}`} style={{ left: `${(x / w) * 100}%` }} role="status">
      {children}
    </div>
  );
}

/** How many categories sat at each verdict, day by day (stacked bars, Build at the bottom). */
export function MixChart({ days, mix }: { days: string[]; mix: Record<Verdict, number>[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  const H = W < 500 ? 170 : 200;
  const PL = 28;
  const PB = 24;
  const PT = 8;
  const max = Math.max(1, ...mix.map((m) => ORDER.reduce((s, v) => s + m[v], 0)));
  const step = (W - PL) / Math.max(days.length, 1);
  const bw = Math.max(2, Math.min(28, step - 2));
  const y = (n: number) => PT + (H - PT - PB) * (1 - n / max);
  const gridVals = [...new Set([0, Math.round(max / 2), max])];

  return (
    <div className="tc-wrap" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} className="tc-svg" role="img" aria-label="Board mix by day: number of categories at each verdict" onMouseLeave={() => setHover(null)}>
        {gridVals.map((g) => (
          <g key={g}>
            <line x1={PL} x2={W} y1={y(g)} y2={y(g)} className="tc-grid" />
            <text x={PL - 6} y={y(g) + 4} className="tc-axis" textAnchor="end">
              {g}
            </text>
          </g>
        ))}
        {mix.map((m, i) => {
          const x = PL + i * step + (step - bw) / 2;
          let acc = 0;
          return (
            <g key={days[i]} className={hover === i ? "tc-col on" : "tc-col"}>
              {ORDER.map((v) => {
                const n = m[v];
                if (!n) return null;
                const y0 = y(acc);
                acc += n;
                const y1 = y(acc);
                // 2px surface gap between stacked segments.
                return <rect key={v} x={x} y={y1 + 1} width={bw} height={Math.max(1, y0 - y1 - 2)} rx={Math.min(3, bw / 3)} className={`tc-seg v-${v}`} />;
              })}
              <rect x={PL + i * step} y={0} width={step} height={H - PB} className="tc-hit" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}>
                <title>{`${shortDay(days[i])}: ${ORDER.map((v) => `${LABEL[v]} ${m[v]}`).join(", ")}`}</title>
              </rect>
            </g>
          );
        })}
        {ticks(days.length, W).map((i) => (
          <text key={i} x={PL + i * step + step / 2} y={H - 6} className="tc-axis" textAnchor="middle">
            {shortDay(days[i])}
          </text>
        ))}
      </svg>
      {hover !== null && (
        <Tip x={PL + hover * step + step / 2} w={W}>
          <b>{shortDay(days[hover])}</b>
          {ORDER.map((v) => (
            <span key={v} className={`tc-tip-row v-${v}`}>
              <i aria-hidden /> {LABEL[v]} <b className="num">{mix[hover][v]}</b>
            </span>
          ))}
        </Tip>
      )}
    </div>
  );
}

/** One category's verdict over time: Build at the top, Avoid at the bottom; gaps where it was off the board. */
export function StepChart({ days, cells, name }: { days: string[]; cells: (Verdict | null)[]; name: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  const H = 170;
  const PL = W < 500 ? 70 : 78;
  const PB = 24;
  const PT = 12;
  const step = (W - PL - 10) / Math.max(days.length - 1, 1);
  const x = (i: number) => (days.length < 2 ? PL + (W - PL) / 2 : PL + i * step);
  const lane = (H - PT - PB) / 3;
  const y = (v: Verdict) => PT + ORDER.indexOf(v) * lane;

  // Step path, broken where the category was off the board.
  const segs: string[] = [];
  let cur = "";
  cells.forEach((v, i) => {
    if (!v) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur = cur ? `${cur} H${x(i)} V${y(v)}` : `M${x(i)},${y(v)}`;
  });
  if (cur) segs.push(cur);
  // Dots where the verdict changed, and on days it stood alone between gaps (no line to show it).
  const changes = cells
    .map((v, i) => (v && ((cells[i - 1] && cells[i - 1] !== v) || (!cells[i - 1] && !cells[i + 1])) ? i : -1))
    .filter((i) => i >= 0);
  const lastI = cells.length - 1;

  return (
    <div className="tc-wrap" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} className="tc-svg" role="img" aria-label={`${name}: verdict by day`} onMouseLeave={() => setHover(null)}>
        {ORDER.map((v) => (
          <g key={v}>
            <line x1={PL} x2={W} y1={y(v)} y2={y(v)} className="tc-grid" />
            <text x={PL - 10} y={y(v) + 4} className={`tc-lane v-${v}`} textAnchor="end">
              {LABEL[v]}
            </text>
          </g>
        ))}
        {segs.map((d, i) => (
          <path key={i} d={d} className="tc-step" />
        ))}
        {changes.map((i) => (
          <circle key={i} cx={x(i)} cy={y(cells[i]!)} r={5} className={`tc-dot v-${cells[i]}`} />
        ))}
        {cells[lastI] && <circle cx={x(lastI)} cy={y(cells[lastI]!)} r={6} className={`tc-dot now v-${cells[lastI]}`} />}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PT - 6} y2={H - PB + 2} className="tc-cross" />}
        {days.map((d, i) => (
          <rect
            key={d}
            x={x(i) - Math.max(step, 8) / 2}
            y={0}
            width={Math.max(step, 8)}
            height={H - PB}
            className="tc-hit"
            onMouseEnter={() => setHover(i)}
          >
            <title>{`${shortDay(d)}: ${cells[i] ? LABEL[cells[i]!] : "not on the board"}`}</title>
          </rect>
        ))}
        {ticks(days.length, W).map((i) => (
          <text key={i} x={x(i)} y={H - 6} className="tc-axis" textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"}>
            {shortDay(days[i])}
          </text>
        ))}
      </svg>
      {hover !== null && (
        <Tip x={x(hover)} w={W}>
          <b>{shortDay(days[hover])}</b>
          {cells[hover] ? (
            <span className={`tc-tip-row v-${cells[hover]}`}>
              <i aria-hidden /> {LABEL[cells[hover]!]}
            </span>
          ) : (
            <span className="tc-tip-row muted">Not on the board</span>
          )}
        </Tip>
      )}
    </div>
  );
}
