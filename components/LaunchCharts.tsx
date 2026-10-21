"use client";

import { useEffect, useRef, useState } from "react";
import { STREAMS, type LaunchResult, type Stream } from "@/lib/launch-shared";

/**
 * Charts for a launch plan (app/launch). Plain SVG at the container's real width, hover for detail,
 * colours from the workstream tokens in app/launch/launch.css (fixed order, labelled everywhere).
 */

const DAY = 86_400_000;
const t = (d: string) => Date.parse(d);
export const fmtDay = (d: string, year = false) =>
  new Date(t(d)).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const todayUtc = () => t(new Date().toLocaleDateString("en-CA"));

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
  const side = x < w * 0.25 ? "l" : x > w * 0.75 ? "r" : "c";
  return (
    <div className={`tc-tip tc-tip-${side}`} style={{ left: `${(x / w) * 100}%` }} role="status">
      {children}
    </div>
  );
}

/** Month ticks between two dates (first of each month), thinned to fit. */
function monthTicks(start: number, end: number, w: number) {
  const out: number[] = [];
  const d = new Date(start);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  while (d.getTime() <= end) {
    out.push(d.getTime());
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  const room = Math.max(1, Math.floor(w / 70));
  const every = Math.ceil(out.length / room);
  return out.filter((_, i) => i % every === 0);
}

/** Phases as bars on a date axis, with events, deadlines and today. */
export function PlanTimeline({ r, start, end }: { r: LaunchResult; start: string; end: string }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<{ x: number; body: React.ReactNode } | null>(null);
  const t0 = Math.min(t(start), ...r.phases.map((p) => t(p.start)));
  const t1 = Math.max(t(end), ...r.phases.map((p) => t(p.end)), ...r.events.map((e) => t(e.endDate ?? e.date)));
  const PL = 8;
  const PR = 8;
  const ROW = 26;
  const top = 6;
  const evY = top + r.phases.length * ROW + 10;
  const H = evY + (r.events.length ? 34 : 6) + 22;
  const x = (ms: number) => PL + ((ms - t0) / Math.max(DAY, t1 - t0)) * (W - PL - PR);
  const now = todayUtc();
  const narrow = W < 560;

  return (
    <div className="tc-wrap" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="tc-svg" role="img" aria-label={`Plan timeline: ${r.phases.map((p) => `${p.name}, ${fmtDay(p.start)} to ${fmtDay(p.end)}`).join("; ")}`}>
        {monthTicks(t0, t1, W).map((m) => (
          <g key={m}>
            <line x1={x(m)} x2={x(m)} y1={top} y2={H - 18} className="tc-grid" />
            <text x={x(m)} y={H - 4} className="tc-axis" textAnchor="middle">
              {new Date(m).toLocaleDateString("en-US", { month: "short", ...(new Date(m).getUTCMonth() === 0 ? { year: "2-digit" } : {}), timeZone: "UTC" })}
            </text>
          </g>
        ))}
        {r.phases.map((p, i) => {
          const x0 = x(t(p.start));
          const x1 = Math.max(x0 + 6, x(t(p.end) + DAY));
          const y = top + i * ROW;
          const label = p.name;
          const textW = label.length * 6.4 + 14;
          const fits = x1 - x0 > textW;
          const outLeft = x1 + textW > W - PR;
          return (
            <g
              key={p.id}
              className="lp-phase"
              tabIndex={0}
              onMouseEnter={() => setHover({ x: (x0 + x1) / 2, body: <PhaseTip p={p} /> })}
              onFocus={() => setHover({ x: (x0 + x1) / 2, body: <PhaseTip p={p} /> })}
              onBlur={() => setHover(null)}
            >
              <rect x={x0} y={y} width={x1 - x0} height={ROW - 6} rx={3} className="lp-phase-bar" />
              <text
                x={fits ? x0 + 8 : outLeft ? x0 - 6 : x1 + 6}
                y={y + ROW / 2 - 2}
                className={fits ? "lp-phase-label in" : "lp-phase-label"}
                dominantBaseline="middle"
                textAnchor={!fits && outLeft ? "end" : "start"}
              >
                {label}
              </text>
            </g>
          );
        })}
        {r.events.map((e, i) => {
          const ex = x(t(e.date));
          const ex1 = e.endDate ? x(t(e.endDate) + DAY) : ex;
          const dx = e.deadline ? x(t(e.deadline)) : null;
          return (
            <g
              key={i}
              className="lp-event"
              tabIndex={0}
              onMouseEnter={() => setHover({ x: ex, body: <EventTip e={e} /> })}
              onFocus={() => setHover({ x: ex, body: <EventTip e={e} /> })}
              onBlur={() => setHover(null)}
            >
              {dx !== null && <line x1={dx} x2={ex} y1={evY + 8} y2={evY + 8} className="lp-deadline-link" />}
              {dx !== null && <circle cx={dx} cy={evY + 8} r={3.5} className="lp-deadline" />}
              {ex1 - ex > 4 ? <rect x={ex} y={evY + 3} width={ex1 - ex} height={10} rx={2} className="lp-event-span" /> : null}
              <path d={`M${ex} ${evY + 1} l7 7 l-7 7 l-7 -7 z`} className="lp-event-mark" />
              {!narrow && (
                <text x={ex} y={evY + 28} className="tc-axis" textAnchor={ex > W - 80 ? "end" : ex < 80 ? "start" : "middle"}>
                  {e.name.length > 22 ? `${e.name.slice(0, 21)}…` : e.name}
                </text>
              )}
            </g>
          );
        })}
        {now >= t0 && now <= t1 && (
          <g>
            <line x1={x(now)} x2={x(now)} y1={0} y2={H - 18} className="lp-today" />
            <text x={x(now) + 4} y={H - 22} className="lp-today-label">
              Today
            </text>
          </g>
        )}
      </svg>
      {hover && (
        <Tip x={hover.x} w={W}>
          {hover.body}
        </Tip>
      )}
      <p className="lp-key">
        <span>
          <i className="lp-key-phase" /> Phase
        </span>
        {r.events.length > 0 && (
          <span>
            <i className="lp-key-event" /> Event
          </span>
        )}
        {r.events.some((e) => e.deadline) && (
          <span>
            <i className="lp-key-deadline" /> Submission deadline
          </span>
        )}
      </p>
    </div>
  );
}

function PhaseTip({ p }: { p: LaunchResult["phases"][number] }) {
  return (
    <>
      <b>{p.name}</b>
      <div className="tc-tip-row">
        {fmtDay(p.start)} – {fmtDay(p.end, true)}
      </div>
      <div className="lp-tip-text">{p.goal}</div>
    </>
  );
}

function EventTip({ e }: { e: LaunchResult["events"][number] }) {
  return (
    <>
      <b>{e.name}</b>
      <div className="tc-tip-row">
        {fmtDay(e.date)}
        {e.endDate ? ` – ${fmtDay(e.endDate, true)}` : ""}
      </div>
      {e.deadline && <div className="tc-tip-row">Submit by {fmtDay(e.deadline, true)}</div>}
      <div className="lp-tip-text">{e.fit}</div>
    </>
  );
}

const fmtN = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

/** Wishlist goals over time: a step line; filled dots are sourced, hollow ones are the plan's own judgement. */
export function WishlistChart({ points, current }: { points: LaunchResult["wishlists"]; current?: number }) {
  const [ref, W] = useWidth(600);
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 1) return null;
  const H = 190;
  const PL = 40;
  const PR = 14;
  const PT = 12;
  const PB = 24;
  const t0 = t(points[0].date);
  const t1 = Math.max(t0 + DAY, t(points[points.length - 1].date));
  const max = Math.max(1, ...points.map((p) => p.target), current ?? 0);
  const niceMax = (() => {
    const mag = 10 ** Math.floor(Math.log10(max));
    return Math.ceil(max / mag) * mag;
  })();
  const x = (ms: number) => PL + ((ms - t0) / (t1 - t0)) * (W - PL - PR);
  const y = (n: number) => PT + (H - PT - PB) * (1 - n / niceMax);
  let d = "";
  points.forEach((p, i) => {
    const px = x(t(p.date));
    const py = y(p.target);
    d += i === 0 ? `M${px} ${py}` : ` H${px} V${py}`;
  });
  const grid = [0, niceMax / 2, niceMax];

  return (
    <div className="tc-wrap" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="tc-svg" role="img" aria-label={`Wishlist goals: ${points.map((p) => `${fmtN(p.target)} by ${fmtDay(p.date)}`).join(", ")}`}>
        {grid.map((g) => (
          <g key={g}>
            <line x1={PL} x2={W - PR} y1={y(g)} y2={y(g)} className="tc-grid" />
            <text x={PL - 6} y={y(g) + 4} className="tc-axis" textAnchor="end">
              {fmtN(g)}
            </text>
          </g>
        ))}
        <path d={`${d} V${y(0)} H${x(t0)} Z`} className="lp-wl-area" />
        <path d={d} className="lp-wl-line" />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(t(p.date))} cy={y(p.target)} r={hover === i ? 6 : 4.5} className={p.kind === "data" ? "lp-wl-dot" : "lp-wl-dot open"} />
            <rect
              x={x(t(p.date)) - 14}
              y={PT}
              width={28}
              height={H - PT - PB}
              className="tc-hit"
              tabIndex={0}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${fmtN(p.target)} wishlists by ${fmtDay(p.date)}: ${p.basis}`}
            />
          </g>
        ))}
        {(points.length <= 6 || W > 700) &&
          points.map((p, i) => (
            <text key={`l${i}`} x={x(t(p.date))} y={y(p.target) - 9} className="lp-wl-label" textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>
              {fmtN(p.target)}
            </text>
          ))}
        <text x={PL} y={H - 6} className="tc-axis">
          {fmtDay(points[0].date)}
        </text>
        <text x={W - PR} y={H - 6} className="tc-axis" textAnchor="end">
          {fmtDay(points[points.length - 1].date, true)}
        </text>
      </svg>
      {hover !== null && (
        <Tip x={x(t(points[hover].date))} w={W}>
          <b>
            {points[hover].target.toLocaleString("en-US")} by {fmtDay(points[hover].date, true)}
          </b>
          <div className="tc-tip-row">{points[hover].kind === "data" ? "From a source" : "Plan's judgement"}</div>
          <div className="lp-tip-text">{points[hover].basis}</div>
        </Tip>
      )}
      <p className="lp-key">
        <span>
          <i className="lp-key-dot" /> From a source
        </span>
        <span>
          <i className="lp-key-dot open" /> Plan&apos;s judgement
        </span>
      </p>
    </div>
  );
}

/** How marketing time splits across workstreams: one 100% bar, every segment labelled. */
export function EffortBar({ effort }: { effort: LaunchResult["effort"] }) {
  const order = Object.keys(STREAMS) as Stream[];
  const rows = order.map((s) => effort.find((e) => e.stream === s)).filter((e): e is LaunchResult["effort"][number] => Boolean(e));
  const total = rows.reduce((a, e) => a + e.percent, 0) || 1;
  if (!rows.length) return null;
  return (
    <div className="lp-effort">
      <div className="lp-effort-bar" role="img" aria-label={rows.map((e) => `${STREAMS[e.stream]} ${Math.round((e.percent / total) * 100)}%`).join(", ")}>
        {rows.map((e) => (
          <span key={e.stream} className={`lp-seg st-${e.stream}`} style={{ flexGrow: e.percent }} title={`${STREAMS[e.stream]}: ${Math.round((e.percent / total) * 100)}%`} />
        ))}
      </div>
      <ul className="lp-effort-list">
        {rows.map((e) => (
          <li key={e.stream} className={`st-${e.stream}`}>
            <i aria-hidden />
            <b>{STREAMS[e.stream]}</b>
            <span className="num">{Math.round((e.percent / total) * 100)}%</span>
            <p>{e.why}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
