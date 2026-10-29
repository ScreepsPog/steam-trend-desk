import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { canWrite, claimPitch, getPitch, parsePitchId, pitchBusy, runPitch, setFeedback, today, type PitchKind } from "@/lib/pitch";

export const dynamic = "force-dynamic";

/** GET ?id=<date>_<kind> — one idea set (the page polls it while it's written). */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!parsePitchId(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  return NextResponse.json({ pitch: await getPitch(id), busy: pitchBusy() });
}

/**
 * POST { kind: "daily" } — write today's idea now (when there is none or it failed).
 * POST { kind: "weekly", week } — write a week's ideas now (needs 3+ daily reports in the week).
 * Same optional passcode as the New report button.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { kind?: unknown; week?: unknown; passcode?: string };
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode && body.passcode !== passcode) return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
  if (body.kind !== "daily" && body.kind !== "weekly") return NextResponse.json({ error: "Bad kind" }, { status: 400 });
  const kind = body.kind as PitchKind;
  const date = kind === "daily" ? today() : typeof body.week === "string" ? body.week : "";
  const check = await canWrite(kind, date);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ error: claude.message }, { status: 503 });
  if (!claimPitch()) return NextResponse.json({ error: "Ideas are already being written. Try again when they finish." }, { status: 409 });
  after(() => runPitch(kind, date));
  return NextResponse.json({ ok: true, id: `${date}_${kind}` }, { status: 202 });
}

/** PATCH { id, index, reaction: "up" | "down" | null, why? } — your reaction to one idea. No Claude call. */
export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; index?: unknown; reaction?: unknown; why?: unknown };
  const reaction = body.reaction === "up" || body.reaction === "down" ? body.reaction : body.reaction === null ? null : undefined;
  if (typeof body.id !== "string" || typeof body.index !== "number" || reaction === undefined) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const p = await setFeedback(body.id, body.index, reaction, typeof body.why === "string" ? body.why : undefined);
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true, feedback: p.feedback ?? {} });
}
