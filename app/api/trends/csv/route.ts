import { type NextRequest } from "next/server";
import { toCsv } from "@/lib/csv";
import { getTrendHistory, parseRange } from "@/lib/trends";

export const dynamic = "force-dynamic";

/**
 * GET /api/trends/csv?range=14|30|90|all&kind=verdicts|tags — the /trends page data as a CSV download.
 * verdicts: one row per day and category (blank verdict = not on that day's board).
 * tags: one row per day and tag, percent of that day's popular new indie releases carrying it.
 * Built from saved reports only; no Claude call.
 */
export async function GET(req: NextRequest) {
  const range = parseRange(req.nextUrl.searchParams.get("range") ?? undefined);
  const kind = req.nextUrl.searchParams.get("kind") === "tags" ? "tags" : "verdicts";
  const t = await getTrendHistory(range);

  const rows: (string | number | null)[][] =
    kind === "tags"
      ? [["date", "tag", "share_pct"], ...t.days.flatMap((day, i) => t.tagRows.filter((r) => r.shares[i] != null).map((r) => [day, r.tag, r.shares[i]]))]
      : [["date", "report_id", "category", "verdict"], ...t.days.flatMap((day, i) => t.verdictRows.map((r) => [day, t.reportIds[i], r.name, r.cells[i]]))];

  const name = `steam-trends-${kind}-${range === "all" ? "all" : `${range}d`}-${t.days[t.days.length - 1] ?? "empty"}.csv`;
  return new Response(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
