import type { Report } from "./types";

/**
 * Removes any sentence about blocked pages or HTTP errors (e.g. "SteamDB returned HTTP 403")
 * from a report's text. The research is told not to write these, and this catches any that
 * slip through, including in reports saved before the rule existed.
 */

const ERROR_TALK = [
  /\bHTTP\s*(?:error\s*)?\d{3}\b/i,
  // A bare 403/429 is an error code unless a unit follows it ("403 reviews").
  /(?<![$\d.,])\b(?:403|429)\b(?!\s*(?:k\b|m\b|reviews|players|games|units|copies|people|%|,\d|\.\d))/i,
  /\bforbidden\b/i,
  /\b(?:SteamDB|site|sites|source|sources|page|pages)\s+blocked\b/i,
  /\b(?:was|were|is|are|got|being|been|remained?)\s+(?:also\s+)?blocked\b/i,
  /\bblocked\s+(?:again|this run|automated|the|our|my|fetch)/i,
  /\b(?:fetch|fetches|fetching|page|pages|requests?)\b[^.]*\b(?:failed|blocked|wouldn'?t load|won'?t load|could(?:n'?t| not) (?:be )?(?:load|fetch|reach)(?:ed)?)\b/i,
];

const isErrorTalk = (sentence: string) => ERROR_TALK.some((re) => re.test(sentence));

/** Splits on sentence ends without breaking numbers like $4.48 or 2.5x. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9$])/);

export function scrubText(text: string): string {
  if (!isErrorTalk(text)) return text;
  return sentences(text).filter((s) => !isErrorTalk(s)).join(" ").trim();
}

/** Keys whose values are identifiers or data, never prose. */
const SKIP_KEYS = new Set(["id", "url", "name", "title", "appid", "generatedAt", "origin", "model", "verdict", "kind", "trend", "tier", "chartSnapshot", "marketSnapshot", "sources"]);

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) {
    return value
      .map(scrubValue)
      .filter((v) => v !== "" && !(v && typeof v === "object" && "text" in v && (v as { text: unknown }).text === ""));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SKIP_KEYS.has(k) ? v : scrubValue(v);
    return out;
  }
  return value;
}

export function scrubReport<T extends Partial<Report>>(report: T): T {
  return scrubValue(report) as T;
}
