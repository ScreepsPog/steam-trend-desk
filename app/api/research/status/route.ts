import { NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { currentStatus } from "@/lib/runner";
import { followupsBusy } from "@/lib/followups";

export const dynamic = "force-dynamic";

/** `?light=1` skips the Claude sign-in check (it runs the CLI); the page uses it to notice background runs. */
export async function GET(req: NextRequest) {
  // `weekly: true` while a weekly review or game ideas are being written (lib/followups.ts), so closing the
  // app, an update or the morning task waits for them.
  if (req.nextUrl.searchParams.get("light") === "1") return NextResponse.json({ ...(await currentStatus()), weekly: followupsBusy() });
  const [status, claude] = await Promise.all([currentStatus(), checkClaude()]);
  return NextResponse.json({ ...status, weekly: followupsBusy(), claude, passcodeRequired: Boolean(process.env.UPDATE_PASSCODE) });
}
