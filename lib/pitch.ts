import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { runClaudeResearch } from "./claude";
import { ideaTitle, listIdeas } from "./idea";
import { listPlans, planTitle } from "./launch";
import { getMeasured, measuredContext } from "./measured";
import { notify } from "./notify";
import { appLine } from "./research";
import { chinaBrief } from "./china";
import { LEVELS, type Level } from "./china-shared";
import { scrubReport } from "./scrub";
import { getLatestReport } from "./storage";
import type { Report } from "./types";
import { dayOf, getWeek, isWeekId, prevWeek, thisWeek, weekContext, weekEnd } from "./weekly";
import { getReview, MIN_DAYS } from "./weekly-review";
import { beginJob } from "./cancel";

/**
 * Game ideas: an idea of the day (after the daily report) and several ideas of the week (after the
 * weekly review), invented for a solo Unreal developer from what the data says is working, plus one
 * original twist, checked against Steam for originality. The owner's 👍/👎 and reasons steer the next
 * ones. Research runs on the subscription like everything else. Files: .data/pitches/<date>_<kind>.json.
 */

const MODEL = process.env.RESEARCH_MODEL || "sonnet";
const WEEKLY_MODEL = process.env.WEEKLY_IDEAS_MODEL || MODEL;
const DIR = path.join(process.cwd(), ".data", "pitches");
const DAILY = { timeoutMs: 15 * 60_000, maxTurns: 70 };
const WEEKLY = { timeoutMs: 35 * 60_000, maxTurns: 160 };
/** How many ideas a weekly set has: the week's best daily idea developed, plus new ones. */
export const WEEKLY_IDEAS = 4;

export type PitchKind = "daily" | "weekly";
export type Reaction = "up" | "down";

export interface PitchIdea {
  title: string;
  hook: string;
  pitch: string;
  /** The familiar genre the idea stands on: a board category and 2–4 exact Steam tags. */
  base: { category: string; tags: string[] };
  twist: string;
  loop: string[];
  /** The 5-second moment a trailer or GIF shows. */
  moment: string;
  why: { point: string; kind: "data" | "opinion"; sources?: number[] }[];
  originality: { score: number; why: string; nearest: { name: string; appid?: number; differs: string }[] };
  success: { score: number; why: string };
  scope: { months: string; fit: "fits" | "tight" | "stretch"; unreal: string; cut: string };
  audience: string;
  price: string;
  /** Deliberately left to the developer (setting, tone, art…). */
  open: string[];
  directions: { name: string; sketch: string }[];
  prototype: string;
  risks: string[];
  /** How it lands with Chinese Steam players, and one change that widens it to both audiences. */
  china?: { fit: Level; note: string; blend: string };
  /** Weekly: the daily idea this one develops (its pitch id). */
  basedOn?: string;
}

export interface PitchResult {
  /** Weekly: the read on the week that shaped the set. */
  theme?: string;
  ideas: PitchIdea[];
  sources: { title: string; url: string }[];
}

export interface Pitch {
  id: string;
  kind: PitchKind;
  /** The day (daily) or the Monday of the week (weekly). */
  date: string;
  createdAt: string;
  state: "running" | "done" | "failed";
  finishedAt?: string;
  error?: string;
  reportId?: string;
  result?: PitchResult;
  /** Keyed by idea index. */
  feedback?: Record<string, { reaction: Reaction; why?: string; at: string }>;
}

// ---- Storage ----
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const pitchId = (kind: PitchKind, date: string) => `${date}_${kind}`;
export function parsePitchId(id: unknown): { kind: PitchKind; date: string } | null {
  const m = typeof id === "string" ? /^(\d{4}-\d{2}-\d{2})_(daily|weekly)$/.exec(id) : null;
  if (!m || !isDate(m[1]) || (m[2] === "weekly" && !isWeekId(m[1]))) return null;
  return { kind: m[2] as PitchKind, date: m[1] };
}
const fileOf = (id: string) => path.join(DIR, `${id}.json`);
const staleMs = (kind: PitchKind) => (kind === "weekly" ? WEEKLY.timeoutMs : DAILY.timeoutMs) + 3 * 60_000;

async function save(p: Pitch) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(fileOf(p.id), JSON.stringify(p), "utf8");
}

export async function getPitch(id: string): Promise<Pitch | null> {
  if (!parsePitchId(id)) return null;
  try {
    const p = JSON.parse(await fs.readFile(fileOf(id), "utf8")) as Pitch;
    if (p.state === "running" && Date.now() - Date.parse(p.createdAt) > staleMs(p.kind)) return { ...p, state: "failed", error: "Stopped without finishing (the app was probably closed while it ran)." };
    return p;
  } catch {
    return null;
  }
}

/** Newest first. */
export async function listPitches(kind?: PitchKind, limit = 120): Promise<Pitch[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(DIR)).filter((f) => f.endsWith(".json") && (!kind || f.endsWith(`_${kind}.json`)));
  } catch {}
  files.sort((a, b) => b.localeCompare(a));
  const all = await Promise.all(files.slice(0, limit).map((f) => getPitch(f.replace(/\.json$/, ""))));
  return all.filter((p): p is Pitch => p !== null);
}

const WHY_MAX = 300;

/** Saves 👍/👎 (or clears it with null) and an optional reason for one idea. No Claude call. */
export async function setFeedback(id: string, index: number, reaction: Reaction | null, why?: string): Promise<Pitch | null> {
  const p = await getPitch(id);
  if (!p || p.state !== "done" || !p.result || !Number.isInteger(index) || index < 0 || index >= p.result.ideas.length) return null;
  const feedback = { ...(p.feedback ?? {}) };
  if (reaction) {
    const reason = typeof why === "string" ? why.replace(/\s+/g, " ").trim().slice(0, WHY_MAX) : "";
    feedback[index] = { reaction, ...(reason ? { why: reason } : {}), at: new Date().toISOString() };
  } else delete feedback[index];
  const next = { ...p, feedback };
  await save(next);
  return next;
}

// ---- One run at a time (claimed synchronously) ----
let busy = false;
export const pitchBusy = () => busy;

/** Today in the app's day (Pacific, like the reports). */
export const today = () => dayOf(Date.now());

export type StartCheck = { ok: true } | { ok: false; error: string; status: number };

/** Whether an idea set can be written now for a date; doesn't start anything. */
export async function canWrite(kind: PitchKind, date: string): Promise<StartCheck> {
  if (kind === "daily" && date !== today()) return { ok: false, error: "Only today's idea can be written.", status: 400 };
  if (kind === "weekly") {
    if (!isWeekId(date)) return { ok: false, error: "Bad week", status: 400 };
    const days = (await getWeek(date)).days.length;
    if (days < MIN_DAYS) return { ok: false, error: `The week needs at least ${MIN_DAYS} daily reports for ideas of the week; it has ${days}.`, status: 400 };
  }
  const existing = await getPitch(pitchId(kind, date));
  if (existing && existing.state !== "failed") return { ok: false, error: existing.state === "running" ? "Already being written." : "Already written.", status: 409 };
  if (busy) return { ok: false, error: "Ideas are already being written. Try again when they finish.", status: 409 };
  return { ok: true };
}

/** Claims the slot. Returns false when ideas are already being written. */
export function claimPitch() {
  if (busy) return false;
  busy = true;
  beginJob("pitch");
  return true;
}

/** After a daily report: today's idea, unless it exists (a failed one is retried) or today has no report. */
export async function autoDailyPitch(): Promise<string | null> {
  const day = today();
  const report = await getLatestReport();
  if (report.origin === "seed" || dayOf(report.generatedAt) !== day) return null;
  if (!(await canWrite("daily", day)).ok || !claimPitch()) return null;
  console.log(`[ideas] writing the idea of the day for ${day}`);
  await runPitch("daily", day);
  return day;
}

/** After a weekly review: that week's ideas, for any recent week whose review is done and has none yet. */
export async function autoWeeklyPitches(only?: string): Promise<string | null> {
  const weeks = only ? [only] : [thisWeek(), prevWeek(thisWeek())];
  for (const week of weeks) {
    if ((await getReview(week))?.state !== "done") continue;
    if (!(await canWrite("weekly", week)).ok) continue;
    if (!claimPitch()) return null;
    console.log(`[ideas] writing the ideas of the week for ${week}`);
    await runPitch("weekly", week);
    return week;
  }
  return null;
}

// ---- Prompt ----
const SYSTEM = `You are a game designer and Steam market analyst. You invent ORIGINAL game concepts for one solo developer who works in Unreal Engine 5, and you check them against the real Steam market before you suggest them. The developer finds it hard to come up with ideas and has been disappointed by generic AI suggestions, so originality and odds of success both matter, and every idea must be worth their time to read.

How to build an idea (follow this method):
1. Anchor in a genre that is working now. Use the board's Build/Consider categories and the measured Steam numbers you are given. The familiar genre is what lets a player understand the game in five seconds ("familiar, but with one hook", the How To Market A Game rule).
2. Add ONE original twist: a new rule, verb, perspective, constraint or system that changes how the genre plays, not just how it looks. A setting swap ("X but in space"), a genre mash-up list ("cozy roguelike survival deckbuilder") or "X meets Y" alone is not a twist. A good twist creates a moment you could show in a 5-second clip that makes a player say "oh, that's clever".
3. Verify it's original. Search Steam, SteamDB, itch.io, Reddit and "games like" lists for the twist itself. If a released or announced game already plays this way, throw the idea away and make another; don't present it. Name the nearest games honestly and say how this one differs.
4. Fit one person in UE5 in about 6–18 months: systemic depth over handcrafted content volume, no multiplayer backend or live service, art that one person can make with Fab/Megascans, stylised or low-poly assets, or that the twist hides. Say which Unreal features or tools carry the work and what to cut first.
5. Leave room. Pin down the hook, the twist and the core loop; leave setting, tone, story and art style open, and offer 2–3 directions the developer could take it. Write enough that the idea is clear and inspiring (a few sentences per part), not a design document.

6. Think about Chinese players too (Simplified Chinese is one of Steam's biggest languages): say how the idea would land with them, using the China brief when you're given one, and one change that would let it grow with both Chinese and Western audiences without losing its hook.

Score honestly, 1–10: originality (10 = nothing on Steam plays like this; a familiar genre with a modest twist is 5–6) and success (realistic odds for a well-made solo version, given the market data). Don't inflate: most good ideas land at 5–7, and a 9 needs evidence.

Rules:
- Never repeat or lightly reword an idea from the "already suggested" list, and steer away from what the developer disliked, for the reasons they gave.
- Tag each "why it could work" point "data" when it rests on measured or sourced numbers, "opinion" when it's your judgement. Cite sources by index.
- Never invent numbers, app ids or URLs. Only give an appid you saw in the supplied data or in a Steam/SteamDB URL.
- base.category must be a category name from the board when one fits. base.tags must be exact Steam tag names as spelled in the data.
- Never mention blocked pages, HTTP errors or failed fetches.`;

function boardLines(report: Report) {
  return (report.categories ?? [])
    .map((c) => `- ${c.name} [${c.verdict}${c.confidence ? `, ${c.confidence} confidence` : ""}]${c.steamTags?.length ? ` tags: ${c.steamTags.join(", ")};` : ""} ${[c.pitch, c.winningHook && `hook: ${c.winningHook}`, c.scope && `scope: ${c.scope}`, c.trend && `trend: ${c.trend}`].filter(Boolean).join("; ")}`)
    .join("\n");
}

function ideaLine(i: PitchIdea, fb?: { reaction: Reaction; why?: string }) {
  const r = fb ? (fb.reaction === "up" ? `LIKED${fb.why ? `: "${fb.why}"` : ""}` : `DISLIKED${fb.why ? `: "${fb.why}"` : ""}`) : "not rated";
  return `"${i.title}" (${i.base.category}; ${i.base.tags.join(", ")}): ${i.hook} Twist: ${i.twist} → ${r}`;
}

/**
 * Everything suggested before, the owner's reactions, and their own ideas: what to avoid and lean toward.
 * `exclude`: idea sets the prompt shows separately (the weekly run lists the week's ideas of the day itself).
 */
async function tasteContext(exclude: string[], dailyAnchors: boolean) {
  const past = (await listPitches(undefined, 90)).filter((p) => p.state === "done" && p.result && !exclude.includes(p.id));
  const rated: string[] = [];
  const rest: string[] = [];
  for (const p of past)
    p.result!.ideas.forEach((i, n) => {
      const fb = p.feedback?.[n];
      (fb ? rated : rest).push(`- ${ideaLine(i, fb)}`);
    });
  const recentAnchors = (dailyAnchors ? past : [])
    .filter((p) => p.kind === "daily")
    .slice(0, 5)
    .map((p) => p.result!.ideas[0]?.base.category)
    .filter(Boolean);
  const own = (await listIdeas(8)).filter((c) => c.state === "done").map((c) => `- ${ideaTitle(c, 160)}`);
  const plans = (await listPlans(5)).filter((p) => p.state === "done").map((p) => `- ${planTitle(p, 120)}`);
  return `THE DEVELOPER'S TASTE (their reactions steer you; what they disliked, and why, matters most)
${rated.length ? rated.slice(0, 40).join("\n") : "No reactions yet."}

ALREADY SUGGESTED (never repeat these or reword them)
${rest.length ? rest.slice(0, 50).join("\n") : "Nothing yet."}
${recentAnchors.length ? `\nRecent ideas of the day were anchored in: ${recentAnchors.join(", ")}. Use a different anchor unless the data clearly favours one of them.` : ""}
${own.length ? `\nIdeas the developer has checked themselves (shows what they're drawn to; don't copy them):\n${own.join("\n")}` : ""}
${plans.length ? `\nProjects they're planning launches for:\n${plans.join("\n")}` : ""}`;
}

async function marketContext(report: Report) {
  const m = report.marketSnapshot;
  const measured = report.categories?.length ? await getMeasured(report.categories, report.generatedAt).then(measuredContext).catch(() => "") : "";
  return `TODAY'S MARKET REPORT (${report.generatedAt.slice(0, 10)})
Short answer: ${report.headline}

Category board (best bet first):
${boardLines(report)}

Genre success rates (${report.genreRates.basis}; Steam average ${report.genreRates.average}%):
${report.genreRates.rows.map((r) => `- ${r.genre}: ${r.rate}%`).join("\n")}

Recent breakouts:
${report.breakouts.map((b) => `- ${b.name}${b.appid ? ` (appid ${b.appid})` : ""}: ${b.note}`).join("\n")}
${m?.newIndie.length ? `\nPopular new indie releases on Steam (last 90 days, Valve's API):\n${m.newIndie.map(appLine).join("\n")}` : ""}
${m?.upcomingIndie.length ? `\nMost-wishlisted upcoming indie games (the competition that hasn't launched):\n${m.upcomingIndie.map(appLine).join("\n")}` : ""}
${measured ? `\n${measured}` : ""}`;
}

async function dailyPrompt(report: Report) {
  return `Invent today's IDEA OF THE DAY for this solo Unreal developer. Today is ${today()}.

${await marketContext(report)}

${await chinaBrief().catch(() => "")}

${await tasteContext([pitchId("daily", today())], true)}

Write exactly ONE idea, following the method. Spend your research on checking that the twist is original (search for it several ways) and on the nearest games' reception; about 10–20 searches and fetches in total. Return it as structured output with "ideas" holding the one idea. Number sources from 0.`;
}

async function weeklyPrompt(week: string, report: Report) {
  const stats = await getWeek(week);
  const review = await getReview(week);
  const r = review?.state === "done" ? review.result : undefined;
  const dailies = (await listPitches("daily", 14)).filter((p) => p.state === "done" && p.result && p.date >= week && p.date <= weekEnd(week));
  return `Invent the IDEAS OF THE WEEK for the week of ${week} to ${weekEnd(week)}. Today is ${today()}. This is the deep weekly run: take your time and research thoroughly.

THE WEEK'S MEASURED NUMBERS (week over week)
${weekContext(stats)}
${r ? `\nTHE WEEKLY REVIEW\n${r.headline}\n${r.summary}\n${r.shifts.map((s) => `- ${s.title}: ${s.evidence} (${s.meaning})`).join("\n")}` : ""}

THIS WEEK'S IDEAS OF THE DAY (with the developer's reactions)
${dailies.length ? dailies.map((p) => `- [id ${p.id}] ${ideaLine(p.result!.ideas[0], p.feedback?.[0])}`).join("\n") : "None this week."}

${await marketContext(report)}

${await chinaBrief().catch(() => "")}

${await tasteContext(dailies.map((p) => p.id), false)}

Write ${WEEKLY_IDEAS} ideas, each anchored in a DIFFERENT genre:
1. Develop the strongest idea of the day from this week into a fuller, sharper version (prefer what the developer liked; skip any they disliked; if there are none, make this a new idea too). Set basedOn to its id, and improve it rather than restating it.
2. Two new ideas built on this week's strongest measured movement (tags gaining review pace or share, breakouts, the review's shifts).
3. One bolder long shot: higher originality, lower but real odds.
Research deeply: for every idea, search for the twist in several ways (Steam, SteamDB, itch.io, Reddit, "games like"), look at the 2–4 nearest games' reviews to learn what players praised and complained about, and check the hook against How To Market A Game's advice. Use 40–80 searches and fetches in total. Also write "theme": two or three sentences on what this week's data says about where the openings are. Return the result as structured output. Number sources from 0.`;
}

// ---- Schema ----
const src = { type: "array", items: { type: "integer" } };
const IDEA = {
  type: "object",
  required: ["title", "hook", "pitch", "base", "twist", "loop", "moment", "why", "originality", "success", "scope", "audience", "price", "open", "directions", "prototype", "risks", "china"],
  properties: {
    title: { type: "string", description: "A short working title." },
    hook: { type: "string", description: "One line a player would read on the Steam capsule." },
    pitch: { type: "string", description: "3–4 sentences: what the player does and why it's exciting, setting left open." },
    base: {
      type: "object",
      required: ["category", "tags"],
      properties: { category: { type: "string", description: "The familiar genre it stands on (a board category when one fits)." }, tags: { type: "array", items: { type: "string" }, description: "2–4 exact Steam tags." } },
    },
    twist: { type: "string", description: "The one original rule or system, and how it changes play (2–3 sentences)." },
    loop: { type: "array", items: { type: "string" }, description: "The core loop in 3–5 short steps, in order." },
    moment: { type: "string", description: "The 5-second moment a trailer or GIF would show." },
    why: {
      type: "array",
      items: { type: "object", required: ["point", "kind"], properties: { point: { type: "string" }, kind: { type: "string", enum: ["data", "opinion"] }, sources: src } },
      description: "3–5 reasons it could work.",
    },
    originality: {
      type: "object",
      required: ["score", "why", "nearest"],
      properties: {
        score: { type: "integer", minimum: 1, maximum: 10 },
        why: { type: "string" },
        nearest: {
          type: "array",
          items: { type: "object", required: ["name", "differs"], properties: { name: { type: "string" }, appid: { type: "integer" }, differs: { type: "string", description: "How this idea differs from it." } } },
          description: "2–4 nearest existing games.",
        },
      },
    },
    success: { type: "object", required: ["score", "why"], properties: { score: { type: "integer", minimum: 1, maximum: 10 }, why: { type: "string" } } },
    scope: {
      type: "object",
      required: ["months", "fit", "unreal", "cut"],
      properties: {
        months: { type: "string", description: "Solo build time, e.g. '8–12'." },
        fit: { type: "string", enum: ["fits", "tight", "stretch"] },
        unreal: { type: "string", description: "Unreal features, tools or assets that carry the work." },
        cut: { type: "string", description: "What to cut first if time runs short." },
      },
    },
    audience: { type: "string", description: "Who buys it: the players and the games they already love." },
    price: { type: "string", description: "Just the price or a range, e.g. '$9.99–14.99'." },
    open: { type: "array", items: { type: "string" }, description: "What's deliberately left to the developer, e.g. 'Setting: …'." },
    directions: {
      type: "array",
      items: { type: "object", required: ["name", "sketch"], properties: { name: { type: "string" }, sketch: { type: "string", description: "2–3 sentences." } } },
      description: "2–3 different ways to take it.",
    },
    prototype: { type: "string", description: "The 2-week prototype that proves the fun." },
    risks: { type: "array", items: { type: "string" } },
    china: {
      type: "object",
      required: ["fit", "note", "blend"],
      properties: {
        fit: { type: "string", enum: [...LEVELS], description: "How well it fits Chinese Steam players." },
        note: { type: "string", description: "Why, in 1–2 sentences." },
        blend: { type: "string", description: "One change that widens it to both Chinese and Western audiences." },
      },
    },
    basedOn: { type: "string", description: "Weekly only: the id of the idea of the day this develops." },
  },
};
const SCHEMA = {
  type: "object",
  required: ["ideas", "sources"],
  properties: {
    theme: { type: "string" },
    ideas: { type: "array", items: IDEA },
    sources: { type: "array", items: { type: "object", required: ["title", "url"], properties: { title: { type: "string" }, url: { type: "string" } } } },
  },
};

// ---- Normalize ----
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const strs = (v: unknown, max = 8) => arr<unknown>(v).map(str).filter(Boolean).slice(0, max);
const score = (v: unknown) => (Number.isFinite(v) ? Math.min(10, Math.max(1, Math.round(v as number))) : 5);
const FITS = ["fits", "tight", "stretch"] as const;

function normalize(raw: unknown, kind: PitchKind, dailyIds: string[]): PitchResult {
  const d = (raw ?? {}) as Record<string, unknown>;
  const sources = arr<{ title?: unknown; url?: unknown }>(d.sources)
    .filter((x) => typeof x?.url === "string" && /^https?:\/\//.test(x.url as string))
    .map((x) => ({ title: str(x.title) || (x.url as string), url: x.url as string }));
  const valid = (ids: unknown) => arr<unknown>(ids).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < sources.length);
  const ideas = arr<Record<string, unknown>>(d.ideas)
    .map((i): PitchIdea => {
      const base = (i.base ?? {}) as Record<string, unknown>;
      const o = (i.originality ?? {}) as Record<string, unknown>;
      const s = (i.success ?? {}) as Record<string, unknown>;
      const sc = (i.scope ?? {}) as Record<string, unknown>;
      const basedOn = str(i.basedOn);
      return {
        title: str(i.title).slice(0, 80),
        hook: str(i.hook),
        pitch: str(i.pitch),
        base: { category: str(base.category), tags: strs(base.tags, 4).filter((t) => t.length <= 40) },
        twist: str(i.twist),
        loop: strs(i.loop, 6),
        moment: str(i.moment),
        why: arr<Record<string, unknown>>(i.why)
          .map((w) => ({ point: str(w.point), kind: (w.kind === "data" ? "data" : "opinion") as "data" | "opinion", sources: valid(w.sources) }))
          .filter((w) => w.point)
          .slice(0, 6),
        originality: {
          score: score(o.score),
          why: str(o.why),
          nearest: arr<Record<string, unknown>>(o.nearest)
            .map((n) => ({ name: str(n.name), appid: Number.isInteger(n.appid) && (n.appid as number) > 0 ? (n.appid as number) : undefined, differs: str(n.differs) }))
            .filter((n) => n.name)
            .slice(0, 6),
        },
        success: { score: score(s.score), why: str(s.why) },
        scope: { months: str(sc.months).slice(0, 20), fit: (FITS.includes(sc.fit as never) ? sc.fit : "tight") as PitchIdea["scope"]["fit"], unreal: str(sc.unreal), cut: str(sc.cut) },
        audience: str(i.audience),
        price: str(i.price).slice(0, 30),
        open: strs(i.open, 6),
        directions: arr<Record<string, unknown>>(i.directions)
          .map((x) => ({ name: str(x.name), sketch: str(x.sketch) }))
          .filter((x) => x.name && x.sketch)
          .slice(0, 3),
        prototype: str(i.prototype),
        risks: strs(i.risks, 5),
        ...(() => {
          const c = (i.china ?? {}) as Record<string, unknown>;
          return str(c.note) ? { china: { fit: (LEVELS.includes(c.fit as Level) ? c.fit : "good") as Level, note: str(c.note), blend: str(c.blend) } } : {};
        })(),
        ...(kind === "weekly" && dailyIds.includes(basedOn) ? { basedOn } : {}),
      };
    })
    .filter((i) => i.title && i.hook && i.twist)
    .slice(0, kind === "daily" ? 1 : WEEKLY_IDEAS + 1);
  const r: PitchResult = { ...(kind === "weekly" && str(d.theme) ? { theme: str(d.theme) } : {}), ideas, sources };
  return scrubReport(r as never) as unknown as PitchResult;
}

/** Writes a daily idea or a week's ideas; the caller has claimed the slot. Never throws; frees it. */
export async function runPitch(kind: PitchKind, date: string) {
  const started: Pitch = { id: pitchId(kind, date), kind, date, createdAt: new Date().toISOString(), state: "running" };
  try {
    await save(started);
    const report = await getLatestReport();
    const dailyIds = kind === "weekly" ? (await listPitches("daily", 14)).map((p) => p.id) : [];
    const { data } = await runClaudeResearch({
      system: SYSTEM,
      prompt: kind === "daily" ? await dailyPrompt(report) : await weeklyPrompt(date, report),
      schema: SCHEMA,
      model: kind === "daily" ? MODEL : WEEKLY_MODEL,
      ...(kind === "daily" ? DAILY : WEEKLY),
      job: "pitch",
    });
    const result = normalize(data, kind, dailyIds);
    if (!result.ideas.length) throw new Error("The ideas came back incomplete");
    await save({ ...started, state: "done", finishedAt: new Date().toISOString(), reportId: report.id, result });
    const first = result.ideas[0];
    notify(kind === "daily" ? `Idea of the day: ${first.title}` : `${result.ideas.length} ideas of the week`, kind === "daily" ? first.hook : result.ideas.map((i) => i.title).join(" · "), `/ideas?id=${started.id}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[ideas] ${kind} failed:`, message);
    await save({ ...started, state: "failed", finishedAt: new Date().toISOString(), error: message }).catch(() => {});
  } finally {
    busy = false;
  }
}
