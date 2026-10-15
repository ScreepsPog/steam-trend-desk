import { Fragment } from "react";

/**
 * Renders report text with its key numbers emphasised: prices ($7.99, $5–20), percentages,
 * and counts with a unit (72.5k reviews, 1M copies, 409k playing). Plain text in, React
 * elements out, so research output is still never rendered as HTML.
 */

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const SCALE = String.raw`(?:\s?(?:k|K|m|M|B|bn|million|billion)\b)`;
const UNIT = String.raw`(?:reviews?|players?|copies|units|sales|wishlists?|followers|people|concurrent|CCU|playing|games|releases|developers)\b`;
const PATTERN = new RegExp(
  [
    // Prices and price ranges: $7.99, $5–20, ~$26M, $17.7B
    String.raw`~?\$${NUM}${SCALE}?(?:\s?[–-]\s?\$?${NUM}${SCALE}?)?`,
    // Percentages and ranges: 98%, 20.8%, 30–50%
    String.raw`~?${NUM}(?:\s?[–-]\s?${NUM})?\s?%`,
    // Counts with a scale or unit: 72.5k reviews, 1M copies, 13,009 reviews, 268k
    String.raw`~?${NUM}${SCALE}(?:\s${UNIT})?`,
    String.raw`~?${NUM}\s${UNIT}`,
    // Multipliers: 2.5x, 10×
    String.raw`${NUM}\s?[x×]\b`,
  ].join("|"),
  "g",
);

export default function Hl({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const i = m.index ?? 0;
    // Skip numbers that are part of a word or date (e.g. "UE5", "2026-08-20").
    const before = text[i - 1];
    if (before && /[\w\-–]/.test(before) && !m[0].startsWith("$") && !m[0].startsWith("~")) continue;
    // A year followed by a unit ("2025 releases") is a date, not a count.
    if (/^(?:19|20)\d{2}\s/.test(m[0])) continue;
    if (i > last) parts.push(text.slice(last, i));
    parts.push(
      <strong key={i} className="hl">
        {m[0]}
      </strong>,
    );
    last = i + m[0].length;
  }
  if (!parts.length) return <>{text}</>;
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

/** The first sentence of a paragraph, and the rest. */
export function splitLede(text: string): [string, string] {
  const m = text.match(/^(.+?[.!?])\s+(?=["'(\[]?[A-Z0-9$])/);
  if (!m || m[1].length < 30) return [text, ""];
  return [m[1], text.slice(m[0].length)];
}
