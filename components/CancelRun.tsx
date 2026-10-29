"use client";

import { useState } from "react";

/** "Cancel" beside a running research spinner. Stops the run now (lib/cancel.ts); the page's own polling then shows the result. */
export default function CancelRun({ job, onCancelled }: { job: "report" | "idea" | "plan" | "review" | "pitch" | "china"; onCancelled?: () => void }) {
  const [state, setState] = useState<"idle" | "cancelling" | "error">("idle");
  async function cancel() {
    setState("cancelling");
    const res = await fetch("/api/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ job }) }).catch(() => null);
    if (!res?.ok) return setState("error");
    onCancelled?.();
  }
  return (
    <button type="button" className="cancel-btn" onClick={cancel} disabled={state === "cancelling"} title="Stop this research now. Usage already spent isn't refunded.">
      {state === "cancelling" ? "Stopping…" : state === "error" ? "Couldn't cancel, try again" : "Cancel"}
    </button>
  );
}
