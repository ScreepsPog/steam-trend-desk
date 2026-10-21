/** Launch plan labels and shapes, shared by the server (lib/launch.ts) and the page's client components. */

export const STAGES = {
  idea: "Idea / paper design",
  prototype: "Prototype",
  "vertical-slice": "Vertical slice",
  production: "Full production",
  "content-complete": "Content complete / polishing",
  "early-access": "Out in Early Access",
} as const;
export type Stage = keyof typeof STAGES;

export const STEAM_PAGE = { none: "Not yet", draft: "Being made", live: "Live (coming soon)" } as const;
export const DEMO = { none: "No demo", planned: "Planned", ready: "Ready, not public", public: "Public demo" } as const;

export const GRANULARITY = {
  overview: "Big picture: phases and monthly milestones",
  weekly: "Week by week",
  daily: "Day by day",
} as const;
export type Granularity = keyof typeof GRANULARITY;
/** Longest span per granularity, in days, so a plan stays readable and fits in one research run. */
export const MAX_SPAN: Record<Granularity, number> = { overview: 730, weekly: 365, daily: 120 };

/** Workstreams: every scheduled item belongs to one; the charts colour by them (fixed order). */
export const STREAMS = {
  "steam-page": "Steam page & assets",
  "demo-events": "Demo, Next Fest & events",
  community: "Community & social",
  creators: "Creators & press",
  launch: "Launch",
  build: "Game & build",
} as const;
export type Stream = keyof typeof STREAMS;
export const STREAM_KEYS = Object.keys(STREAMS) as Stream[];

export const FOCUS = {
  "steam-page": "Steam page, capsule & trailer",
  demo: "Demo & Next Fest",
  festivals: "Festivals & showcases",
  creators: "Streamers & YouTubers",
  social: "Social media & community",
  press: "Press",
  launch: "Launch week & discounts",
  budget: "Little or no budget",
} as const;
export type Focus = keyof typeof FOCUS;

export interface LaunchInput {
  /** The idea check this plan builds on, if any. */
  ideaId?: string;
  pitch: string;
  genre?: string;
  stage: Stage;
  steamPage: keyof typeof STEAM_PAGE;
  wishlists?: number;
  followers?: string;
  demo: keyof typeof DEMO;
  release?: string;
  team?: string;
  hoursPerWeek?: number;
  budget?: string;
  price?: string;
  notes?: string;
  granularity: Granularity;
  /** First day of the plan, YYYY-MM-DD. */
  start: string;
  spanDays: number;
  focus: Focus[];
}

export interface Phase {
  id: string;
  name: string;
  start: string;
  end: string;
  goal: string;
}
export interface ScheduleItem {
  id: string;
  /** YYYY-MM-DD: the day (daily), the week's Monday (weekly) or the month's first day (overview). */
  date: string;
  title: string;
  detail: string;
  stream: Stream;
  phaseId?: string;
  hours?: number;
  /** Optional link to a source that explains how (0-based into sources). */
  sources?: number[];
}
export interface LaunchResult {
  headline: string;
  summary: string;
  stage: { label: string; summary: string };
  path: { name: string; why: string; alternatives: { name: string; whyNot: string }[] };
  hook: { line: string; verdict: "strong" | "needs-work" | "unclear"; notes: string; fixes: string[] };
  phases: Phase[];
  schedule: ScheduleItem[];
  /** Wishlist goals over time. Every target is either quoted from a source or marked opinion. */
  wishlists: { date: string; target: number; basis: string; kind: "data" | "opinion"; sources?: number[] }[];
  /** How the owner's marketing time should split across workstreams (percent; sums to about 100). */
  effort: { stream: Stream; percent: number; why: string }[];
  events: { name: string; date: string; endDate?: string; fit: string; deadline?: string; sources?: number[] }[];
  benchmarks: { label: string; value: string; note: string; sources?: number[] }[];
  checklists: { id: string; title: string; items: { id: string; text: string; why?: string }[] }[];
  risks: { risk: string; mitigation: string }[];
  thisWeek: string[];
  /** Versus the plan this one refreshes. */
  changed: string[];
  sources: { title: string; url: string }[];
}

export interface LaunchPlan {
  id: string;
  createdAt: string;
  name?: string;
  input: LaunchInput;
  state: "running" | "done" | "failed";
  finishedAt?: string;
  result?: LaunchResult;
  error?: string;
  /** Ids of ticked schedule items and checklist items. */
  done?: string[];
  /** The plan this one refreshes. */
  previousId?: string;
  reportId?: string;
}
