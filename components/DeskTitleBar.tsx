"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { relative } from "@/lib/format";

/**
 * The desktop app's title bar (only inside the desktop app; in a browser this renders nothing). It takes
 * the colour of the page's top glow so it reads as part of the page: back/forward, the app's sections as
 * tabs, "Check for updates" (or, when GitHub has something new, a green "Update available") that opens the
 * update panel, and the min/max/close buttons. Updating always waits for a click. The desktop app
 * (desktop/) checks the moment it opens and remembers the last result, so the green button is there as
 * soon as the page is. The bar is the window's drag area (data-tauri-drag-region). The pages the desktop app
 * draws itself (desktop/src/web) get the same bar from desktop/ui/desk.js: keep the two in step.
 */

interface UpdateChange {
  hash: string;
  date: string;
  subject: string;
}
interface UpdateState {
  status: "unavailable" | "checking" | "current" | "available" | "error";
  behind: number;
  changes: UpdateChange[];
  dirty: boolean;
  needsReinstall: boolean;
  head: string;
  remote: string;
  checkedAt: string | null;
  message: string;
  /** Waiting for a research run to finish, then updating by itself. */
  queued?: boolean;
}
interface DeskApi {
  getUpdate(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  applyUpdate(opts?: { whenFree?: boolean }): Promise<{ ok: boolean; message?: string; research?: boolean; queued?: boolean }>;
  onUpdate(fn: (s: UpdateState) => void): () => void;
  onOpenUpdate(fn: () => void): () => void;
  setTheme(mode: "dark" | "light"): void;
  nav(dir: "back" | "forward"): void;
  /** "tauri": the desktop app (desktop/). */
  shell?: string;
  /** The window buttons. */
  win?(action: "minimize" | "maximize" | "close"): void;
}
declare global {
  interface Window {
    desk?: DeskApi;
  }
}

/** Fired by <CheckForUpdates> (report footer) and the bar's own button to open the panel and check now. */
const OPEN_EVENT = "desk:open-update-panel";

const TABS = [
  { href: "/", label: "Report" },
  { href: "/trends", label: "Trends" },
  { href: "/ideas", label: "Game ideas" },
  { href: "/china", label: "China" },
  { href: "/idea", label: "Check my idea" },
  { href: "/launch", label: "Launch plan" },
];

export default function DeskTitleBar() {
  const [desk, setDesk] = useState<DeskApi | null>(null);
  const [u, setU] = useState<UpdateState | null>(null);
  const [open, setOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last try found a research run in progress. */
  const [researchBusy, setResearchBusy] = useState(false);
  const pathname = usePathname();
  const panelRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 2);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const d = window.desk;
    if (!d) return;
    setDesk(d);
    d.getUpdate().then(setU);
    const offUpdate = d.onUpdate(setU);
    const offOpen = d.onOpenUpdate(() => setOpen(true));
    const onOpen = () => {
      setOpen(true);
      setU((cur) => (cur && cur.status !== "available" ? { ...cur, status: "checking", message: "" } : cur));
      d.checkUpdate().then(setU);
    };
    window.addEventListener(OPEN_EVENT, onOpen);

    // Keep Windows' caption buttons in the same theme as the page.
    const mq = matchMedia("(prefers-color-scheme: light)");
    const sendTheme = () => {
      const t = document.documentElement.dataset.theme;
      d.setTheme(t === "light" || t === "dark" ? t : mq.matches ? "light" : "dark");
    };
    sendTheme();
    mq.addEventListener("change", sendTheme);
    const mo = new MutationObserver(sendTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      offUpdate();
      offOpen();
      window.removeEventListener(OPEN_EVENT, onOpen);
      mq.removeEventListener("change", sendTheme);
      mo.disconnect();
    };
  }, []);

  // Close the panel on Escape or a click outside it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !pillRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const apply = useCallback(
    async (whenFree = false) => {
      if (!desk) return;
      setApplying(true);
      setError(null);
      const r: { ok: boolean; message?: string; research?: boolean; queued?: boolean } = await desk
        .applyUpdate({ whenFree })
        .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
      // On success the app reloads or restarts by itself; a queued update waits for the research run.
      if (r.queued) setApplying(false);
      if (!r.ok) {
        setApplying(false);
        setResearchBusy(Boolean(r.research));
        setError(r.message ?? "The update didn't finish.");
      }
    },
    [desk],
  );

  if (!desk) return null;
  const available = u?.status === "available";
  const active = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/weekly") || pathname.startsWith("/monthly") : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <header className={scrolled ? "desk-bar scrolled" : "desk-bar"} data-tauri-drag-region>
      <div className="desk-nav-arrows">
        <button type="button" onClick={() => desk.nav("back")} aria-label="Back" title="Back (Alt+Left)">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3 5 8l5 5" />
          </svg>
        </button>
        <button type="button" onClick={() => desk.nav("forward")} aria-label="Forward" title="Forward (Alt+Right)">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" />
          </svg>
        </button>
      </div>
      <nav className="desk-tabs" aria-label="App sections">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className={active(t.href) ? "on" : undefined} aria-current={active(t.href) ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="desk-right" data-tauri-drag-region>
        {available ? (
          <button ref={pillRef} type="button" className="desk-update" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2v8m-3.5-3.5L8 10l3.5-3.5M3 13h10" />
            </svg>
            {u?.queued ? "Update queued" : "Update available"}
          </button>
        ) : (
          <button
            ref={pillRef}
            type="button"
            className={u?.status === "checking" ? "desk-check checking" : "desk-check"}
            aria-expanded={open}
            aria-haspopup="dialog"
            title={u?.checkedAt ? `Last checked ${relative(u.checkedAt)}` : "Check GitHub for a newer version"}
            onClick={() => (open ? setOpen(false) : window.dispatchEvent(new Event(OPEN_EVENT)))}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
            </svg>
            <span>{u?.status === "checking" ? "Checking…" : "Check for updates"}</span>
          </button>
        )}
      </div>
      {desk.win && <WindowControls win={desk.win} />}

      {open && u && (
        <div ref={panelRef} className="desk-panel" role="dialog" aria-label="App updates">
          {available ? (
            <>
              <h2 className="desk-panel-title">Update available</h2>
              <p className="desk-panel-sub">
                {u.behind} new change{u.behind === 1 ? "" : "s"} on GitHub since your version ({u.head}).
              </p>
              <ol className="desk-changes">
                {u.changes.map((c) => (
                  <li key={c.hash}>
                    <span>{c.subject}</span>
                    <time dateTime={c.date}>{relative(c.date)}</time>
                  </li>
                ))}
                {u.behind > u.changes.length && <li className="desk-more">and {u.behind - u.changes.length} older</li>}
              </ol>
              {u.dirty && <p className="desk-note warn">Files in the app folder were edited on this PC. Commit or undo those edits before updating, so they aren&apos;t lost.</p>}
              {u.needsReinstall && !u.dirty && (
                <p className="desk-note">This update installs new components too, so it takes a few minutes. The app shows each step and opens again by itself.</p>
              )}
              {u.queued ? (
                <p className="desk-note">The update starts by itself as soon as the research run finishes, then the app restarts.</p>
              ) : (
                error && <p className="desk-note warn">{error}</p>
              )}
              <div className="desk-actions">
                {u.queued ? null : researchBusy ? (
                  <button type="button" className="desk-btn-go" onClick={() => apply(true)} disabled={applying}>
                    Update when research finishes
                  </button>
                ) : (
                  <button type="button" className="desk-btn-go" onClick={() => apply()} disabled={applying || u.dirty}>
                    {applying ? "Updating…" : "Update and restart"}
                  </button>
                )}
                <button type="button" className="desk-btn-later" onClick={() => setOpen(false)} disabled={applying}>
                  {u.queued ? "Close" : "Not now"}
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 className="desk-panel-title">{u.status === "current" ? "You're up to date" : u.status === "checking" ? "Checking for updates…" : "Updates"}</h2>
              <p className="desk-panel-sub">
                {u.message || (u.head ? `Version ${u.head}.` : "")} {u.checkedAt && u.status !== "checking" ? `Checked ${relative(u.checkedAt)}.` : ""}
              </p>
              {u.status === "error" && (
                <p className="desk-note">To install the latest version by hand, close the app and double-click &quot;Update.cmd&quot; in the app folder.</p>
              )}
              <div className="desk-actions">
                <button type="button" className="desk-btn-later" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))} disabled={u.status === "checking"}>
                  Check again
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </header>
  );
}

/** "Check for updates" for the report footer; shows only inside the desktop app. */
export function CheckForUpdates() {
  const [inDesk, setInDesk] = useState(false);
  useEffect(() => setInDesk(Boolean(window.desk)), []);
  if (!inDesk) return null;
  return (
    <>
      {" · "}
      <button type="button" className="link-btn" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
        Check for updates
      </button>
    </>
  );
}

/** Minimize / maximize / close, drawn like Windows' own caption buttons. */
function WindowControls({ win }: { win: NonNullable<DeskApi["win"]> }) {
  return (
    <div className="desk-winctl">
      <button type="button" onClick={() => win("minimize")} aria-label="Minimize" title="Minimize">
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" />
        </svg>
      </button>
      <button type="button" onClick={() => win("maximize")} aria-label="Maximize" title="Maximize">
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <rect x="0.5" y="0.5" width="9" height="9" />
        </svg>
      </button>
      <button type="button" className="close" onClick={() => win("close")} aria-label="Close" title="Close">
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0 0 10" />
        </svg>
      </button>
    </div>
  );
}
