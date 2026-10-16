import type { TagMeasure } from "@/lib/measured";
import { MIN_APPS } from "@/lib/measured-shared";

export const fmtPace = (x: number) => (x >= 10 ? Math.round(x).toLocaleString("en-US") : x.toFixed(1));
/** Marker position on a log scale from ¼× to 4× the pool median (center = the pool). */
const meterPos = (ratio: number) => Math.min(100, Math.max(0, 50 + (Math.log2(Math.max(ratio, 0.01)) / 2) * 50));

/** Valve review pace for the category's Steam tags, beside the researcher's verdict. */
export default function MeasuredStrip({ m, poolLabel = "new-indie median" }: { m: TagMeasure; poolLabel?: string }) {
  const thin = m.n < MIN_APPS;
  return (
    <div className={`cat-measured${m.signal ? ` sig-${m.signal}` : ""}`}>
      <div className="cm-head">
        <span className="kind kind-data">Measured</span>
        <span className="cm-tags" title={m.tagSource === "report" ? "Steam tags named in the report" : "Steam tags matched from the category name"}>
          {m.tags.join(" · ")}
        </span>
      </div>
      {m.n === 0 ? (
        <>
          <p className="cm-line">None of Steam&apos;s popular new indie releases in the window carry these tags.</p>
          {m.signal === "cooler" && <p className="cm-flag">▼ The data runs cooler than this verdict.</p>}
        </>
      ) : (
        <>
          <div className="cm-meter" role="img" aria-label={`Median review pace ${m.ratio.toFixed(1)} times the new-indie median`}>
            <span className="cm-mid" aria-hidden />
            <span className="cm-dot" style={{ left: `${meterPos(m.ratio)}%` }} aria-hidden />
          </div>
          <div className="cm-scale" aria-hidden>
            <span>¼×</span>
            <span>{poolLabel}</span>
            <span>4×</span>
          </div>
          <p className="cm-line">
            <b className="num">{fmtPace(m.medianPace)}</b> reviews/day median · <b className="num">{m.ratio.toFixed(1)}×</b> the pool · {m.n} release{m.n === 1 ? "" : "s"}
            {m.medianPositive != null && <> · {m.medianPositive}% positive</>}
            {m.medianPrice != null && <> · ${m.medianPrice.toFixed(2)} median</>}
            {m.topSellers > 0 && <> · {m.topSellers} in weekly top sellers</>}
          </p>
          {thin ? (
            <p className="cm-flag thin">Thin sample: fewer than {MIN_APPS} releases so far.</p>
          ) : m.signal === "cooler" ? (
            <p className="cm-flag">▼ The data runs cooler than this verdict.</p>
          ) : m.signal === "hotter" ? (
            <p className="cm-flag">▲ The data runs hotter than this verdict.</p>
          ) : null}
        </>
      )}
    </div>
  );
}
