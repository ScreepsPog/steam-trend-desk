import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

/** The last applied update (.data/update.json), written by the desktop app (desktop/src/main.rs) or launcher/apply-update.ps1. */
export interface AppUpdate {
  checkedAt: string;
  status: "updated" | "current" | "skipped" | "failed";
  message: string;
  /** Short commit id the app is on. */
  head?: string;
  /** When the last successful update happened, and its commit subjects. */
  updatedAt?: string;
  changes?: string[];
}

export async function getAppUpdate(): Promise<AppUpdate | null> {
  try {
    // PowerShell may still write a BOM on some setups; strip it before parsing.
    const text = (await fs.readFile(path.join(process.cwd(), ".data", "update.json"), "utf8")).replace(/^﻿/, "");
    const u = JSON.parse(text) as AppUpdate;
    if (!u || typeof u.status !== "string") return null;
    const changes = Array.isArray(u.changes) ? u.changes : typeof u.changes === "string" ? [u.changes] : [];
    return { ...u, changes: changes.filter((c): c is string => typeof c === "string" && c.trim() !== "").slice(0, 12) };
  } catch {
    return null;
  }
}
