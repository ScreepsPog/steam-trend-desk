import "server-only";
import { listAllReports } from "./storage";
import { addDays, comparePeriods, dayOf, type PeriodStats } from "./weekly";

/**
 * Month-over-month results from saved daily reports only (no Claude call): the same comparison as the
 * weekly review (lib/weekly.ts `comparePeriods`), for a calendar month (Pacific) against the month before.
 * Month ids are "YYYY-MM".
 */

export const monthOf = (day: string) => day.slice(0, 7);
export const monthStart = (month: string) => `${month}-01`;
export const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export const prevMonth = (month: string) => monthOf(addDays(monthStart(month), -1));
export const thisMonth = () => monthOf(dayOf(Date.now()));
export const isMonthId = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export interface MonthStats extends PeriodStats {
  month: string;
}

/** Months that have at least one daily report, newest first. */
export async function listMonths(): Promise<string[]> {
  const months = new Set<string>();
  for (const s of await listAllReports()) if (s.origin !== "seed") months.add(monthOf(dayOf(s.generatedAt)));
  return [...months].sort().reverse();
}

export async function getMonth(month: string): Promise<MonthStats> {
  return { month, ...(await comparePeriods(monthStart(month), monthEnd(month), monthStart(prevMonth(month)))) };
}

export const monthLabel = (month: string, short = false) =>
  new Date(Date.parse(`${month}-15T12:00:00Z`)).toLocaleDateString("en-US", { month: short ? "short" : "long", year: "numeric", timeZone: "UTC" });
