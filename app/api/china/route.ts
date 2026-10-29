import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { chinaBusy, claimChina, getChina, runChina } from "@/lib/china";
import { thisWeek } from "@/lib/weekly";

export const dynamic = "force-dynamic";

/** GET — this week's China research (the page polls it while it's written). */
export async function GET() {
  return NextResponse.json({ research: await getChina(thisWeek()), busy: chinaBusy() });
}

/** POST — research the Chinese market now (replaces this week's). Same optional passcode as the New report button. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { passcode?: string };
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode && body.passcode !== passcode) return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
  if (chinaBusy()) return NextResponse.json({ error: "The China research is already running." }, { status: 409 });
  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ error: claude.message }, { status: 503 });
  if (!claimChina()) return NextResponse.json({ error: "The China research is already running." }, { status: 409 });
  const week = thisWeek();
  after(() => runChina(week));
  return NextResponse.json({ ok: true, week }, { status: 202 });
}
