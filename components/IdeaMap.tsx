/**
 * Every generated idea on originality × chance of success, coloured by the owner's reaction.
 * The top-right corner (both 7+) is the target. Dots link to their idea.
 */

export interface MapPoint {
  key: string;
  href: string;
  title: string;
  o: number;
  s: number;
  reaction?: "up" | "down";
  current: boolean;
}

const W = 340;
const H = 250;
const PAD = { l: 34, r: 12, t: 12, b: 34 };
const x = (v: number) => PAD.l + ((v - 0.5) / 10) * (W - PAD.l - PAD.r);
const y = (v: number) => H - PAD.b - ((v - 0.5) / 10) * (H - PAD.t - PAD.b);

export default function IdeaMap({ points }: { points: MapPoint[] }) {
  // Ideas with the same scores sit in a small ring around the spot instead of on top of each other.
  const seen = new Map<string, number>();
  const placed = points.map((p) => {
    const k = `${p.o}:${p.s}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    const a = n * 2.4;
    const r = n ? 6 + n * 1.2 : 0;
    return { ...p, cx: x(p.o) + Math.cos(a) * r, cy: y(p.s) + Math.sin(a) * r };
  });
  // Current ideas last so they draw on top.
  placed.sort((a, b) => Number(a.current) - Number(b.current));
  const liked = points.filter((p) => p.reaction === "up").length;
  const disliked = points.filter((p) => p.reaction === "down").length;

  return (
    <figure className="gi-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${points.length} ideas by originality and chance of success; ${liked} liked, ${disliked} not for you`}>
        <rect className="gi-map-target" x={x(6.5)} y={y(10.5)} width={x(10.5) - x(6.5)} height={y(6.5) - y(10.5)} />
        <text className="gi-map-target-label" x={x(10.5) - 4} y={y(10.5) + 12} textAnchor="end">
          Original and likely
        </text>
        {[1, 4, 7, 10].map((v) => (
          <g key={v}>
            <line className="gi-map-grid" x1={x(v)} x2={x(v)} y1={y(0.5)} y2={y(10.5)} />
            <line className="gi-map-grid" x1={x(0.5)} x2={x(10.5)} y1={y(v)} y2={y(v)} />
            <text className="gi-map-tick" x={x(v)} y={H - PAD.b + 14} textAnchor="middle">
              {v}
            </text>
            <text className="gi-map-tick" x={PAD.l - 8} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        <text className="gi-map-axis" x={(x(0.5) + x(10.5)) / 2} y={H - 4} textAnchor="middle">
          Originality →
        </text>
        <text className="gi-map-axis" transform={`translate(11 ${(y(0.5) + y(10.5)) / 2}) rotate(-90)`} textAnchor="middle">
          Chance of success →
        </text>
        {placed.map((p) => (
          <a key={p.key} href={p.href} aria-label={p.title}>
            <title>{`${p.title}: originality ${p.o}, success ${p.s}${p.reaction === "up" ? ", liked" : p.reaction === "down" ? ", not for you" : ""}`}</title>
            {p.current && <circle className="gi-map-ring" cx={p.cx} cy={p.cy} r={9} />}
            <circle className={`gi-map-dot ${p.reaction ?? "none"}`} cx={p.cx} cy={p.cy} r={5} />
          </a>
        ))}
      </svg>
      <figcaption className="lp-key">
        <span>
          <i className="gi-key up" /> Liked
        </span>
        <span>
          <i className="gi-key down" /> Not for you
        </span>
        <span>
          <i className="gi-key none" /> Not rated
        </span>
        <span>
          <i className="gi-key ring" /> On this page
        </span>
      </figcaption>
    </figure>
  );
}
