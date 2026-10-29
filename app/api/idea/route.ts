import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { cleanInput, cleanName, createIdea, getIdea, ideaBusy, listIdeas, renameIdea, runIdea } from "@/lib/idea";

export const dynamic = "force-dynamic";

/** GET ?id=… — one check (the page polls this while it runs). Without id — recent checks. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ checks: await listIdeas() });
  const check = await getIdea(id);
  return check ? NextResponse.json(check) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** POST — start a check. Same optional passcode as the New report button. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { passcode?: string; input?: unknown; name?: unknown };
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode && body.passcode !== passcode) {
    return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
  }
  const input = cleanInput(body.input);
  if (!input) return NextResponse.json({ error: "Describe the idea in at least a sentence." }, { status: 400 });
  if (ideaBusy()) return NextResponse.json({ error: "Another idea is being checked. Try again when it finishes." }, { status: 409 });

  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ error: claude.message }, { status: 503 });

  const check = await createIdea(input, cleanName(body.name));
  if (!check) return NextResponse.json({ error: "Another idea is being checked. Try again when it finishes." }, { status: 409 });
  after(() => runIdea(check));
  return NextResponse.json({ id: check.id }, { status: 202 });
}

/** PATCH { id, name } — name or rename a saved check (an empty name clears it). Costs nothing; no Claude call. */
export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; name?: unknown };
  if (typeof body.id !== "string") return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const check = await renameIdea(body.id, cleanName(body.name));
  return check ? NextResponse.json({ id: check.id, name: check.name ?? null }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
