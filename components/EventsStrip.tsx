import { EVENT_KINDS, type WeeklyResult } from "@/lib/weekly-review";

/**
 * Steam sales, Next Fest editions, festivals and showcases in the next `weeks` weeks (8 by default), on a
 * dated strip with a numbered list under it. Events come from the latest weekly review or the China page.
 */

const DAY = 86_400_000;
const fmt = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default function EventsStrip({ events, from, sourceNote, weeks: WEEKS = 8 }: { events: WeeklyResult["events"]; from?: string; sourceNote?: React.ReactNode; weeks?: number }) {
  const start = from ?? new Date().toLocaleDateString("en-CA");
  const t0 = Date.parse(`${start}T00:00:00Z`);
  const t1 = t0 + WEEKS * 7 * DAY;
  const shown = events.filter((e) => Date.parse(`${e.endDate ?? e.date}T23:59:59Z`) >= t0 && Date.parse(`${e.date}T00:00:00Z`) <= t1);
  if (!shown.length) return null;
  const pos = (d: string) => Math.max(0, Math.min(100, ((Date.parse(`${d}T12:00:00Z`) - t0) / (t1 - t0)) * 100));
  const weeks = Array.from({ length: WEEKS + 1 }, (_, i) => new Date(t0 + i * 7 * DAY).toISOString().slice(0, 10));

  return (
    <div className="ev-strip">
      <div className="ev-track" role="img" aria-label={shown.map((e) => `${e.name}, ${fmt(e.date)}${e.endDate ? ` to ${fmt(e.endDate)}` : ""}`).join("; ")}>
        {weeks.map((w, i) => (
          <span key={w} className="ev-tick" style={{ left: `${(i / WEEKS) * 100}%` }}>
            {(WEEKS <= 8 || i % 2 === 0) && <span>{i === 0 ? "Today" : fmt(w)}</span>}
          </span>
        ))}
        {shown.map((e, i) => {
          const a = pos(e.date);
          const b = e.endDate ? pos(e.endDate) : a;
          return (
            <span key={i} className={`ev-mark k-${e.kind}`} style={{ left: `${a}%`, width: b > a ? `calc(${b - a}% + 14px)` : undefined }} title={`${e.name}: ${fmt(e.date)}${e.endDate ? ` – ${fmt(e.endDate)}` : ""}`}>
              {i + 1}
            </span>
          );
        })}
      </div>
      <ol className="ev-list">
        {shown.map((e, i) => (
          <li key={i}>
            <span className={`ev-num k-${e.kind}`}>{i + 1}</span>
            <span className="ev-when num">
              {fmt(e.date)}
              {e.endDate ? ` – ${fmt(e.endDate)}` : ""}
            </span>
            <span>
              <b>{e.name}</b> <span className="ev-kind">{EVENT_KINDS[e.kind]}</span>
              {e.note && <span className="muted"> {e.note}</span>}
            </span>
          </li>
        ))}
      </ol>
      {sourceNote && <p className="fine muted">{sourceNote}</p>}
    </div>
  );
}
