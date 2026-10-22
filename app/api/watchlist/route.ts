import { NextResponse, type NextRequest } from "next/server";
import { addWatch, getWatchlist, removeWatch, watchKey, type WatchType } from "@/lib/watchlist";

export const dynamic = "force-dynamic";
const TYPES: WatchType[] = ["category", "tag", "game"];

export async function GET() {
  return NextResponse.json({ items: await getWatchlist() });
}

/** POST { type, label, appid? } adds; DELETE { type, label, appid? } removes. No Claude call. */
async function change(req: NextRequest, add: boolean) {
  const body = (await req.json().catch(() => ({}))) as { type?: unknown; label?: unknown; appid?: unknown };
  const type = TYPES.find((t) => t === body.type);
  const label = typeof body.label === "string" ? body.label.trim() : "";
  const appid = Number.isInteger(body.appid) && (body.appid as number) > 0 ? (body.appid as number) : undefined;
  if (!type || !label || (type === "game" && !appid)) return NextResponse.json({ error: "Missing type, label or appid" }, { status: 400 });
  const items = add ? await addWatch(type, label, appid) : await removeWatch(type, watchKey(type, label, appid));
  return NextResponse.json({ items });
}
export const POST = (req: NextRequest) => change(req, true);
export const DELETE = (req: NextRequest) => change(req, false);
