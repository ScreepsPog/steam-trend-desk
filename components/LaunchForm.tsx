"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DEMO, FOCUS, GRANULARITY, STAGES, STEAM_PAGE, type Granularity } from "@/lib/launch-shared";
import CancelRun from "@/components/CancelRun";

/** The launch plan form: the project, where it stands, and how detailed the plan should be. */

export interface IdeaOption {
  id: string;
  title: string;
  pitch: string;
  genre?: string;
  team?: string;
  price?: string;
}
export interface LaunchPrefill {
  from?: string;
  name?: string;
  values: Partial<Values>;
}

const SPANS: Record<Granularity, { days: number; label: string }[]> = {
  overview: [
    { days: 91, label: "3 months" },
    { days: 182, label: "6 months" },
    { days: 365, label: "12 months" },
    { days: 548, label: "18 months" },
    { days: 730, label: "24 months" },
  ],
  weekly: [
    { days: 28, label: "4 weeks" },
    { days: 56, label: "8 weeks" },
    { days: 84, label: "12 weeks" },
    { days: 182, label: "6 months" },
    { days: 365, label: "12 months" },
  ],
  daily: [
    { days: 14, label: "2 weeks" },
    { days: 28, label: "4 weeks" },
    { days: 42, label: "6 weeks" },
    { days: 56, label: "8 weeks" },
    { days: 84, label: "12 weeks" },
    { days: 112, label: "16 weeks" },
  ],
};
const DEFAULT_SPAN: Record<Granularity, number> = { overview: 365, weekly: 84, daily: 56 };
const DETAIL_HINT: Record<Granularity, string> = {
  overview: "Phases and a few milestones a month. Good for seeing the whole road to launch.",
  weekly: "A handful of steps for every week. Good for the next few months.",
  daily: "Small steps for every working day. Good for the next sprint, such as the run-up to Next Fest.",
};

type Values = {
  ideaId: string;
  pitch: string;
  genre: string;
  stage: keyof typeof STAGES;
  steamPage: keyof typeof STEAM_PAGE;
  wishlists: string;
  followers: string;
  demo: keyof typeof DEMO;
  release: string;
  team: string;
  hoursPerWeek: string;
  budget: string;
  price: string;
  notes: string;
  granularity: Granularity;
  spanDays: number;
  start: string;
  focus: string[];
};

const today = () => new Date().toLocaleDateString("en-CA");
const EMPTY: Values = {
  ideaId: "",
  pitch: "",
  genre: "",
  stage: "production",
  steamPage: "none",
  wishlists: "",
  followers: "",
  demo: "none",
  release: "",
  team: "",
  hoursPerWeek: "",
  budget: "",
  price: "",
  notes: "",
  granularity: "weekly",
  spanDays: DEFAULT_SPAN.weekly,
  start: "",
  focus: [],
};
const DRAFT_KEY = "std:launch-draft";

export default function LaunchForm({
  ideas,
  runningId,
  passcodeRequired,
  disabledReason,
  prefill,
}: {
  ideas: IdeaOption[];
  runningId?: string;
  passcodeRequired: boolean;
  disabledReason?: string;
  prefill?: LaunchPrefill;
}) {
  const router = useRouter();
  const [v, setV] = useState<Values>(() => ({ ...EMPTY, start: today(), ...(prefill?.values ?? {}) }));
  const [name, setName] = useState(prefill?.name ?? "");
  const [pending, setPending] = useState<string | undefined>(runningId);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  // Keep an unsent draft across reloads (a refresh or idea link wins over the draft).
  useEffect(() => {
    if (prefill) return;
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) setV((cur) => ({ ...cur, ...JSON.parse(saved), start: today() }));
    } catch {}
  }, [prefill]);
  const set = <K extends keyof Values>(k: K, value: Values[K]) =>
    setV((cur) => {
      const next = { ...cur, [k]: value };
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

  const chooseIdea = (id: string) => {
    const idea = ideas.find((i) => i.id === id);
    setV((cur) => ({
      ...cur,
      ideaId: id,
      pitch: idea ? idea.pitch : cur.pitch,
      genre: idea?.genre ?? cur.genre,
      team: idea?.team ?? cur.team,
      price: idea?.price ?? cur.price,
    }));
    if (idea && !name) setName(idea.title);
  };

  const chooseDetail = (g: Granularity) => {
    setV((cur) => {
      const fits = SPANS[g].some((s) => s.days === cur.spanDays);
      return { ...cur, granularity: g, spanDays: fits ? cur.spanDays : DEFAULT_SPAN[g] };
    });
  };

  const endDay = useMemo(() => {
    const t = Date.parse(v.start || today());
    return Number.isNaN(t) ? "" : new Date(t + v.spanDays * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }, [v.start, v.spanDays]);

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      const res = await fetch(`/api/launch?id=${encodeURIComponent(pending)}`, { cache: "no-store" });
      const plan = (await res.json().catch(() => null)) as { state?: string; error?: string } | null;
      if (!plan || plan.state === "running") return;
      setPending(undefined);
      if (plan.state === "failed") setError(plan.error ?? "The plan failed.");
      router.push(`/launch?id=${encodeURIComponent(pending)}`);
      router.refresh();
    }, 5000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    let passcode: string | undefined;
    if (passcodeRequired) {
      passcode = window.prompt("Passcode to make a launch plan:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/launch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { ...v, ideaId: v.ideaId || undefined }, name, previousId: prefill?.from, passcode }),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !json.id) {
      setError(json.error ?? `Couldn't start (${res.status})`);
      return;
    }
    setElapsed(0);
    setPending(json.id);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {}
  }

  const busy = Boolean(pending);
  return (
    <form className="panel idea-form lp-form" id="form" onSubmit={submit}>
      <h2>{prefill?.from ? "Refresh this plan" : "Make a launch plan"}</h2>
      <p className="muted small">
        A marketing plan for getting this game onto Steam, built on How To Market A Game&apos;s advice (cited), the latest report and real
        comparable games. Runs on your Claude subscription and takes about 5–15 minutes, longer for day-by-day plans.
      </p>
      {prefill?.from && (
        <p className="banner small-banner">
          Prefilled from your plan. Update what changed (wishlists, demo, dates); the new plan says what&apos;s different and keeps the steps you ticked.{" "}
          <a href="/launch">Start blank instead</a>
        </p>
      )}

      <fieldset className="lp-group" disabled={busy}>
        <legend>The game</legend>
        {ideas.length > 0 && (
          <label className="field">
            <span>Start from an idea check</span>
            <select id="lp-idea" value={v.ideaId} onChange={(e) => chooseIdea(e.target.value)}>
              <option value="">None, I&apos;ll describe it</option>
              {ideas.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Plan name (optional)</span>
          <input id="lp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Haunted repair shop" />
        </label>
        <label className="field wide">
          <span>The game</span>
          <textarea
            id="lp-pitch"
            value={v.pitch}
            onChange={(e) => set("pitch", e.target.value)}
            maxLength={2000}
            rows={3}
            required
            minLength={10}
            placeholder="What it is, who it's for and what makes it different."
          />
        </label>
        <div className="fields">
          <Text id="lp-genre" label="Genre / tags" value={v.genre} onChange={(x) => set("genre", x)} placeholder="e.g. co-op horror" max={200} />
          <Text id="lp-team" label="Team" value={v.team} onChange={(x) => set("team", x)} placeholder="e.g. solo" max={100} />
          <Text id="lp-price" label="Planned price" value={v.price} onChange={(x) => set("price", x)} placeholder="e.g. $14.99" max={50} />
          <Text id="lp-release" label="Target release" value={v.release} onChange={(x) => set("release", x)} placeholder="e.g. spring 2027" max={100} />
        </div>
      </fieldset>

      <fieldset className="lp-group" disabled={busy}>
        <legend>Where it stands</legend>
        <div className="fields">
          <Select id="lp-stage" label="Build stage" value={v.stage} options={STAGES} onChange={(x) => set("stage", x)} />
          <Select id="lp-steam" label="Steam page" value={v.steamPage} options={STEAM_PAGE} onChange={(x) => set("steamPage", x)} />
          <Select id="lp-demo" label="Demo" value={v.demo} options={DEMO} onChange={(x) => set("demo", x)} />
          <Text id="lp-wl" label="Wishlists now" value={v.wishlists} onChange={(x) => set("wishlists", x.replace(/[^\d]/g, ""))} placeholder="e.g. 850" max={9} />
          <Text id="lp-followers" label="Existing audience" value={v.followers} onChange={(x) => set("followers", x)} placeholder="e.g. 300 on Discord" max={200} />
          <Text id="lp-hours" label="Marketing hours / week" value={v.hoursPerWeek} onChange={(x) => set("hoursPerWeek", x.replace(/[^\d]/g, ""))} placeholder="e.g. 6" max={2} />
          <Text id="lp-budget" label="Marketing budget" value={v.budget} onChange={(x) => set("budget", x)} placeholder="e.g. $0, or $500 for a trailer" max={100} />
        </div>
      </fieldset>

      <fieldset className="lp-group" disabled={busy}>
        <legend>How detailed</legend>
        <div className="lp-detail" role="radiogroup" aria-label="Plan detail">
          {(Object.keys(GRANULARITY) as Granularity[]).map((g) => (
            <label key={g} className={v.granularity === g ? "lp-opt on" : "lp-opt"}>
              <input type="radio" name="granularity" id={`lp-g-${g}`} checked={v.granularity === g} onChange={() => chooseDetail(g)} />
              <b>{g === "overview" ? "Big picture" : g === "weekly" ? "Week by week" : "Day by day"}</b>
              <span>{DETAIL_HINT[g]}</span>
            </label>
          ))}
        </div>
        <div className="fields lp-span">
          <label className="field">
            <span>Plan length</span>
            <select id="lp-span" value={v.spanDays} onChange={(e) => set("spanDays", Number(e.target.value))}>
              {SPANS[v.granularity].map((s) => (
                <option key={s.days} value={s.days}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Starting</span>
            <input id="lp-start" type="date" value={v.start} onChange={(e) => set("start", e.target.value)} />
          </label>
          <p className="muted small lp-ends">Runs to {endDay}.</p>
        </div>
        <div className="field">
          <span>Focus on (optional)</span>
          <div className="lp-focus">
            {(Object.keys(FOCUS) as (keyof typeof FOCUS)[]).map((f) => (
              <label key={f} className={v.focus.includes(f) ? "chip on" : "chip"}>
                <input
                  type="checkbox"
                  id={`lp-f-${f}`}
                  checked={v.focus.includes(f)}
                  onChange={(e) => set("focus", e.target.checked ? [...v.focus, f] : v.focus.filter((x) => x !== f))}
                />
                {FOCUS[f]}
              </label>
            ))}
          </div>
        </div>
        <label className="field wide">
          <span>Anything else (optional)</span>
          <textarea id="lp-notes" value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={1500} rows={2} placeholder="e.g. I can't do video; I already have a publisher contact; launch must avoid December." />
        </label>
      </fieldset>

      <div className="idea-actions">
        <button className="update-btn" type="submit" disabled={busy || Boolean(disabledReason)} title={disabledReason}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden /> Planning… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
            </>
          ) : prefill?.from ? (
            "Refresh the plan"
          ) : (
            "Make the plan"
          )}
        </button>
        {busy && <CancelRun job="plan" />}
        <p className="update-note" role="status" aria-live="polite">
          {error ?? disabledReason ?? (busy ? "You can leave this page; you'll get a notification when it's ready." : "")}
        </p>
      </div>
    </form>
  );
}

function Text({ id, label, value, onChange, placeholder, max }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; max: number }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} maxLength={max} placeholder={placeholder} />
    </label>
  );
}

function Select<T extends string>({ id, label, value, options, onChange }: { id: string; label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {(Object.keys(options) as T[]).map((k) => (
          <option key={k} value={k}>
            {options[k]}
          </option>
        ))}
      </select>
    </label>
  );
}
