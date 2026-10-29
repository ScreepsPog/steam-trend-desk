"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import CancelRun from "@/components/CancelRun";

/** Interactive pieces of the game ideas page (app/ideas): writing ideas now, and 👍/👎 with a reason. */

/** Starts today's idea or a week's ideas and refreshes when they're written. */
export function PitchRunner({ kind, week, id, running, label, note, passcodeRequired, disabledReason }: { kind: "daily" | "weekly"; week?: string; id: string; running: boolean; label: string; note: string; passcodeRequired: boolean; disabledReason?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(running);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      const res = await fetch(`/api/ideas?id=${id}`, { cache: "no-store" }).catch(() => null);
      const json = res && res.ok ? ((await res.json()) as { pitch?: { state?: string; error?: string } | null }) : null;
      const state = json?.pitch?.state;
      if (!state || state === "running") return;
      setPending(false);
      if (state === "failed") setError(json?.pitch?.error ?? "The ideas didn't finish.");
      router.refresh();
    }, 5000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, id, router]);

  async function start() {
    setError(null);
    let passcode: string | undefined;
    if (passcodeRequired) {
      passcode = window.prompt("Passcode:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/ideas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, week, passcode }) });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return setError(json.error ?? `Couldn't start (${res.status})`);
    setElapsed(0);
    setPending(true);
  }

  return (
    <div className="idea-actions">
      <button type="button" className="update-btn" onClick={start} disabled={pending || Boolean(disabledReason)} title={disabledReason}>
        {pending ? (
          <>
            <span className="spinner" aria-hidden /> Writing… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </>
        ) : (
          label
        )}
      </button>
      {pending && <CancelRun job="pitch" />}
      <p className="update-note" role="status" aria-live="polite">
        {error ?? disabledReason ?? (pending ? note : "")}
      </p>
    </div>
  );
}

const Thumb = ({ down }: { down?: boolean }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden style={down ? { transform: "rotate(180deg)" } : undefined}>
    <path d="M2 7h2.5v7H2zM6 14V7l3-5c1 0 1.8.8 1.6 1.8L10 6.5h3.4c.9 0 1.5.8 1.3 1.7l-1.1 4.7c-.2.7-.8 1.1-1.5 1.1z" fill="currentColor" />
  </svg>
);

/** 👍/👎 for one idea, with an optional reason. Both steer the next ideas. */
export function IdeaReact({ id, index, initial }: { id: string; index: number; initial?: { reaction: "up" | "down"; why?: string } }) {
  const [reaction, setReaction] = useState(initial?.reaction ?? null);
  const [why, setWhy] = useState(initial?.why ?? "");
  const [saved, setSaved] = useState(initial?.why ?? "");
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");

  async function send(next: "up" | "down" | null, reason: string) {
    setState("saving");
    const res = await fetch("/api/ideas", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, index, reaction: next, why: reason }) }).catch(() => null);
    if (!res?.ok) return setState("error");
    setState("idle");
    setSaved(reason);
  }
  const pick = (r: "up" | "down") => {
    const next = reaction === r ? null : r;
    setReaction(next);
    if (!next) setWhy("");
    void send(next, next ? why : "");
  };

  return (
    <div className={`gi-react${reaction ? ` on-${reaction}` : ""}`}>
      <span className="gi-react-q">Worth making?</span>
      <button type="button" className={`chip gi-up${reaction === "up" ? " picked" : ""}`} aria-pressed={reaction === "up"} onClick={() => pick("up")}>
        <Thumb /> I like it
      </button>
      <button type="button" className={`chip gi-down${reaction === "down" ? " picked" : ""}`} aria-pressed={reaction === "down"} onClick={() => pick("down")}>
        <Thumb down /> Not for me
      </button>
      {reaction && (
        <form
          className="gi-why"
          onSubmit={(e) => {
            e.preventDefault();
            void send(reaction, why);
          }}
        >
          <label className="sr-only" htmlFor={`why-${id}-${index}`}>
            Why
          </label>
          <input
            id={`why-${id}-${index}`}
            value={why}
            maxLength={300}
            onChange={(e) => setWhy(e.target.value)}
            placeholder={reaction === "up" ? "What do you like about it? (optional, steers the next ideas)" : "What puts you off? (optional, steers the next ideas)"}
          />
          <button type="submit" className="chip" disabled={state === "saving" || why.trim() === saved.trim()}>
            {why.trim() && why.trim() === saved.trim() ? "Saved" : "Save"}
          </button>
        </form>
      )}
      {state === "error" && <span className="lp-save-err">Couldn&apos;t save. Try again.</span>}
    </div>
  );
}
