"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Verdict } from "@/lib/types";
import CancelRun from "@/components/CancelRun";

/**
 * Interactive pieces of the weekly review (app/weekly): the Daily/Weekly switch, the week picker,
 * the "write the review" button, and the charts. Charts are HTML/SVG with visible labels; hover
 * (title) adds the exact numbers.
 */

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const fmtWeek = (w: string) => new Date(Date.parse(`${w}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function ReportSwitch({ active }: { active: "daily" | "weekly" | "monthly" }) {
  return (
    <nav className="rs-switch" aria-label="Report view">
      <Link href="/" className={active === "daily" ? "on" : undefined} aria-current={active === "daily" ? "page" : undefined}>
        Daily
      </Link>
      <Link href="/weekly" className={active === "weekly" ? "on" : undefined} aria-current={active === "weekly" ? "page" : undefined}>
        Weekly
      </Link>
      <Link href="/monthly" className={active === "monthly" ? "on" : undefined} aria-current={active === "monthly" ? "page" : undefined}>
        Monthly
      </Link>
    </nav>
  );
}

export function WeekPicker({ week, weeks }: { week: string; weeks: string[] }) {
  const router = useRouter();
  const i = weeks.indexOf(week);
  const older = i >= 0 ? weeks[i + 1] : weeks[0];
  const newer = i > 0 ? weeks[i - 1] : undefined;
  const go = (w?: string) => w && router.push(`/weekly?week=${w}`);
  return (
    <div className="wk-picker">
      <button type="button" className="chip" onClick={() => go(older)} disabled={!older} aria-label="Previous week">
        ‹
      </button>
      <label className="sr-only" htmlFor="wk-select">
        Week
      </label>
      <select id="wk-select" value={week} onChange={(e) => go(e.target.value)}>
        {!weeks.includes(week) && <option value={week}>Week of {fmtWeek(week)}</option>}
        {weeks.map((w) => (
          <option key={w} value={w}>
            Week of {fmtWeek(w)} – {fmtWeek(addDays(w, 6))}
          </option>
        ))}
      </select>
      <button type="button" className="chip" onClick={() => go(newer)} disabled={!newer} aria-label="Next week">
        ›
      </button>
    </div>
  );
}

const fmtMonth = (m: string) => new Date(Date.parse(`${m}-15T12:00:00Z`)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Month picker for app/monthly (newest first in `months`). */
export function MonthPicker({ month, months }: { month: string; months: string[] }) {
  const router = useRouter();
  const i = months.indexOf(month);
  const older = i >= 0 ? months[i + 1] : months[0];
  const newer = i > 0 ? months[i - 1] : undefined;
  const go = (m?: string) => m && router.push(`/monthly?month=${m}`);
  return (
    <div className="wk-picker">
      <button type="button" className="chip" onClick={() => go(older)} disabled={!older} aria-label="Previous month">
        ‹
      </button>
      <label className="sr-only" htmlFor="mo-select">
        Month
      </label>
      <select id="mo-select" value={month} onChange={(e) => go(e.target.value)}>
        {!months.includes(month) && <option value={month}>{fmtMonth(month)}</option>}
        {months.map((m) => (
          <option key={m} value={m}>
            {fmtMonth(m)}
          </option>
        ))}
      </select>
      <button type="button" className="chip" onClick={() => go(newer)} disabled={!newer} aria-label="Next month">
        ›
      </button>
    </div>
  );
}

/** Starts a week's review and refreshes when it's written. */
export function ReviewRunner({ week, running, label, passcodeRequired, disabledReason }: { week: string; running: boolean; label: string; passcodeRequired: boolean; disabledReason?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(running);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      const res = await fetch(`/api/weekly?week=${week}`, { cache: "no-store" }).catch(() => null);
      const json = res && res.ok ? ((await res.json()) as { review?: { state?: string; error?: string } | null }) : null;
      const state = json?.review?.state;
      if (!state || state === "running") return;
      setPending(false);
      if (state === "failed") setError(json?.review?.error ?? "The review didn't finish.");
      router.refresh();
    }, 5000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, week, router]);

  async function start() {
    setError(null);
    let passcode: string | undefined;
    if (passcodeRequired) {
      passcode = window.prompt("Passcode to write the weekly review:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/weekly", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ week, passcode }) });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return setError(json.error ?? `Couldn't start (${res.status})`);
    setElapsed(0);
    setPending(true);
  }

  return (
    <div className="idea-actions">
      <button type="button" className="update-btn" onClick={start} disabled={pending || Boolean(disabledReason)} title={disabledReason}>
        {pending ? (
          <>
            <span className="spinner" aria-hidden /> Writing… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </>
        ) : (
          label
        )}
      </button>
      {pending && <CancelRun job="review" />}
      <p className="update-note" role="status" aria-live="polite">
        {error ?? disabledReason ?? (pending ? "Takes about 5–10 minutes on your Claude subscription. You can leave this page." : "")}
      </p>
    </div>
  );
}

/** Each category's verdict day by day over two periods (last week then this week, or two months), with where it ended. */
export function BoardMove({
  rows,
  days,
  split = 7,
  labels = ["Last week", "This week"],
  steadyLabel = "all week",
}: {
  rows: { name: string; before: Verdict | null; after: Verdict | null; cells: (Verdict | null)[]; steady: boolean; dir: string }[];
  days: string[];
  /** Index of the first day of the current period. */
  split?: number;
  labels?: [string, string];
  steadyLabel?: string;
}) {
  const n = rows[0]?.cells.length ?? days.length;
  const cols = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };
  return (
    <div className={`wk-board${n > 20 ? " long" : ""}`}>
      <div className="wk-board-head" aria-hidden style={{ gridTemplateColumns: `minmax(120px, 230px) minmax(0, ${split}fr) minmax(0, ${n - split}fr) minmax(190px, auto)` }}>
        <span />
        <span className="wk-half">{labels[0]}</span>
        <span className="wk-half">{labels[1]}</span>
        <span />
      </div>
      {rows.map((r) => (
        <div key={r.name} className="wk-board-row">
          <span className="wk-board-name" title={r.name}>
            {r.name}
          </span>
          <span className="wk-cells" style={cols} role="img" aria-label={`${r.name}: ${r.before ? LABEL[r.before] : "not on board"} at the end of the earlier period, ${r.after ? LABEL[r.after] : "not on board"} now`}>
            {r.cells.map((c, i) => (
              <i key={i} className={c ? `wk-cell v-${c}${i === split ? " split" : ""}` : `wk-cell none${i === split ? " split" : ""}`} title={`${days[i] ?? ""}: ${c ? LABEL[c] : "no report or not on board"}`} />
            ))}
          </span>
          <span className="wk-board-end">
            {r.dir === "same" ? (
              r.after && (
                <>
                  <span className={`vpill v-${r.after}`}>{LABEL[r.after]}</span>
                  {r.steady && <span className="muted wk-steady">{steadyLabel}</span>}
                </>
              )
            ) : (
              <>
                <span className={`wk-dir ${r.dir}`} aria-hidden>
                  {r.dir === "up" || r.dir === "new" ? "▲" : "▼"}
                </span>
                {r.before ? <span className={`vpill v-${r.before}`}>{LABEL[r.before]}</span> : <span className="muted">new</span>}
                <span className="muted">→</span>
                {r.after ? <span className={`vpill v-${r.after}`}>{LABEL[r.after]}</span> : <span className="muted">off the board</span>}
              </>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

const signed = (x: number) => `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`;

/** Review pace by tag, this week vs last: bars left (slower) or right (faster) of a centre line. */
export function MomentumChart({
  rows,
  watched,
  period = "week",
}: {
  rows: { tag: string; paceNow: number; pacePrev: number; change: number; nNow: number; nPrev: number }[];
  watched: string[];
  period?: "week" | "month";
}) {
  if (!rows.length) return <p className="muted">Not enough releases sighted in both {period}s to compare tags yet.</p>;
  const shown = rows.length > 12 ? [...rows.slice(0, 6), ...rows.slice(-6)] : rows;
  const max = Math.max(0.1, ...shown.map((r) => Math.abs(r.change)));
  return (
    <div className="wk-div">
      {shown.map((r) => {
        const w = (Math.min(Math.abs(r.change), max) / max) * 50;
        return (
          <div key={r.tag} className="wk-div-row" title={`${r.tag}: ${r.paceNow.toFixed(1)} reviews/day this ${period} vs ${r.pacePrev.toFixed(1)} last ${period} (${r.nNow} and ${r.nPrev} releases)`}>
            <span className="wk-div-label">
              {r.tag}
              {watched.includes(r.tag.toLowerCase()) && <span className="wk-watched" aria-label="followed"> ★</span>}
            </span>
            <span className="wk-div-track">
              <span className="wk-div-mid" aria-hidden />
              <span className={r.change >= 0 ? "wk-div-bar up" : "wk-div-bar down"} style={r.change >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
            </span>
            <span className={`wk-div-val num ${r.change >= 0 ? "up" : "down"}`}>{signed(r.change)}</span>
          </div>
        );
      })}
      <p className="lp-key">
        <span>
          <i className="wk-key up" /> Faster than last {period}
        </span>
        <span>
          <i className="wk-key down" /> Slower
        </span>
        <span>Median reviews per day since release, popular new indie releases with the tag (3+ each {period})</span>
      </p>
    </div>
  );
}

/** Tag shares among popular new indie releases: last week's dot to this week's dot. */
export function ShareDumbbell({ rows, period = "week" }: { rows: { tag: string; now: number; prev: number }[]; period?: "week" | "month" }) {
  if (!rows.length) return <p className="muted">No store data this {period}.</p>;
  const max = Math.max(10, ...rows.map((r) => Math.max(r.now, r.prev)));
  const x = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="wk-db">
      {rows.map((r) => {
        const lo = Math.min(r.now, r.prev);
        const hi = Math.max(r.now, r.prev);
        return (
          <div key={r.tag} className="wk-db-row" title={`${r.tag}: ${r.now.toFixed(0)}% this ${period}, ${r.prev.toFixed(0)}% last ${period}`}>
            <span className="wk-db-label">{r.tag}</span>
            <span className="wk-db-track">
              <span className={r.now >= r.prev ? "wk-db-line up" : "wk-db-line down"} style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
              <i className="wk-db-dot prev" style={{ left: x(r.prev) }} />
              <i className="wk-db-dot now" style={{ left: x(r.now) }} />
            </span>
            <span className="wk-db-val num">
              {r.now.toFixed(0)}%<span className="muted"> {r.now - r.prev >= 0 ? "+" : "−"}{Math.abs(r.now - r.prev).toFixed(0)}</span>
            </span>
          </div>
        );
      })}
      <p className="lp-key">
        <span>
          <i className="wk-db-dot prev static" /> Last {period}
        </span>
        <span>
          <i className="wk-db-dot now static" /> This {period}
        </span>
        <span>Share of popular new indie releases carrying the tag (average of the {period}&apos;s days)</span>
      </p>
    </div>
  );
}
