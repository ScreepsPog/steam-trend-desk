import { after, NextResponse, type NextRequest } from "next/server";
import { checkClaude } from "@/lib/claude";
import { cleanInput, cleanName, createPlan, getPlan, listPlans, planBusy, runPlan } from "@/lib/launch";

export const dynamic = "force-dynamic";

/** GET ?id=… — one plan (the page polls this while it runs). Without id — recent plans. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ plans: await listPlans() });
  const plan = await getPlan(id);
  return plan ? NextResponse.json(plan) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** POST — start a plan (or a refresh of one, with previousId). Same optional passcode as the New report button. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { passcode?: string; input?: unknown; name?: unknown; previousId?: unknown };
  const passcode = process.env.UPDATE_PASSCODE;
  if (passcode && body.passcode !== passcode) {
    return NextResponse.json({ error: "Wrong passcode", needsPasscode: true }, { status: 401 });
  }
  const input = cleanInput(body.input);
  if (!input) return NextResponse.json({ error: "Describe the game in at least a sentence." }, { status: 400 });
  if (planBusy()) return NextResponse.json({ error: "Another plan is being made. Try again when it finishes." }, { status: 409 });

  const claude = await checkClaude(true);
  if (!claude.ok) return NextResponse.json({ error: claude.message }, { status: 503 });

  const plan = await createPlan(input, cleanName(body.name), typeof body.previousId === "string" ? body.previousId : undefined);
  if (!plan) return NextResponse.json({ error: "Another plan is being made. Try again when it finishes." }, { status: 409 });
  after(() => runPlan(plan));
  return NextResponse.json({ id: plan.id }, { status: 202 });
}
