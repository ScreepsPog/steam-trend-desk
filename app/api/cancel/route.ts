import { NextResponse, type NextRequest } from "next/server";
import { cancelJob, isJob } from "@/lib/cancel";
import { stopFollowups } from "@/lib/followups";

export const dynamic = "force-dynamic";

/**
 * POST { job } — cancel a research run: report | idea | plan | review | pitch | china (lib/cancel.ts).
 * Stops its Claude Code process now; usage already spent isn't refunded. Cancelling a weekly review,
 * game ideas or China research that started after the daily report also skips the steps queued after it.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { job?: unknown };
  if (!isJob(body.job)) return NextResponse.json({ error: "Bad job" }, { status: 400 });
  const stopped = cancelJob(body.job);
  if (body.job === "review" || body.job === "pitch" || body.job === "china") stopFollowups();
  return NextResponse.json({ ok: true, stopped });
}
