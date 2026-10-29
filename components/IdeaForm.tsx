"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import CancelRun from "@/components/CancelRun";

/** The "Check my idea" form. Starts a check, then polls until it finishes and shows the result. */

const FIELDS = [
  { key: "genre", label: "Genre / tags", placeholder: "e.g. co-op horror, roguelite", max: 200 },
  { key: "engine", label: "Engine", placeholder: "Unreal Engine 5", max: 100 },
  { key: "team", label: "Team", placeholder: "e.g. solo, 2 people", max: 100 },
  { key: "timeline", label: "Build time", placeholder: "e.g. 9 months", max: 100 },
  { key: "price", label: "Planned price", placeholder: "e.g. $9.99", max: 50 },
] as const;

type Input = Record<"name" | "pitch" | (typeof FIELDS)[number]["key"], string>;
const EMPTY: Input = { name: "", pitch: "", genre: "", engine: "", team: "", timeline: "", price: "" };

/** A past check's fields, to edit and check again. */
export type IdeaPrefill = Partial<Input> & { from: string };
const DRAFT_KEY = "std:idea-draft";

export default function IdeaForm({
  runningId,
  passcodeRequired,
  disabledReason,
  prefill,
}: {
  runningId?: string;
  passcodeRequired: boolean;
  disabledReason?: string;
  prefill?: IdeaPrefill;
}) {
  const router = useRouter();
  const [input, setInput] = useState<Input>(() => (prefill ? { ...EMPTY, ...withoutFrom(prefill) } : EMPTY));
  const [pending, setPending] = useState<string | undefined>(runningId);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  // Keep an unsent draft across reloads (an "edit and check again" link wins over the draft).
  useEffect(() => {
    if (prefill) return;
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) setInput({ ...EMPTY, ...JSON.parse(saved) });
    } catch {}
  }, [prefill]);
  const update = (k: keyof Input, v: string) => {
    const next = { ...input, [k]: v };
    setInput(next);
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    } catch {}
  };

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      const res = await fetch(`/api/idea?id=${encodeURIComponent(pending)}`, { cache: "no-store" });
      const check = (await res.json().catch(() => null)) as { state?: string; error?: string } | null;
      if (!check || check.state === "running") return;
      setPending(undefined);
      if (check.state === "failed") setError(check.error ?? "The check failed.");
      router.push(`/idea?id=${encodeURIComponent(pending)}`);
      router.refresh();
    }, 4000);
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
      passcode = window.prompt("Passcode to run an idea check:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/idea", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { ...input, name: undefined }, name: input.name, passcode }),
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
    <form className="panel idea-form" id="form" onSubmit={submit}>
      <h2>{prefill ? "Edit and check again" : "Check my idea"}</h2>
      <p className="muted small">
        Describe a game you&apos;re considering. It&apos;s scored against the latest report&apos;s category board and Steam data, with
        comparable games, a realistic price and the main risks. Runs on your Claude subscription and takes about 2–5 minutes.
      </p>
      {prefill && (
        <p className="banner small-banner">
          Prefilled from an earlier check. Change anything you like; the new check is saved separately, so you can compare the two.{" "}
          <a href="/idea">Start blank instead</a>
        </p>
      )}
      <label className="field">
        <span>Name (optional)</span>
        <input
          value={input.name}
          onChange={(e) => update("name", e.target.value)}
          maxLength={80}
          placeholder="e.g. Haunted repair shop"
          disabled={busy}
        />
      </label>
      <label className="field wide">
        <span>The idea</span>
        <textarea
          value={input.pitch}
          onChange={(e) => update("pitch", e.target.value)}
          maxLength={2000}
          rows={4}
          required
          minLength={10}
          placeholder="e.g. A 1–4 player co-op game where you run a haunted repair shop at night: fix cursed electronics before the ghosts break out. Physics-heavy, short sessions."
          disabled={busy}
        />
      </label>
      <div className="fields">
        {FIELDS.map((f) => (
          <label key={f.key} className="field">
            <span>{f.label}</span>
            <input value={input[f.key]} onChange={(e) => update(f.key, e.target.value)} maxLength={f.max} placeholder={f.placeholder} disabled={busy} />
          </label>
        ))}
      </div>
      <div className="idea-actions">
        <button className="update-btn" type="submit" disabled={busy || Boolean(disabledReason)} title={disabledReason}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden /> Checking… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
            </>
          ) : (
            "Check this idea"
          )}
        </button>
        {busy && <CancelRun job="idea" />}
        <p className="update-note" role="status" aria-live="polite">
          {error ?? disabledReason ?? (busy ? "You can leave this page; you'll get a notification when it's ready." : "")}
        </p>
      </div>
    </form>
  );
}

function withoutFrom(p: IdeaPrefill): Partial<Input> {
  const { from: _from, ...rest } = p;
  return rest;
}
