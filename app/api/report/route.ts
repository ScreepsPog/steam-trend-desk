import { NextResponse, type NextRequest } from "next/server";
import { getLatestReport, getReport } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** GET /api/report — latest report as JSON. ?id=<report id> for a past one. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  const report = id ? await getReport(id) : await getLatestReport();
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(report);
}
