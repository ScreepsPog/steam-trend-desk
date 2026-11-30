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

export async function getWatchlist(): Promise<WatchItem[]> {
  try {
    const items = JSON.parse(await fs.readFile(FILE, "utf8")) as WatchItem[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
