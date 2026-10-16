import { KNOWN_ISSUES, MODULE_HINTS, type KnownIssue } from "./ue-errors";

/**
 * Reads an Unreal Engine log (crash log, editor log, UBT/IDE build output or packaging log)
 * and picks out the lines that matter. Runs in the browser; nothing is sent anywhere.
 */

export type Severity = "fatal" | "error" | "warning" | "stack";

export interface LogLine {
  /** 1-based line number in the pasted text. */
  n: number;
  severity: Severity;
  /** UE's "[2026.10.16-08.12.33:123][ 42]" prefix, split off so it can be shown dimmed. */
  stamp?: string;
  text: string;
  /** Id of the first known issue this line matches. */
  issue?: string;
}

export interface IssueHit {
  issue: KnownIssue;
  count: number;
  /** First line that matched. */
  first: number;
  /** Build.cs modules suggested from unresolved symbols, if any. */
  modules: string[];
}

export interface LogAnalysis {
  totalLines: number;
  lines: LogLine[];
  counts: Record<Severity, number>;
  hits: IssueHit[];
  /** First fatal or error line, the usual place to start. */
  firstProblem?: number;
  /** True when the input was cut to MAX_LINES. */
  truncated: boolean;
}

export const MAX_LINES = 200_000;
/** Most lines shown per severity, so a log with thousands of warnings stays usable. */
export const MAX_SHOWN = 2_000;

const STAMP = /^(\[\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3}\]\[\s*\d+\])/;
const FATAL = /Fatal error(?!\s+[A-Z]{1,3}\d{3,5})|Assertion failed:|Unhandled Exception|EXCEPTION_[A-Z_]{4,}|Critical error:|Pure virtual function (being )?called|GPU crashed|D3D Device (Removed|Lost)/i;
const STACK = /\[Callstack\]|^\s*0x[0-9a-f]{8,}\s|\b[\w.-]+\.(dll|exe)!\w/i;
// "error C2065:", "error LNK2019:", "Error:", "LogFoo: Error:", "UnrealBuildTool : error :", "ERROR:"
const ERROR = /(^|[\s:\]])(fatal )?error( [A-Z]{1,3}\d{3,5})?\s*:|Blueprint Runtime Error|Accessed None trying/i;
const WARNING = /(^|[\s:\]])warning( [A-Z]{1,3}\d{3,5})?\s*:/i;
const NOISE = /\b0 error\(s\)|\berrors?: 0\b|\bwarnings?: 0\b/i;

function severityOf(text: string): Severity | null {
  if (STACK.test(text)) return "stack";
  if (FATAL.test(text)) return "fatal";
  if (NOISE.test(text)) return null;
  if (ERROR.test(text)) return "error";
  if (WARNING.test(text)) return "warning";
  return null;
}

export function analyzeLog(raw: string): LogAnalysis {
  let all = raw.replace(/\r\n?/g, "\n").split("\n");
  const truncated = all.length > MAX_LINES;
  if (truncated) all = all.slice(0, MAX_LINES);

  const counts: Record<Severity, number> = { fatal: 0, error: 0, warning: 0, stack: 0 };
  const shown: Record<Severity, number> = { fatal: 0, error: 0, warning: 0, stack: 0 };
  const hits = new Map<string, IssueHit>();
  const lines: LogLine[] = [];
  let firstProblem: number | undefined;

  all.forEach((rawLine, i) => {
    const n = i + 1;
    const m = rawLine.match(STAMP);
    const stamp = m?.[1];
    const text = (stamp ? rawLine.slice(stamp.length) : rawLine).trimEnd();
    if (!text.trim()) return;

    const issue = KNOWN_ISSUES.find((k) => k.match.test(text));
    // A known issue on an otherwise quiet line (e.g. "Unknown Cook Failure") still counts as an error.
    const severity = severityOf(text) ?? (issue ? "error" : null);
    if (!severity) return;

    counts[severity]++;
    if (firstProblem === undefined && (severity === "fatal" || severity === "error")) firstProblem = n;
    if (issue) {
      const hit = hits.get(issue.id) ?? { issue, count: 0, first: n, modules: [] };
      hit.count++;
      if (/LNK20(19|01)|C1083/.test(issue.code)) {
        for (const h of MODULE_HINTS) if (h.match.test(text) && !hit.modules.includes(h.module)) hit.modules.push(h.module);
      }
      hits.set(issue.id, hit);
    }
    if (shown[severity] < MAX_SHOWN || issue) {
      shown[severity]++;
      lines.push({ n, severity, stamp, text, issue: issue?.id });
    }
  });

  return {
    totalLines: all.length,
    lines,
    counts,
    // Crashes first, then by where they first appear.
    hits: [...hits.values()].sort((a, b) => rank(a) - rank(b) || a.first - b.first),
    firstProblem,
    truncated,
  };
}

const RUNTIME = new Set(["access-violation-null", "access-violation", "assertion", "pure-virtual", "gpu-crash", "vram", "oom"]);
const SUMMARY = new Set(["lnk1120", "msb3073", "automation-exit"]);
/** Crashes first, summary lines ("N unresolved externals", "exited with code") last. */
const rank = (h: IssueHit) => (RUNTIME.has(h.issue.id) ? 0 : SUMMARY.has(h.issue.id) ? 2 : 1);

/** Splits a line into plain text and emphasised parts (error codes, file:line, quoted names) for display. */
export function emphasis(text: string): { t: string; em?: "code" | "path" | "name" }[] {
  const re = /\b(?:C\d{4}|LNK\d{4}|MSB\d{4}|EXCEPTION_[A-Z_]+)\b|(?:[A-Za-z]:)?[\w./\\-]+\.(?:cpp|h|hpp|inl|cs|uasset|umap)(?:[:(]\d+\)?)?|'[^'\n]{1,80}'/g;
  const out: { t: string; em?: "code" | "path" | "name" }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const s = m[0];
    const at = m.index ?? 0;
    if (at > last) out.push({ t: text.slice(last, at) });
    out.push({ t: s, em: s.startsWith("'") ? "name" : /\.(cpp|h|hpp|inl|cs|uasset|umap)/.test(s) ? "path" : "code" });
    last = at + s.length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
