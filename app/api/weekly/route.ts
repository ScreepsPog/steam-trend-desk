import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { isWeekId, getWeek } from "@/lib/weekly";
import { followupsBusy, runFollowups } from "@/lib/followups";
import { autoChina } from "@/lib/china";
import { autoWeeklyPitches } from "@/lib/pitch";
import { claimReview, getReview, MIN_DAYS, reviewBusy, runReview } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

/**
 * GET ?week=… — that week's review (the page polls it while it's written).
 * GET ?run=1 with `Authorization: Bearer $CRON_SECRET` — runs what follows a daily report and is still due
 * (lib/followups.ts: the idea of the day, the review of a week with all 7 daily reports, the ideas of the
 * week; the same chain starts by itself after every daily report) and waits until it's all written, so
 * launcher/daily-run.ps1 doesn't stop the server under it.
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
  if (!followupsBusy()) {
    const claude = await checkClaude(true);
    if (!claude.ok) return NextResponse.json({ ok: false, error: claude.message }, { status: 503 });
  }
  const until = Date.now() + 55 * 60_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([runFollowups(), new Promise((r) => (timer = setTimeout(r, until - Date.now())))]);
  clearTimeout(timer);
  // A review or ideas started from a button meanwhile: wait for those too.
  while (followupsBusy() && Date.now() < until) await new Promise((r) => setTimeout(r, 5000));
  return NextResponse.json({ ok: true, busy: followupsBusy() });
}

/** POST { week } — write (or rewrite) a week's review now. Same optional passcode as the New report button. */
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
  // The week's China research and ideas follow its review (they skip themselves if the week already has them).
  after(async () => {
    await runReview(week);
    await autoChina(week).catch((e) => console.error("[china] after review:", e));
    await autoWeeklyPitches(week).catch((e) => console.error("[ideas] after review:", e));
  });
  return NextResponse.json({ ok: true, week }, { status: 202 });
}
