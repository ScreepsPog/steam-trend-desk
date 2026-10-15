import { NextResponse } from "next/server";
import { checkClaude } from "@/lib/claude";
import { currentStatus } from "@/lib/runner";

export const dynamic = "force-dynamic";

export async function GET() {
  const [status, claude] = await Promise.all([currentStatus(), checkClaude()]);
  return NextResponse.json({ ...status, claude, passcodeRequired: Boolean(process.env.UPDATE_PASSCODE) });
}
