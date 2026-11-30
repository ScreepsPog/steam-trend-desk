import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { claimRunSlot, currentStatus, executeRun, isActive, markStarted, releaseRunSlot } from "@/lib/runner";
import { getSchedule } from "@/lib/schedule";
import { getLatestReport } from "@/lib/storage";

export const dynamic = "force-dynamic";

const cooldownMs = () => Number(process.env.UPDATE_COOLDOWN_MINUTES ?? 10) * 60 * 1000;

/**
 * GET — the automatic report. The 6 AM task (launcher/daily-run.ps1) and the desktop app call it with
 * `Authorization: Bearer $CRON_SECRET` and `?ifDue=1`, which skips the run until 24 hours after the last
 * report started (lib/schedule.ts). `?ifOlderThanHours=N` (older callers) skips it while the latest report
 * is fresher than N hours.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!claimRunSlot()) {
    return NextResponse.json({ ok: true, skipped: "A run is already in progress" });
  }
  // From here every early return gives the slot back; executeRun frees it when the run ends.
  let started = false;
  try {
    if (isActive(await currentStatus())) {
      return NextResponse.json({ ok: true, skipped: "A run is already in progress" });
    }
    if (req.nextUrl.searchParams.get("ifDue") === "1") {
      const schedule = await getSchedule();
      if (!schedule.reportDue) {
        return NextResponse.json({ ok: true, skipped: `Not due yet (next report in ${schedule.nextReportInMinutes} min)`, ...schedule });
      }
    }
    const maxAge = Number(req.nextUrl.searchParams.get("ifOlderThanHours"));
    if (maxAge > 0) {
      const latest = await getLatestReport();
      const ageHours = (Date.now() - new Date(latest.generatedAt).getTime()) / 3_600_000;
      if (latest.origin !== "seed" && ageHours < maxAge) {
        return NextResponse.json({ ok: true, skipped: `Latest report is only ${ageHours.toFixed(1)} h old` });
      }
    }
    const claude = await checkClaude(true);
    if (!claude.ok) {
      return NextResponse.json({ ok: false, error: claude.message }, { status: 503 });
    }
    await markStarted("scheduled");
    started = true;
    const report = await executeRun("scheduled");
    return report
      ? NextResponse.json({ ok: true, reportId: report.id })
      : NextResponse.json({ ok: false, status: await currentStatus() }, { status: 500 });
  } finally {
    if (!started) releaseRunSlot();
  }
}

/** POST — the New report button. Starts a run in the background and returns at once. */
export async function POST(req: NextRequest) {
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode) {
    const body = (await req.json().catch(() => ({}))) as { passcode?: string };
    if (body.passcode !== passcode) {
      return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
    }
  }

  if (!claimRunSlot()) {
    return NextResponse.json({ ok: true, alreadyRunning: true, status: await currentStatus() }, { status: 202 });
  }
  let started = false;
  try {
    const status = await currentStatus();
    if (isActive(status)) {
      return NextResponse.json({ ok: true, alreadyRunning: true, status }, { status: 202 });
    }

    const claude = await checkClaude(true);
    if (!claude.ok) {
      return NextResponse.json({ error: claude.message }, { status: 503 });
    }

    const latest = await getLatestReport();
    const age = Date.now() - new Date(latest.generatedAt).getTime();
    if (latest.origin !== "seed" && age < cooldownMs()) {
      const wait = Math.ceil((cooldownMs() - age) / 60000);
      return NextResponse.json(
        { error: `The report was refreshed ${Math.floor(age / 60000)} min ago. Try again in ${wait} min.` },
        { status: 429 },
      );
    }

    await markStarted("manual");
    started = true;
    after(() => executeRun("manual"));
    return NextResponse.json({ ok: true, started: true, status: await currentStatus() }, { status: 202 });
  } finally {
    if (!started) releaseRunSlot();
  }
}
