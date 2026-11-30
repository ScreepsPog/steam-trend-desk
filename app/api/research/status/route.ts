import { NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { currentStatus } from "@/lib/runner";
import { followupsBusy } from "@/lib/followups";
import { getSchedule } from "@/lib/schedule";

export const dynamic = "force-dynamic";

/**
 * `?light=1` skips the Claude sign-in check (it runs the CLI); the page uses it to notice background runs.
 * Both include when the next automatic report is due (lib/schedule.ts), which the desktop app and the 6 AM task use.
 */
export async function GET(req: NextRequest) {
  // `weekly: true` while a weekly review or game ideas are being written (lib/followups.ts), so closing the
  // app, an update or the morning task waits for them.
  if (req.nextUrl.searchParams.get("light") === "1") {
    const [status, schedule] = await Promise.all([currentStatus(), getSchedule()]);
    return NextResponse.json({ ...status, weekly: followupsBusy(), ...schedule });
  }
  const [status, claude, schedule] = await Promise.all([currentStatus(), checkClaude(), getSchedule()]);
  return NextResponse.json({ ...status, weekly: followupsBusy(), ...schedule, claude, passcodeRequired: Boolean(process.env.UPDATE_PASSCODE) });
}
