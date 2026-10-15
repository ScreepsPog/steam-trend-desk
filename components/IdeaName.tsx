"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** The name of a saved idea check, renamable in place. Saving costs nothing (no Claude call). */
export default function IdeaName({ id, name, fallback }: { id: string; name?: string; fallback: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/idea", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, name: value }),
    }).catch(() => null);
    setSaving(false);
    if (!res || !res.ok) {
      setError("Couldn't save the name.");
      return;
    }
    setEditing(false);
    router.refresh();
  }

  if (!editing) {
    return (
      <div className="idea-name">
        <h2 className={name ? undefined : "idea-name-none"}>{name || fallback}</h2>
        <button type="button" className="link-btn" onClick={() => setEditing(true)}>
          {name ? "Rename" : "Name it"}
        </button>
      </div>
    );
  }
  return (
    <form className="idea-name editing" onSubmit={save}>
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={80}
        placeholder="e.g. Haunted repair shop"
        aria-label="Name for this idea"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setValue(name ?? "");
            setEditing(false);
          }
        }}
      />
      <button type="submit" className="chip" disabled={saving}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          setValue(name ?? "");
          setEditing(false);
        }}
      >
        Cancel
      </button>
      {error && <span className="idea-name-err">{error}</span>}
    </form>
  );
}
