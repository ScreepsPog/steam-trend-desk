"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import CancelRun from "@/components/CancelRun";
import type { RunStatus } from "@/lib/types";

type Status = RunStatus & { passcodeRequired?: boolean; claude?: { ok: boolean; message?: string } };

const STEPS = [
  "Reading Steam's live charts",
  "Checking SteamDB charts, top sellers and wishlists",
  "Searching market trackers for new data",
  "Comparing against the last report",
  "Writing up today's findings",
];

export default function UpdateButton({ initial, currentReportId }: { initial: Status; currentReportId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const running = status.state === "running";

  const poll = useCallback(async () => {
    const res = await fetch("/api/research/status", { cache: "no-store" });
    const next = (await res.json()) as Status;
    setStatus(next);
    if (next.state !== "running") {
      if (next.state === "failed") setMessage(`Research failed: ${next.error ?? "unknown error"}`);
      else if (next.cancelled) setMessage("Research cancelled. The report wasn't changed.");
      else if (next.lastReportId && next.lastReportId !== currentReportId) {
        setMessage("New report ready.");
        router.push("/");
        router.refresh();
      }
    }
  }, [currentReportId, router]);

  useEffect(() => {
    if (!running) return;
    const started = status.startedAt ? new Date(status.startedAt).getTime() : Date.now();
    setElapsed(Math.floor((Date.now() - started) / 1000));
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    timer.current = setInterval(poll, 5000);
    return () => {
      clearInterval(tick);
      if (timer.current) clearInterval(timer.current);
    };
  }, [running, status.startedAt, poll]);

  // Notice a run that started without this button: the 6 AM task, or the catch-up when the app opens.
  useEffect(() => {
    if (running) return;
    const id = setInterval(async () => {
      const res = await fetch("/api/research/status?light=1", { cache: "no-store" }).catch(() => null);
      const next = res && res.ok ? ((await res.json()) as RunStatus) : null;
      if (next?.state === "running") setStatus((s) => ({ ...s, ...next }));
    }, 15000);
    return () => clearInterval(id);
  }, [running]);

  async function start() {
    setMessage(null);
    let passcode: string | undefined;
    if (status.passcodeRequired) {
      passcode = window.prompt("Passcode to start a new report:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/research", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(json.error ?? `Couldn't start (${res.status})`);
      return;
    }
    setStatus(json.status ?? { state: "running", startedAt: new Date().toISOString() });
  }

  const step = STEPS[Math.min(STEPS.length - 1, Math.floor(elapsed / 60))];
  const mm = String(Math.floor(elapsed / 60)).padStart(1, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    <div className="update">
      <div className="update-row">
      <button
        className="update-btn"
        onClick={start}
        disabled={running || status.claude?.ok === false}
        aria-busy={running}
        title={status.claude?.ok === false ? status.claude.message : undefined}
      >
        {running ? (
          <>
            <span className="spinner" aria-hidden /> Researching… {mm}:{ss}
          </>
        ) : (
          <>
            <span aria-hidden>+</span> New report
          </>
        )}
      </button>
      {running && <CancelRun job="report" onCancelled={poll} />}
      </div>
      <p className="update-note" role="status" aria-live="polite">
        {running
          ? `${status.origin === "scheduled" ? "Daily research started automatically. " : ""}${step}. Runs take about 3–8 minutes; you can close this window.`
          : message ??
            (status.claude?.ok === false
              ? "Claude Code needs to be signed in first (see the note below)."
              : "Researches a fresh report with Claude Code on your Claude subscription (3–8 minutes).")}
      </p>
    </div>
  );
}
