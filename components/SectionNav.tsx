"use client";

import { useEffect, useState } from "react";

/** Sticky jump bar for the report page; highlights the section currently in view. */
export default function SectionNav({ items }: { items: { id: string; label: string }[] }) {
  const [active, setActive] = useState(items[0]?.id);

  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => Boolean(e));
    if (!els.length) return;
    const onScroll = () => {
      // The active section is the last one whose top has passed the bar.
      const line = 120;
      let current = els[0].id;
      for (const el of els) if (el.getBoundingClientRect().top - line <= 0) current = el.id;
      // At the very bottom the last section can't reach the bar, so mark it once the page ends.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = els[els.length - 1].id;
      setActive(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [items]);

  return (
    <nav className="secnav" aria-label="Report sections">
      {items.map((i) => (
        <a key={i.id} href={`#${i.id}`} className={i.id === active ? "on" : undefined} aria-current={i.id === active ? "location" : undefined}>
          {i.label}
        </a>
      ))}
    </nav>
  );
}
