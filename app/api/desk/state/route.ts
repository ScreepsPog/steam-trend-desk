import { NextResponse } from "next/server";
import { checkClaude } from "@/lib/claude";
import { chinaBusy } from "@/lib/china";
import { followupsBusy } from "@/lib/followups";
import { ideaBusy } from "@/lib/idea";
import { planBusy } from "@/lib/launch";
import { pitchBusy } from "@/lib/pitch";
import { currentStatus } from "@/lib/runner";
import { reviewBusy } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

/**
 * What only this server knows, for the pages the desktop app draws itself (desktop/src/web): whether
 * Claude Code is ready to research on the subscription (checkClaude, cached 30 s), whether starting
 * research needs the passcode, the report run's status, and which research runs are in progress here.
 * Local only; no Claude call beyond the sign-in check.
 */
export async function GET() {
  const [claude, status] = await Promise.all([checkClaude(), currentStatus()]);
  return NextResponse.json({
    claude,
    passcodeRequired: Boolean(process.env.UPDATE_PASSCODE),
    status,
    busy: {
      report: status.state === "running",
      followups: followupsBusy(),
      idea: ideaBusy(),
      plan: planBusy(),
      review: reviewBusy(),
      china: chinaBusy(),
      pitch: pitchBusy(),
    },
  });
}
