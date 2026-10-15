"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Verdict } from "@/lib/types";

/** Past idea checks: open one, or tick up to four finished ones and compare them side by side. */

export interface HistoryItem {
  id: string;
  title: string;
  named: boolean;
  verdict?: Verdict;
  state: "running" | "done" | "failed";
  when: string;
}

const LABEL: Record<Verdict, string> = { build: "Build", consider: "Consider", careful: "Careful", avoid: "Avoid" };
const MAX = 4;
type Filter = Verdict | "all";

export default function IdeaHistory({ items, selectedId }: { items: HistoryItem[]; selectedId?: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const i of items) if (i.verdict) c[i.verdict] = (c[i.verdict] ?? 0) + 1;
    return c;
  }, [items]);

  const q = query.trim().toLowerCase();
  const shown = items.filter((i) => (filter === "all" || i.verdict === filter) && (!q || i.title.toLowerCase().includes(q)));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX ? p : [...p, id]));
  const full = picked.length >= MAX;

  return (
    <section className="panel">
      <div className="ih-head">
        <h2>Past checks</h2>
        <div className="ih-compare" aria-live="polite">
          {picked.length > 0 && (
            <button type="button" className="link-btn" onClick={() => setPicked([])}>
              Clear
            </button>
          )}
          {picked.length >= 2 ? (
            <Link className="update-btn" href={`/idea/compare?ids=${picked.map(encodeURIComponent).join(",")}`}>
              Compare {picked.length} ideas →
            </Link>
          ) : (
            <span className="muted small-note">
              {picked.length === 1 ? "Tick one more to compare" : `Tick 2–${MAX} finished checks to compare them`}
            </span>
          )}
        </div>
      </div>

      {items.length > 5 && (
        <div className="ih-tools">
          <div className="chips" role="group" aria-label="Filter by verdict">
            <button type="button" className={filter === "all" ? "chip on" : "chip"} onClick={() => setFilter("all")}>
              All <span>{items.length}</span>
            </button>
            {(Object.keys(LABEL) as Verdict[]).map((v) => (
              <button
                key={v}
                type="button"
                className={`chip v-${v}${filter === v ? " on" : ""}`}
                onClick={() => setFilter(v)}
                disabled={!counts[v]}
              >
                {LABEL[v]} <span>{counts[v] ?? 0}</span>
              </button>
            ))}
          </div>
          <input className="ih-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search names and pitches" aria-label="Search past checks" />
        </div>
      )}

      <ul className="idea-history">
        {shown.map((c) => {
          const can = c.state === "done";
          const on = picked.includes(c.id);
          return (
            <li key={c.id} className={[c.id === selectedId ? "on" : "", on ? "picked" : ""].join(" ").trim() || undefined}>
              <input
                type="checkbox"
                className="ih-check"
                checked={on}
                disabled={!can || (full && !on)}
                onChange={() => toggle(c.id)}
                aria-label={`Compare ${c.title}`}
                title={!can ? "Only finished checks can be compared" : full && !on ? `Up to ${MAX} at a time` : "Add to comparison"}
              />
              {c.verdict ? <span className={`vpill v-${c.verdict}`}>{LABEL[c.verdict]}</span> : <span className="vpill">{c.state === "running" ? "Running" : "Failed"}</span>}
              <Link href={`/idea?id=${c.id}`} className={c.named ? "ih-named" : undefined}>
                {c.title}
              </Link>
              <span className="muted ih-when">{c.when}</span>
            </li>
          );
        })}
        {shown.length === 0 && <li className="muted">No checks match.</li>}
      </ul>
    </section>
  );
}
