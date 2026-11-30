import { NextResponse } from "next/server";
import { checkClaude } from "@/lib/claude";
import { chinaBusy } from "@/lib/china";
import { pitchBusy } from "@/lib/pitch";
import { reviewBusy } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

/**
 * What only this server knows, for the pages the desktop app draws itself (desktop/src/web): whether
 * Claude Code is ready to research on the subscription (checkClaude, cached 30 s), whether starting
 * research needs the passcode, and which research runs are in progress here. Local only; no Claude call
 * beyond the sign-in check.
 */
export async function GET() {
  const claude = await checkClaude();
  return NextResponse.json({
    claude,
    passcodeRequired: Boolean(process.env.UPDATE_PASSCODE),
    busy: { review: reviewBusy(), china: chinaBusy(), pitch: pitchBusy() },
  });
}
