import type { Category, Report, Verdict } from "./types";

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };

/** Up to 3 Build categories, or the first 3 Consider ones when nothing is Build. Board order is best bet first. */
export function topBets(cats: Category[]): { bets: Category[]; allBuild: boolean } {
  const build = cats.filter((c) => c.verdict === "build").slice(0, 3);
  return build.length ? { bets: build, allBuild: true } : { bets: cats.filter((c) => c.verdict === "consider").slice(0, 3), allBuild: false };
}

/** A plain-text summary of a report (headline, top 3 bets, what changed) for pasting into chat or notes. */
export function reportSummary(report: Report, day: string): string {
  const lines = [`Steam Trend Desk, ${day}`, "", report.headline.trim()];
  const { bets, allBuild } = topBets(report.categories ?? []);
  if (bets.length) {
    lines.push("", allBuild ? "Best bets:" : "Closest to a safe bet:");
    bets.forEach((c, i) => {
      const facts = [c.price, c.scope].filter(Boolean).join(", ");
      lines.push(`${i + 1}. ${c.name} (${LABEL[c.verdict]}): ${c.pitch.trim()}${facts ? ` [${facts}]` : ""}`);
    });
  }
  const changed = (report.whatChanged ?? []).map((s) => s.trim()).filter(Boolean);
  if (changed.length) {
    lines.push("", "What changed:");
    for (const s of changed) lines.push(`- ${s}`);
  }
  return lines.join("\n");
}
