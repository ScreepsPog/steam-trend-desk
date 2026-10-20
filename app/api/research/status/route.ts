import { NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { currentStatus } from "@/lib/runner";

export const dynamic = "force-dynamic";

/** `?light=1` skips the Claude sign-in check (it runs the CLI); the page uses it to notice background runs. */
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("light") === "1") return NextResponse.json(await currentStatus());
  const [status, claude] = await Promise.all([currentStatus(), checkClaude()]);
  return NextResponse.json({ ...status, claude, passcodeRequired: Boolean(process.env.UPDATE_PASSCODE) });
}
