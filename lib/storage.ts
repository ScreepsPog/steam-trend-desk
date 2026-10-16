import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import seed from "@/data/seed-report.json";
import { scrubReport } from "./scrub";
import type { Report, ReportSummary, RunStatus } from "./types";

/**
 * Reports are stored as one JSON file per run under .data/reports/, plus a
 * .data/status.json that tracks the run in progress.
 */

const SEED = scrubReport(seed as Report);
const DATA_DIR = path.join(process.cwd(), ".data");
const MAX_HISTORY = 60;

async function readText(key: string): Promise<string | null> {
  try {
    return await fs.readFile(path.join(DATA_DIR, key), "utf8");
  } catch {
    return null;
  }
}

async function writeText(key: string, body: string) {
  const file = path.join(DATA_DIR, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body, "utf8");
}

async function listReportKeys(): Promise<string[]> {
  try {
    const files = await fs.readdir(path.join(DATA_DIR, "reports"));
    return files.filter((f) => f.endsWith(".json")).map((f) => `reports/${f}`);
  } catch {
    return [];
  }
}

// Report ids start with an ISO timestamp, so sorting keys sorts by time.
const idFromKey = (key: string) => key.replace(/^reports\//, "").replace(/\.json$/, "");

/** e.g. 2026-10-14T13-00-05-123Z_scheduled — time-sortable, origin readable without opening the file. */
export function newReportId(origin: Report["origin"], date = new Date()) {
  return `${date.toISOString().replace(/[:.]/g, "-")}_${origin}`;
}

function summaryFromId(id: string): ReportSummary | null {
  const m = id.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_(seed|manual|scheduled)$/);
  if (!m) return null;
  const generatedAt = `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`;
  return { id, generatedAt, origin: m[6] as Report["origin"] };
}

export async function saveReport(report: Report) {
  await writeText(`reports/${report.id}.json`, JSON.stringify(report));
}

export async function listReports(): Promise<ReportSummary[]> {
  const keys = (await listReportKeys()).sort().reverse().slice(0, MAX_HISTORY);
  const out = keys
    .map((key) => summaryFromId(idFromKey(key)))
    .filter((s): s is ReportSummary => s !== null);
  out.push({ id: SEED.id, generatedAt: SEED.generatedAt, origin: SEED.origin });
  return out;
}

/** Every saved report (no history cap), newest first, plus the seed. For long-range trends. */
export async function listAllReports(): Promise<ReportSummary[]> {
  const keys = (await listReportKeys()).sort().reverse();
  const out = keys.map((key) => summaryFromId(idFromKey(key))).filter((s): s is ReportSummary => s !== null);
  out.push({ id: SEED.id, generatedAt: SEED.generatedAt, origin: SEED.origin });
  return out;
}

export async function getReport(id: string): Promise<Report | null> {
  if (id === SEED.id) return SEED;
  if (!/^[\w-]+$/.test(id)) return null;
  const text = await readText(`reports/${id}.json`);
  if (!text) return null;
  try {
    return scrubReport(JSON.parse(text) as Report);
  } catch {
    return null;
  }
}

export async function getLatestReport(): Promise<Report> {
  const keys = (await listReportKeys()).sort();
  for (let i = keys.length - 1; i >= 0; i--) {
    const r = await getReport(idFromKey(keys[i]));
    if (r) return r;
  }
  return SEED;
}

export async function getStatus(): Promise<RunStatus> {
  const text = await readText("status.json");
  if (!text) return { state: "idle" };
  try {
    return JSON.parse(text) as RunStatus;
  } catch {
    return { state: "idle" };
  }
}

export async function setStatus(status: RunStatus) {
  await writeText("status.json", JSON.stringify(status));
}

