import MeasuredStrip, { fmtPace } from "@/components/MeasuredStrip";
import { fmtInt, shortDay } from "@/lib/format";
import { signalFor, type Comparables } from "@/lib/measured";
import { steamdbApp } from "@/lib/steam";
import type { Verdict } from "@/lib/types";

/** Real games near the idea from saved Steam snapshots (Valve data, no Claude call). */
export default function MeasuredComparables({ c, verdict }: { c: Comparables; verdict: Verdict }) {
  return (
    <section className="idea-measured" aria-label="Measured comparables">
      <h3 className="glance-h">Closest new indie releases on Steam</h3>
      <p className="muted small">
        Valve&apos;s own numbers from {c.snapshots} saved snapshot{c.snapshots === 1 ? "" : "s"} (last {c.windowDays} days, {c.apps} popular new indie
        releases), matched on {c.tags.join(", ")} {c.tagSource === "check" ? "(tags from this check)" : "(tags read from your genre or pitch)"}.
      </p>
      <MeasuredStrip m={{ ...c.measure, signal: signalFor(c.measure, verdict, c.apps) }} />
      {c.closest.length > 0 && (
        <ul className="cmp-list">
          {c.closest.map((x) => (
            <li key={x.appid}>
              <div className="cmp-name">
                <a href={steamdbApp(x.appid)} target="_blank" rel="noreferrer" title="Open on SteamDB">
                  {x.name}
                </a>
                <span className="cmp-tags">{x.shared.join(" · ")}</span>
              </div>
              <div className="cmp-nums">
                <span>
                  <b className="num">{fmtPace(x.pace)}</b>/day
                </span>
                <span>
                  <b className="num">{fmtInt(x.reviews)}</b> reviews
                </span>
                {x.positivePct != null && <span>{x.positivePct}% positive</span>}
                {x.price && <span className="num">{x.price}</span>}
                {x.released && <span>out {shortDay(x.released)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {c.upcoming.length > 0 && (
        <p className="cm-line cmp-upcoming">
          <b>Coming up:</b> {c.upcoming.length} of Steam&apos;s most-wishlisted upcoming indie games share these tags:{" "}
          {c.upcoming.map((u, i) => (
            <span key={u.appid}>
              {i > 0 && ", "}
              <a href={steamdbApp(u.appid)} target="_blank" rel="noreferrer">
                {u.name}
              </a>
            </span>
          ))}
          .
        </p>
      )}
    </section>
  );
}
