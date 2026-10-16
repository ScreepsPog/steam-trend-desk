"use client";

import { useEffect, useState } from "react";

/**
 * System / Light / Dark switch. The choice is kept in this browser (localStorage) and applied as
 * data-theme on <html>; "System" removes it so the OS setting decides. The inline script in
 * app/layout.tsx applies a saved choice before first paint, so there is no flash.
 */

type Theme = "system" | "light" | "dark";
export const THEME_KEY = "std:theme";
const OPTIONS: { id: Theme; label: string; icon: string }[] = [
  { id: "system", label: "Auto", icon: "◐" },
  { id: "light", label: "Light", icon: "☀" },
  { id: "dark", label: "Dark", icon: "☾" },
];

export default function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") setTheme(saved);
    } catch {}
  }, []);

  const choose = (t: Theme) => {
    setTheme(t);
    const root = document.documentElement;
    if (t === "system") delete root.dataset.theme;
    else root.dataset.theme = t;
    try {
      if (t === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, t);
    } catch {}
  };

  return (
    <div className="theme-switch" role="group" aria-label="Color theme">
      {OPTIONS.map((o) => (
        <button key={o.id} type="button" aria-pressed={theme === o.id} onClick={() => choose(o.id)} title={o.id === "system" ? "Follow Windows' light/dark setting" : `${o.label} theme`}>
          <span aria-hidden>{o.icon}</span> {o.label}
        </button>
      ))}
    </div>
  );
}
