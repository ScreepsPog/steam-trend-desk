import type { LiveCharts } from "@/lib/types";
import { fmtCompact, fmtDate, fmtInt } from "@/lib/format";
import { steamdbCharts, steamdbSearch } from "@/lib/steam";

type Art = Record<number, { capsule?: string; header?: string }>;

export default function LiveChart({ live, snapshot, art = {} }: { live: LiveCharts; snapshot?: LiveCharts; art?: Art }) {
  const data = live.ok ? live : snapshot;
  if (!data || !data.games.length) {
    return <p className="muted">Steam's chart API didn't respond. See <a href="https://steamdb.info/charts/">SteamDB charts</a>.</p>;
  }
  const games = data.games.slice(0, 15);
  // Scale to the larger of "now" and "today's peak", so a peak never runs off the end.
  const max = Math.max(...games.map((g) => Math.max(g.current ?? 0, g.peakToday ?? 0)), 1);
  const pct = (n: number) => `${(n / max) * 100}%`;

  return (
    <div className="live">
      <ul className="chart-key" aria-label="Chart key">
        <li>
          <i className="key-bar" aria-hidden /> Playing now
        </li>
        <li>
          <i className="key-peak" aria-hidden /> Today&apos;s peak
        </li>
      </ul>
      <ol className="live-list">
        {games.map((g) => {
          const img = g.appid ? art[g.appid]?.capsule : undefined;
          return (
            <li key={`${g.rank}-${g.name}`}>
              <span className="live-rank num">{g.rank}</span>
              {img ? <img className="live-art" src={img} alt="" loading="lazy" /> : <span className="live-art blank" aria-hidden />}
              <div className="live-body">
                <div className="live-row">
                  <a href={g.appid ? steamdbCharts(g.appid) : steamdbSearch(g.name)} target="_blank" rel="noreferrer" title="Open on SteamDB">
                    {g.name}
                  </a>
                  <span className="num live-now">{fmtCompact(g.current)}</span>
                </div>
                <div
                  className="bar"
                  title={`${fmtInt(g.current)} playing now${g.peakToday ? ` · ${fmtInt(g.peakToday)} peak today` : ""}`}
                >
                  {g.peakToday ? <b className="bar-peak" style={{ width: pct(g.peakToday) }} /> : null}
                  <span style={{ width: pct(g.current ?? 0) }} />
                  {g.peakToday ? <i style={{ left: pct(g.peakToday) }} /> : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="fine">
        {live.ok ? "Live" : "Snapshot"} · Steam charts API · {fmtDate(data.fetchedAt)} ·{" "}
        <a href="https://steamdb.info/charts/" target="_blank" rel="noreferrer">Full list on SteamDB</a>
      </p>
    </div>
  );
}
