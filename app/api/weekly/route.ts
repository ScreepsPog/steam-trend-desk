import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { isWeekId, getWeek } from "@/lib/weekly";
import { autoReview, claimReview, getReview, MIN_DAYS, reviewBusy, runReview } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

/**
 * GET ?week=… — that week's review (the page polls it while it's written).
 * GET ?run=1 with `Authorization: Bearer $CRON_SECRET` — writes the review for any recent week that has
 * all 7 daily reports and no review yet (the same check runs by itself after every daily report), and
 * waits until a review being written is finished, so launcher/daily-run.ps1 doesn't stop the server under it.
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
  let started: string | null = null;
  if (!reviewBusy()) {
    const claude = await checkClaude(true);
    if (!claude.ok) return NextResponse.json({ ok: false, error: claude.message }, { status: 503 });
    started = await autoReview();
  }
  const until = Date.now() + 18 * 60_000;
  while (reviewBusy() && Date.now() < until) await new Promise((r) => setTimeout(r, 5000));
  return NextResponse.json({ ok: true, started, review: started ? (await getReview(started))?.state : undefined });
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
