import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

/** Things the owner follows week to week: categories, Steam tags or games. One small JSON file; no Claude call. */

export type WatchType = "category" | "tag" | "game";
export interface WatchItem {
  type: WatchType;
  /** Lower-cased name, or the app id for a game. */
  key: string;
  label: string;
  appid?: number;
  addedAt: string;
}

const FILE = path.join(process.cwd(), ".data", "watchlist.json");
export const watchKey = (type: WatchType, label: string, appid?: number) => (type === "game" && appid ? String(appid) : label.trim().toLowerCase());

export async function getWatchlist(): Promise<WatchItem[]> {
  try {
    const items = JSON.parse(await fs.readFile(FILE, "utf8")) as WatchItem[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

async function save(items: WatchItem[]) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(items, null, 2), "utf8");
}

export async function addWatch(type: WatchType, label: string, appid?: number): Promise<WatchItem[]> {
  const items = await getWatchlist();
  const k = watchKey(type, label, appid);
  if (!items.some((i) => i.type === type && i.key === k)) {
    items.push({ type, key: k, label: label.trim().slice(0, 120), ...(appid ? { appid } : {}), addedAt: new Date().toISOString() });
    await save(items.slice(-60));
  }
  return items;
}

export async function removeWatch(type: WatchType, k: string): Promise<WatchItem[]> {
  const items = (await getWatchlist()).filter((i) => !(i.type === type && i.key === k));
  await save(items);
  return items;
}
