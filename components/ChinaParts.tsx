"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import CancelRun from "@/components/CancelRun";

/** Starts the China research and refreshes the page when it's written (app/china). */
export function ChinaRunner({ running, label, passcodeRequired, disabledReason }: { running: boolean; label: string; passcodeRequired: boolean; disabledReason?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(running);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      const res = await fetch("/api/china", { cache: "no-store" }).catch(() => null);
      const json = res && res.ok ? ((await res.json()) as { busy?: boolean; research?: { state?: string; error?: string } | null }) : null;
      if (!json || json.busy || json.research?.state === "running") return;
      setPending(false);
      if (json.research?.state === "failed") setError(json.research.error ?? "The research didn't finish.");
      router.refresh();
    }, 5000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, router]);

  async function start() {
    setError(null);
    let passcode: string | undefined;
    if (passcodeRequired) {
      passcode = window.prompt("Passcode:") ?? undefined;
      if (!passcode) return;
    }
    const res = await fetch("/api/china", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode }) });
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
            <span className="spinner" aria-hidden /> Researching… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </>
        ) : (
          label
        )}
      </button>
      {pending && <CancelRun job="china" />}
      <p className="update-note" role="status" aria-live="polite">
        {error ?? disabledReason ?? (pending ? "About 10–20 minutes on your Claude subscription. You can leave this page." : "")}
      </p>
    </div>
  );
}
