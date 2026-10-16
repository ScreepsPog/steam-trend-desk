"use client";

import { useEffect, useRef, useState } from "react";

/** Copies a prebuilt plain-text report summary to the clipboard. */
export default function CopySummary({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Clipboard API can be unavailable (e.g. plain http on another device); fall back to a hidden textarea.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
    }
    setState(ok ? "done" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2500);
  }

  return (
    <button type="button" className="copy-btn" onClick={copy} title="Headline, top 3 bets and what changed, as plain text">
      <span aria-live="polite">{state === "done" ? "✓ Copied" : state === "failed" ? "Couldn't copy" : "Copy summary"}</span>
    </button>
  );
}
