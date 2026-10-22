"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Follow or unfollow a category, tag or game for the weekly review. Saved at once; no Claude call. */
export default function WatchStar({ type, label, appid, watched }: { type: "category" | "tag" | "game"; label: string; appid?: number; watched: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(watched);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    const next = !on;
    setOn(next);
    const res = await fetch("/api/watchlist", { method: next ? "POST" : "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, label, appid }) }).catch(() => null);
    if (!res || !res.ok) setOn(!next);
    setBusy(false);
    router.refresh();
  }
  const what = type === "game" ? label : `${label} (${type})`;
  return (
    <button type="button" className={on ? "watch-star on" : "watch-star"} onClick={toggle} disabled={busy} aria-pressed={on} title={on ? `Stop following ${what}` : `Follow ${what} in the weekly review`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
      </svg>
      <span className="sr-only">{on ? "Following" : "Follow"}</span>
    </button>
  );
}
