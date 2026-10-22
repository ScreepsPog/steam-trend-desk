import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { isWeekId, getWeek } from "@/lib/weekly";
import { claimReview, getReview, lastCompletedWeek, MIN_DAYS, reviewBusy, runReview } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

/**
 * GET ?week=… — that week's review (the page polls it while it's written).
 * GET ?run=1 with `Authorization: Bearer $CRON_SECRET` — the scheduled Monday review: writes last
 * week's review if it's missing and the week has enough daily reports. Waits for it to finish
 * (launcher/daily-run.ps1 and the desktop app's catch-up call this after the daily run).
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (q.get("run") !== "1") {
    const week = q.get("week") ?? "";
    if (!isWeekId(week)) return NextResponse.json({ error: "Bad week" }, { status: 400 });
    return NextResponse.json({ review: await getReview(week), busy: reviewBusy() });
  }
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const week = lastCompletedWeek();
  const existing = await getReview(week);
  if (existing && existing.state !== "failed") return NextResponse.json({ ok: true, skipped: `Review for ${week} is ${existing.state}` });
  if ((await getWeek(week)).days.length < MIN_DAYS) return NextResponse.json({ ok: true, skipped: `Not enough daily reports for ${week}` });
  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ ok: false, error: claude.message }, { status: 503 });
  if (!claimReview()) return NextResponse.json({ ok: true, skipped: "A review is already being written" });
  await runReview(week);
  return NextResponse.json({ ok: true, week, review: (await getReview(week))?.state });
}

/** POST { week } — write (or rewrite) a week's review now. Same optional passcode as the Update button. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { week?: unknown; passcode?: string };
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode && body.passcode !== passcode) return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
  if (!isWeekId(body.week)) return NextResponse.json({ error: "Bad week" }, { status: 400 });
  const week = body.week;
  if ((await getWeek(week)).days.length < MIN_DAYS) return NextResponse.json({ error: `This week needs at least ${MIN_DAYS} daily reports for a review.` }, { status: 400 });
  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ error: claude.message }, { status: 503 });
  if (!claimReview()) return NextResponse.json({ error: "A review is already being written. Try again when it finishes." }, { status: 409 });
  after(() => runReview(week));
  return NextResponse.json({ ok: true, week }, { status: 202 });
}
