import "server-only";
import { autoChina, chinaBusy } from "./china";
import { autoDailyPitch, autoWeeklyPitches, pitchBusy } from "./pitch";
import { autoReview, reviewBusy } from "./weekly-review";

/**
 * What runs after a daily report, one after another (each is a research run on the subscription):
 * today's idea of the day, then the weekly review when the week has all 7 daily reports, then the
 * China research for a reviewed week (lib/china.ts), then the ideas of the week once a week's review
 * is done (they read the China research). Each step skips itself when it isn't due, so
 * calling this again (GET /api/weekly?run=1, the desktop catch-up) only waits or catches up.
 */

let chain: Promise<void> | null = null;
/** Set when the owner cancels one of these steps: the rest of this chain is skipped too. */
let stopped = false;
export function stopFollowups() {
  if (chain) stopped = true;
}

/** True while anything here (or a review or ideas started from their buttons) is being written. */
export const followupsBusy = () => chain !== null || reviewBusy() || pitchBusy() || chinaBusy();

const step = (name: string, fn: () => Promise<unknown>) =>
  stopped ? Promise.resolve(console.log(`[followups] ${name}: skipped (cancelled)`)) : fn().catch((e) => console.error(`[followups] ${name}:`, e instanceof Error ? e.message : e));

export function runFollowups(): Promise<void> {
  if (!chain) stopped = false;
  chain ??= (async () => {
    await step("idea of the day", autoDailyPitch);
    await step("weekly review", autoReview);
    await step("China research", () => autoChina());
    await step("ideas of the week", () => autoWeeklyPitches());
  })().finally(() => {
    chain = null;
  });
  return chain;
}
