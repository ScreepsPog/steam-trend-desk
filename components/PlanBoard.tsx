"use client";

import { useMemo, useState } from "react";
import { STREAMS, type Granularity, type LaunchResult, type ScheduleItem, type Stream } from "@/lib/launch-shared";
import { fmtDay } from "./LaunchCharts";

/**
 * The working part of a launch plan: progress, the plan at a glance (calendar or week/month map),
 * the schedule with tick boxes, and the checklists. Ticks are saved with PATCH /api/launch (no Claude call).
 */

const DAY = 86_400_000;
const t = (d: string) => Date.parse(d);
const STREAM_ORDER = Object.keys(STREAMS) as Stream[];
const todayStr = () => new Date().toLocaleDateString("en-CA");

function bucketLabel(date: string, g: Granularity) {
  if (g === "overview") return new Date(t(date)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  if (g === "weekly") return `Week of ${fmtDay(date, true)}`;
  return new Date(t(date)).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The bucket a date falls in: the day, its week's Monday, or its month's first day. */
function bucketOf(date: string, g: Granularity) {
  if (g === "daily") return date;
  const d = new Date(t(date));
  if (g === "overview") return `${date.slice(0, 7)}-01`;
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
}

export default function PlanBoard({
  planId,
  result,
  initialDone,
  granularity,
}: {
  planId: string;
  result: LaunchResult;
  initialDone: string[];
  granularity: Granularity;
}) {
  const [done, setDone] = useState(() => new Set(initialDone));
  const [stream, setStream] = useState<Stream | "all">("all");
  const [hideDone, setHideDone] = useState(false);
  const [saveError, setSaveError] = useState(false);

  async function toggle(id: string, on: boolean) {
    setDone((cur) => {
      const n = new Set(cur);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    const res = await fetch("/api/launch", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: planId, itemId: id, done: on }) }).catch(() => null);
    setSaveError(!res || !res.ok);
  }

  const items = result.schedule;
  const doneCount = items.filter((i) => done.has(i.id)).length;
  const hours = items.reduce((a, i) => a + (i.hours ?? 0), 0);
  const today = todayStr();
  const thisBucket = bucketOf(today, granularity);

  const groups = useMemo(() => {
    const m = new Map<string, ScheduleItem[]>();
    for (const it of items) {
      const k = bucketOf(it.date, granularity);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(it);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [items, granularity]);

  const shown = groups
    .map(([k, list]) => [k, list.filter((i) => (stream === "all" || i.stream === stream) && !(hideDone && done.has(i.id)))] as const)
    .filter(([, list]) => list.length);

  // Day-by-day folds into weeks and week-by-week into months, so a long plan stays scannable.
  const sectionOf = (k: string) => (granularity === "daily" ? bucketOf(k, "weekly") : granularity === "weekly" ? `${k.slice(0, 7)}-01` : "all");
  const sectionMap = new Map<string, (readonly [string, ScheduleItem[]])[]>();
  for (const g of shown) {
    const k = sectionOf(g[0]);
    if (!sectionMap.has(k)) sectionMap.set(k, []);
    sectionMap.get(k)!.push(g);
  }
  const sections = [...sectionMap.entries()];
  const nowSection = sectionOf(thisBucket);
  const [open, setOpen] = useState<Set<string>>(() => {
    const keys = [...new Set(groups.map(([k]) => sectionOf(k)))];
    const i = Math.max(0, keys.findIndex((k) => k >= nowSection));
    return new Set(keys.slice(i, i + 2));
  });
  const jump = (k: string) => {
    setOpen((o) => new Set(o).add(sectionOf(k)));
    setTimeout(() => document.getElementById(`g-${k}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };
  const nextBucket = groups.find(([k]) => k >= thisBucket)?.[0];
  const sectionLabel = (k: string) =>
    granularity === "daily" ? `Week of ${fmtDay(k, true)}` : new Date(t(k)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <>
      <section className="panel" id="progress">
        <div className="lp-head">
          <h2>Progress</h2>
          {saveError && <span className="lp-save-err">Couldn&apos;t save the last tick. Check the app is running and try again.</span>}
        </div>
        <div className="lp-progress">
          <div className="lp-progress-total">
            <span className="tile-value num">
              {doneCount} of {items.length}
            </span>
            <span className="tile-sub">steps done{hours ? ` · about ${Math.round(hours)} hours planned` : ""}</span>
            <div className="lp-bar" role="img" aria-label={`${doneCount} of ${items.length} steps done`}>
              <span style={{ width: `${items.length ? (doneCount / items.length) * 100 : 0}%` }} />
            </div>
          </div>
          {result.phases.length > 0 && (
            <ul className="lp-phase-progress">
              {result.phases.map((p) => {
                const mine = items.filter((i) => i.phaseId === p.id);
                const d = mine.filter((i) => done.has(i.id)).length;
                const active = today >= p.start && today <= p.end;
                return (
                  <li key={p.id} className={active ? "now" : undefined}>
                    <span className="lp-pp-name">
                      {p.name}
                      {active && <em> · now</em>}
                    </span>
                    <span className="num lp-pp-count">
                      {d}/{mine.length}
                    </span>
                    <div className="lp-bar small">
                      <span style={{ width: `${mine.length ? (d / mine.length) * 100 : 0}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section className="panel" id="glance">
        <div className="lp-head">
          <h2>The plan at a glance</h2>
          {nextBucket && (
            <button type="button" className="link-btn" onClick={() => jump(nextBucket)}>
              Jump to {granularity === "daily" ? "today" : granularity === "weekly" ? "this week" : "this month"}
            </button>
          )}
        </div>
        <p className="muted small">Each square is one step, coloured by workstream; filled when done. Click {granularity === "daily" ? "a day" : "a column"} to jump to it.</p>
        {granularity === "daily" ? (
          <Calendar groups={groups} done={done} today={today} onPick={jump} />
        ) : (
          <Columns groups={groups} done={done} current={thisBucket} granularity={granularity} onPick={jump} />
        )}
        <StreamKey items={items} />
      </section>

      <section className="panel" id="schedule">
        <div className="lp-head">
          <h2>Schedule</h2>
          <label className="lp-hide">
            <input type="checkbox" id="lp-hide-done" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide done
          </label>
        </div>
        <nav className="chips" aria-label="Filter by workstream">
          <button type="button" className={stream === "all" ? "chip on" : "chip"} onClick={() => setStream("all")}>
            All <span>{items.length}</span>
          </button>
          {STREAM_ORDER.filter((s) => items.some((i) => i.stream === s)).map((s) => (
            <button key={s} type="button" className={stream === s ? `chip on st-${s}` : `chip st-${s}`} onClick={() => setStream(s)}>
              <i className="lp-dot" aria-hidden /> {STREAMS[s]} <span>{items.filter((i) => i.stream === s).length}</span>
            </button>
          ))}
        </nav>
        {shown.length ? (
          <div className="lp-sections">
            {sections.map(([sk, secGroups]) => {
              const secItems = secGroups.flatMap(([, l]) => l);
              const secDone = secItems.filter((i) => done.has(i.id)).length;
              const body = (
          <div className="lp-groups">
            {secGroups.map(([k, list]) => (
              <div key={k} className={k === thisBucket ? "lp-group-day now" : k < thisBucket ? "lp-group-day past" : "lp-group-day"} id={`g-${k}`}>
                <h3>
                  {bucketLabel(k, granularity)}
                  {k === thisBucket && <em>{granularity === "daily" ? " · today" : granularity === "weekly" ? " · this week" : " · this month"}</em>}
                </h3>
                <ul className="lp-steps">
                  {list.map((i) => (
                    <li key={i.id} className={done.has(i.id) ? `done st-${i.stream}` : `st-${i.stream}`}>
                      <input type="checkbox" id={`step-${i.id}`} checked={done.has(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} />
                      <div className="lp-step-body">
                        <label htmlFor={`step-${i.id}`} className="lp-step-title">
                          {i.title}
                        </label>
                        <p className="lp-step-meta">
                          <span className="lp-stream">
                            <i className="lp-dot" aria-hidden /> {STREAMS[i.stream]}
                          </span>
                          {granularity !== "daily" && i.date !== k && <span>{fmtDay(i.date)}</span>}
                          {i.hours ? <span>~{i.hours} h</span> : null}
                          {i.sources?.map((n) => (
                            <a key={n} href={result.sources[n]?.url} target="_blank" rel="noreferrer" className="cite" title={result.sources[n]?.title}>
                              {n + 1}
                            </a>
                          ))}
                        </p>
                        {i.detail && <p className="lp-step-detail">{i.detail}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
              );
              if (sk === "all") return <div key={sk}>{body}</div>;
              return (
                <details
                  key={sk}
                  className={sk === nowSection ? "lp-section now" : "lp-section"}
                  open={open.has(sk)}
                  onToggle={(e) => {
                    const isOpen = (e.currentTarget as HTMLDetailsElement).open;
                    setOpen((o) => {
                      const n = new Set(o);
                      if (isOpen) n.add(sk);
                      else n.delete(sk);
                      return n;
                    });
                  }}
                >
                  <summary>
                    <b>{sectionLabel(sk)}</b>
                    {sk === nowSection && <em>{granularity === "daily" ? " · this week" : " · this month"}</em>}
                    <span className="muted num">
                      {secDone}/{secItems.length} done
                    </span>
                    <span className="lp-bar small" aria-hidden>
                      <span style={{ width: `${secItems.length ? (secDone / secItems.length) * 100 : 0}%` }} />
                    </span>
                  </summary>
                  {body}
                </details>
              );
            })}
          </div>
        ) : (
          <p className="muted">Nothing left in this view. {hideDone ? "Untick \"Hide done\" to see finished steps." : ""}</p>
        )}
      </section>

      {result.checklists.length > 0 && (
        <section className="panel" id="checklists">
          <h2>Checklists</h2>
          <div className="lp-checklists">
            {result.checklists.map((c) => {
              const d = c.items.filter((i) => done.has(i.id)).length;
              return (
                <div key={c.id} className="lp-checklist">
                  <h3>
                    {c.title}{" "}
                    <span className="num muted">
                      {d}/{c.items.length}
                    </span>
                  </h3>
                  <ul>
                    {c.items.map((i) => (
                      <li key={i.id} className={done.has(i.id) ? "done" : undefined}>
                        <input type="checkbox" id={`chk-${i.id}`} checked={done.has(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} />
                        <label htmlFor={`chk-${i.id}`}>
                          {i.text}
                          {i.why && <span className="muted"> {i.why}</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

function Square({ it, done }: { it: ScheduleItem; done: boolean }) {
  return <i className={done ? `lp-sq done st-${it.stream}` : `lp-sq st-${it.stream}`} title={`${it.title} (${STREAMS[it.stream]})${done ? " · done" : ""}`} />;
}

/** Day-by-day: a Monday-first calendar, one cell per day with a square per step. */
function Calendar({ groups, done, today, onPick }: { groups: (readonly [string, ScheduleItem[]])[]; done: Set<string>; today: string; onPick: (k: string) => void }) {
  if (!groups.length) return null;
  const byDay = new Map(groups);
  const first = t(groups[0][0]);
  const last = t(groups[groups.length - 1][0]);
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const days: string[] = [];
  for (let ms = start; ms <= last || days.length % 7; ms += DAY) days.push(new Date(ms).toISOString().slice(0, 10));
  return (
    <div className="lp-cal-wrap">
      <div className="lp-cal" role="grid" aria-label="Plan calendar">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="lp-cal-dow">
            {d}
          </span>
        ))}
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const dn = new Date(t(d)).getUTCDate();
          const all = list.length > 0 && list.every((i) => done.has(i.id));
          return list.length ? (
            <button
              key={d}
              type="button"
              className={`lp-cal-day${d === today ? " today" : ""}${all ? " all-done" : ""}${d < today ? " past" : ""}`}
              onClick={() => onPick(d)}
              title={`${fmtDay(d)}: ${list.map((i) => i.title).join("; ")}`}
            >
              <span className="lp-cal-n">{dn === 1 || d === days[0] ? fmtDay(d) : dn}</span>
              <span className="lp-sqs">
                {list.map((i) => (
                  <Square key={i.id} it={i} done={done.has(i.id)} />
                ))}
              </span>
            </button>
          ) : (
            <span key={d} className={`lp-cal-day empty${d === today ? " today" : ""}`}>
              <span className="lp-cal-n">{dn === 1 ? fmtDay(d) : dn}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Week by week or month by month: one column per bucket, a square per step stacked bottom-up. */
function Columns({
  groups,
  done,
  current,
  granularity,
  onPick,
}: {
  groups: (readonly [string, ScheduleItem[]])[];
  done: Set<string>;
  current: string;
  granularity: Granularity;
  onPick: (k: string) => void;
}) {
  return (
    <div className="lp-cols-wrap">
      <div className="lp-cols">
        {groups.map(([k, list]) => (
          <button
            key={k}
            type="button"
            className={`lp-col${k === current ? " now" : ""}${k < current ? " past" : ""}`}
            onClick={() => onPick(k)}
            title={`${granularity === "weekly" ? `Week of ${fmtDay(k)}` : bucketLabel(k, granularity)}: ${list.length} step${list.length === 1 ? "" : "s"}`}
          >
            <span className="lp-col-stack">
              {[...list].reverse().map((i) => (
                <Square key={i.id} it={i} done={done.has(i.id)} />
              ))}
            </span>
            <span className="lp-col-label">
              {granularity === "weekly" ? fmtDay(k) : new Date(t(k)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function StreamKey({ items }: { items: ScheduleItem[] }) {
  return (
    <p className="lp-key">
      {STREAM_ORDER.filter((s) => items.some((i) => i.stream === s)).map((s) => (
        <span key={s} className={`st-${s}`}>
          <i className="lp-sq done" /> {STREAMS[s]}
        </span>
      ))}
      <span>
        <i className="lp-sq" /> Not done yet
      </span>
    </p>
  );
}
