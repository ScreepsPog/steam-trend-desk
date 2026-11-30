//! Steam Trend Desk as a native desktop app (Tauri: Rust plus Windows' own WebView2, instead of Electron's
//! bundled Chromium). The window is the app's own, borderless, with the Steam-style title bar and its
//! min/max/close buttons drawn by the page (components/DeskTitleBar.tsx). The Next.js site still runs as a
//! local server on port 3777, started here with the system Node.js, so research keeps running through
//! Claude Code on the owner's subscription. Updates come from the GitHub repo, only when the owner clicks
//! "Update and restart" (updater.rs). The page talks to this app only through `window.desk`, a small fixed
//! API defined by BRIDGE below and allowed by capabilities/remote.json.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;
mod updater;
mod util;

use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use server::BASE;
use updater::UpdateState;

const CHECK_EVERY: Duration = Duration::from_secs(3 * 3600);
/// After the app opens, automatic research waits this long, so an update can be installed first.
const REPORT_GRACE: Duration = Duration::from_secs(10 * 60);
const PAGE_BG: [(u8, u8, u8); 2] = [(0x1b, 0x28, 0x38), (0xe9, 0xee, 0xf3)];

/// Defines window.desk on every page (the loading page and the app's own pages). Rust calls back into it
/// with window.__deskEmit(event, payload). Links to other sites open in the default browser.
const BRIDGE: &str = r#"(() => {
  if (window.desk) return;
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args || {});
  const subs = { update: new Set(), "open-update": new Set() };
  window.__deskEmit = (ev, payload) => (subs[ev] || []).forEach((f) => { try { f(payload); } catch (e) {} });
  const mark = () => { const h = document.documentElement; if (h) { h.dataset.desk = "1"; h.dataset.shell = "tauri"; } };
  mark();
  document.addEventListener("readystatechange", mark);
  window.desk = {
    shell: "tauri",
    info: () => invoke("desk_info"),
    getUpdate: () => invoke("desk_get_update"),
    checkUpdate: () => invoke("desk_check_update"),
    applyUpdate: (opts) => invoke("desk_apply_update", { whenFree: !!(opts && opts.whenFree) }),
    onUpdate(fn) { subs.update.add(fn); return () => subs.update.delete(fn); },
    onOpenUpdate(fn) { subs["open-update"].add(fn); return () => subs["open-update"].delete(fn); },
    setTheme: (mode) => invoke("desk_theme", { mode }),
    nav: (dir) => (dir === "back" ? history.back() : history.forward()),
    win: (action) => invoke("desk_window", { action }),
  };
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    let u;
    try { u = new URL(a.href, location.href); } catch (err) { return; }
    if ((u.protocol === "http:" || u.protocol === "https:") && u.origin !== "http://localhost:3777") {
      e.preventDefault();
      invoke("desk_open_external", { url: u.href });
    }
  }, true);
})();"#;

/// Test mode (STD_SELFTEST=1, used in development): once an app page has loaded, check the bridge from it
/// and report back, then the app quits. Never part of a normal run.
const SELFTEST: &str = r#"(() => {
  if (location.origin !== "http://localhost:3777") return;
  window.addEventListener("load", () => setTimeout(async () => {
    const r = { url: location.pathname, desk: document.documentElement.dataset.desk, shell: document.documentElement.dataset.shell };
    try { r.info = await window.desk.info(); } catch (e) { r.infoError = String(e); }
    try { r.update = (await window.desk.getUpdate()).status; } catch (e) { r.updateError = String(e); }
    try { await window.desk.setTheme("dark"); r.theme = "ok"; } catch (e) { r.themeError = String(e); }
    r.bar = !!document.querySelector(".desk-bar");
    r.controls = document.querySelectorAll(".desk-winctl button").length;
    r.dragRegion = !!document.querySelector(".desk-bar[data-tauri-drag-region]");
    r.updateButton = document.querySelector(".desk-update") ? "available" : document.querySelector(".desk-check") ? "check" : "none";
    r.title = document.title;
    // Window buttons, and a link to another site must not replace the app page.
    try { await window.desk.win("maximize"); r.maximize = "ok"; } catch (e) { r.maximizeError = String(e); }
    location.href = "https://example.com/";
    await new Promise((res) => setTimeout(res, 1500));
    r.stayedOnApp = location.origin === "http://localhost:3777";
    window.__TAURI_INTERNALS__.invoke("desk_selftest", { report: r });
  }, 1500));
})();"#;

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Loading {
    message: String,
    error: Option<String>,
    logs: String,
    /// Where the loading page should go next (taken once).
    go: Option<String>,
}

struct Shell {
    root: PathBuf,
    server: Mutex<Option<Child>>,
    server_ready: AtomicBool,
    quitting: AtomicBool,
    busy: AtomicBool,
    update: Mutex<UpdateState>,
    last_check: Mutex<Instant>,
    loading: Mutex<Loading>,
}

type S = Arc<Shell>;

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// The bundled loading page's address (Tauri serves it from its own origin).
fn loading_url() -> tauri::Url {
    let u = if cfg!(windows) { "http://tauri.localhost/loading.html" } else { "tauri://localhost/loading.html" };
    tauri::Url::parse(u).expect("loading url")
}

fn on_loading_page(win: &WebviewWindow) -> bool {
    win.url().map(|u| u.path().ends_with("/loading.html")).unwrap_or(true)
}

fn show_loading(app: &AppHandle, shell: &S, message: &str) {
    *shell.loading.lock().unwrap() = Loading { message: message.into(), ..Default::default() };
    if let Some(w) = main_window(app) {
        if !on_loading_page(&w) {
            let _ = w.navigate(loading_url());
        }
    }
}

fn show_error(app: &AppHandle, shell: &S, error: &str) {
    util::log(&shell.root, &format!("Start failed: {}", error));
    *shell.loading.lock().unwrap() = Loading { error: Some(error.into()), logs: util::logs_dir(&shell.root).to_string_lossy().into(), ..Default::default() };
    if let Some(w) = main_window(app) {
        if !on_loading_page(&w) {
            let _ = w.navigate(loading_url());
        }
    }
}

/// Opens an app page: through the loading page, which replaces itself with it (so Back can't return there).
fn open_app(app: &AppHandle, shell: &S, path: &str) {
    let url = format!("{}{}", BASE, path);
    match main_window(app) {
        Some(w) if !on_loading_page(&w) => {
            let _ = w.eval(&format!("location.href = {}", json!(url)));
        }
        Some(w) => {
            shell.loading.lock().unwrap().go = Some(url);
            let _ = w.show();
        }
        None => {}
    }
}

fn emit(app: &AppHandle, event: &str, payload: Value) {
    if let Some(w) = main_window(app) {
        let _ = w.eval(&format!("window.__deskEmit && window.__deskEmit({}, {})", json!(event), payload));
    }
}

/// A plain in-app path from a steamtrenddesk: link (same rule as the old launcher), or None.
fn link_path(args: &[String]) -> Option<String> {
    for a in args {
        let Some(rest) = a.strip_prefix("steamtrenddesk:") else { continue };
        let p = rest.strip_prefix("//open").unwrap_or(rest);
        let p = p.trim_end_matches('/');
        if p.is_empty() {
            return Some("/".into());
        }
        if p.starts_with('/') && p.chars().all(|c| c.is_ascii_alphanumeric() || "/_?=&.%-".contains(c)) {
            return Some(p.into());
        }
        return Some("/".into());
    }
    None
}

/// A Windows notification through launcher/toast.ps1 (shared with the server's lib/notify.ts).
fn toast(root: &Path, title: &str, body: &str, path: &str) {
    if !cfg!(windows) {
        return;
    }
    let mut c = util::hidden("powershell.exe");
    c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(root.join("launcher").join("toast.ps1"))
        .env("STD_TITLE", title)
        .env("STD_BODY", body)
        .env("STD_PATH", path)
        .env("STD_ROOT", root);
    let _ = c.spawn();
}

/// steamtrenddesk: links (from the app's notifications) open this app.
#[cfg(windows)]
fn register_protocol(root: &Path) {
    let Ok(exe) = std::env::current_exe() else { return };
    let key = r"HKCU\Software\Classes\steamtrenddesk";
    let cmd = format!("\"{}\" \"%1\"", exe.to_string_lossy());
    for args in [
        vec!["add", key, "/ve", "/d", "URL:Steam Trend Desk", "/f"],
        vec!["add", key, "/v", "URL Protocol", "/d", "", "/f"],
        vec!["add", r"HKCU\Software\Classes\steamtrenddesk\shell\open\command", "/ve", "/d", &cmd, "/f"],
    ] {
        let mut c = util::hidden("reg.exe");
        c.args(&args);
        let _ = util::run(c, Duration::from_secs(10));
    }
    util::log(root, "Registered steamtrenddesk: links");
}

// ---- Window size and position (.data/window.json, logical pixels) ----
fn saved_bounds(root: &Path) -> (f64, f64, Option<(f64, f64)>, bool) {
    let v: Value = std::fs::read_to_string(root.join(".data").join("window.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let (w, h) = (v["width"].as_f64().unwrap_or(0.0), v["height"].as_f64().unwrap_or(0.0));
    let pos = match (v["x"].as_f64(), v["y"].as_f64()) {
        (Some(x), Some(y)) if x > -10_000.0 && y > -10_000.0 => Some((x, y)),
        _ => None,
    };
    if w >= 900.0 && h >= 600.0 {
        (w, h, pos, v["maximized"].as_bool().unwrap_or(false))
    } else {
        (1400.0, 950.0, None, false)
    }
}

fn remember_bounds(root: &Path, w: &WebviewWindow) {
    let maximized = w.is_maximized().unwrap_or(false);
    let path = root.join(".data").join("window.json");
    if maximized {
        // Keep the normal size for when it's restored; just note the maximized state.
        let mut v: Value = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
        v["maximized"] = json!(true);
        let _ = std::fs::write(&path, v.to_string());
        return;
    }
    let scale = w.scale_factor().unwrap_or(1.0);
    if let (Ok(size), Ok(pos)) = (w.inner_size(), w.outer_position()) {
        let (lw, lh) = (size.width as f64 / scale, size.height as f64 / scale);
        let (lx, ly) = (pos.x as f64 / scale, pos.y as f64 / scale);
        let _ = std::fs::write(&path, json!({ "width": lw, "height": lh, "x": lx, "y": ly, "maximized": false }).to_string());
    }
}

// ---- Server, closing ----
fn prepare_and_open(app: &AppHandle, shell: &S, path: &str) -> Result<(), String> {
    let root = &shell.root;
    if !server::next_bin(root).exists() {
        return Err("The app's packages aren't installed. Run Setup.cmd.".into());
    }
    if !server::port_open() && server::build_stale(root) {
        show_loading(app, shell, "Updating the app after recent changes. This takes a minute…");
        server::build(root)?;
    }
    if !shell.server_ready.load(Ordering::SeqCst) {
        let child = server::start(root)?;
        *shell.server.lock().unwrap() = child;
        shell.server_ready.store(true, Ordering::SeqCst);
    }
    open_app(app, shell, path);
    Ok(())
}

fn stop_server(shell: &S) {
    if shell.server_ready.swap(false, Ordering::SeqCst) || shell.server.lock().unwrap().is_some() {
        let child = shell.server.lock().unwrap().take();
        server::stop(child);
    }
}

fn research_running(shell: &S) -> bool {
    shell.server_ready.load(Ordering::SeqCst) && server::research_running()
}

fn quit(app: &AppHandle, shell: &S) {
    shell.quitting.store(true, Ordering::SeqCst);
    stop_server(shell);
    app.exit(0);
}

/// Closing quits, but a running research pass is allowed to finish first (hidden).
fn close_flow(app: AppHandle, shell: S) {
    std::thread::spawn(move || {
        if research_running(&shell) {
            util::log(&shell.root, "Window closed during a research run; finishing it in the background");
            if let Some(w) = main_window(&app) {
                let _ = w.hide();
            }
            while research_running(&shell) {
                std::thread::sleep(Duration::from_secs(10));
            }
        }
        quit(&app, &shell);
    });
}

// ---- Updates ----
/// Records a check's result (keeping the window's own "queued" flag) and saves it for the next start.
fn store_update(shell: &S, s: UpdateState) -> UpdateState {
    let mut cur = shell.update.lock().unwrap();
    let queued = cur.queued;
    *cur = UpdateState { queued, ..s };
    if cur.status != "error" {
        updater::save_state(&shell.root, &cur);
    }
    cur.clone()
}

fn check_soon(app: AppHandle, shell: S) {
    *shell.last_check.lock().unwrap() = Instant::now();
    std::thread::spawn(move || {
        let prev = shell.update.lock().unwrap().clone();
        let s = updater::check(&shell.root, &prev);
        util::log(&shell.root, &format!("Update check: {}{}{}", s.status, if s.behind > 0 { format!(" ({} behind)", s.behind) } else { String::new() }, if s.message.is_empty() { String::new() } else { format!(" {}", s.message) }));
        let s = store_update(&shell, s);
        emit(&app, "update", serde_json::to_value(&s).unwrap_or(Value::Null));
        // One Windows notification per new version on GitHub, not one per check.
        if s.status == "available" && !s.remote.is_empty() {
            let state_file = shell.root.join(".data").join("desk-state.json");
            let notified = std::fs::read_to_string(&state_file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["notified"].as_str().map(String::from)).unwrap_or_default();
            if notified != s.remote {
                let _ = std::fs::write(&state_file, json!({ "notified": s.remote }).to_string());
                let first = s.changes.first().map(|c| c.subject.clone()).unwrap_or_default();
                let body: String = format!("{} change{} ready for Steam Trend Desk: {}", s.behind, if s.behind == 1 { "" } else { "s" }, first).chars().take(200).collect();
                toast(&shell.root, "Update available", &body, "/?desk=update");
            }
        }
    });
}

/// Opens launcher/apply-update.ps1 in its own console window (for package or app-exe changes, which need
/// this app closed), leaving .data/update-handoff.json for the next start to check.
fn open_update_window(shell: &S, s: &UpdateState) -> Result<(), String> {
    let failed = "Couldn't open the update window. Close the app and double-click \"Update.cmd\" in the app folder instead.";
    let marker = shell.root.join(".data").join("update-handoff.json");
    let _ = std::fs::write(&marker, json!({ "at": util::now_iso(), "from": s.head, "to": s.remote }).to_string());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = shell.root.join("launcher").join("apply-update.ps1");
        let r = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script)
            .args(["-WaitPid", &std::process::id().to_string()])
            .current_dir(&shell.root)
            .creation_flags(util::CREATE_NEW_CONSOLE)
            .spawn();
        match r {
            Ok(_) => {
                util::log(&shell.root, "Update window opened");
                Ok(())
            }
            Err(e) => {
                let _ = std::fs::remove_file(&marker);
                Err(format!("{} ({})", failed, e))
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = std::fs::remove_file(&marker);
        Err(failed.into())
    }
}

/// At launch: an update handed to the console window that never finished gets a failure banner instead of
/// nothing. Returns true while that window is still at work.
fn check_handoff(root: &Path) -> bool {
    let marker = root.join(".data").join("update-handoff.json");
    let Some(h) = std::fs::read_to_string(&marker).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return false };
    let age = h["at"].as_str().and_then(util::age_ms).unwrap_or(i64::MAX);
    let pid = h["pid"].as_u64().map(|p| p as u32);
    // Windows reuses pids, so a live pid only counts within the time an update can take.
    if (pid.map(util::pid_alive).unwrap_or(false) && age < 30 * 60_000) || (pid.is_none() && age < 90_000) {
        return true;
    }
    let _ = std::fs::remove_file(&marker);
    util::log(root, &format!("Update to {} didn't finish", h["to"].as_str().unwrap_or("?")));
    updater::save_record(
        root,
        json!({
            "checkedAt": util::now_iso(),
            "status": "failed",
            "message": "To finish it, close the app and double-click \"Update.cmd\" in the app folder: it installs the update in a window that shows each step (log: .data\\logs\\update.log).",
            "head": h["from"].as_str().unwrap_or(""),
            "changes": [],
        }),
    );
    false
}

fn apply_update(app: &AppHandle, shell: &S, when_free: bool) -> Value {
    let s = shell.update.lock().unwrap().clone();
    if s.status != "available" {
        return json!({ "ok": false, "message": "There's no update to apply." });
    }
    if s.dirty {
        return json!({ "ok": false, "message": "Files in the app folder were edited on this PC. Commit or undo those edits, then update." });
    }
    if research_running(shell) {
        if !when_free {
            return json!({ "ok": false, "research": true, "message": "Research is running right now. It takes about 3–8 minutes." });
        }
        if !s.queued {
            shell.update.lock().unwrap().queued = true;
            emit(app, "update", serde_json::to_value(&*shell.update.lock().unwrap()).unwrap_or(Value::Null));
            util::log(&shell.root, "Update queued until the research run finishes");
            let (app2, shell2) = (app.clone(), shell.clone());
            std::thread::spawn(move || {
                while research_running(&shell2) {
                    std::thread::sleep(Duration::from_secs(15));
                }
                shell2.update.lock().unwrap().queued = false;
                let r = apply_update(&app2, &shell2, false);
                if r["ok"] != true {
                    shell2.update.lock().unwrap().message = r["message"].as_str().unwrap_or("").into();
                    emit(&app2, "update", serde_json::to_value(&*shell2.update.lock().unwrap()).unwrap_or(Value::Null));
                }
            });
        }
        return json!({ "ok": true, "queued": true });
    }
    util::log(&shell.root, &format!("Applying update {} -> {}", s.head, s.remote));

    if s.needs_reinstall {
        // npm can't replace files in use, and this exe can't replace itself: finish with the app closed.
        return match open_update_window(shell, &s) {
            Ok(()) => {
                quit(app, shell);
                json!({ "ok": true })
            }
            Err(m) => json!({ "ok": false, "message": m }),
        };
    }

    shell.busy.store(true, Ordering::SeqCst);
    show_loading(app, shell, "Updating Steam Trend Desk…");
    stop_server(shell);
    let changes: Vec<String> = s.changes.iter().map(|c| c.subject.clone()).collect();
    let pulled = updater::pull(&shell.root);
    let restart = |shell: &S| -> Result<(), String> {
        let child = server::start(&shell.root)?;
        *shell.server.lock().unwrap() = child;
        shell.server_ready.store(true, Ordering::SeqCst);
        Ok(())
    };
    let (head, _files) = match pulled {
        Ok(p) => p,
        Err(m) => {
            shell.busy.store(false, Ordering::SeqCst);
            let _ = restart(shell);
            open_app(app, shell, "/");
            return json!({ "ok": false, "message": m });
        }
    };
    show_loading(app, shell, "Updating the app after recent changes. This takes a minute…");
    if let Err(m) = server::build(&shell.root) {
        shell.busy.store(false, Ordering::SeqCst);
        show_error(app, shell, &m);
        return json!({ "ok": false, "message": m });
    }
    let now = util::now_iso();
    updater::save_record(&shell.root, json!({ "checkedAt": now, "status": "updated", "message": format!("Updated to {}.", head), "head": head, "updatedAt": now, "changes": changes }));
    if let Err(m) = restart(shell) {
        shell.busy.store(false, Ordering::SeqCst);
        show_error(app, shell, &m);
        return json!({ "ok": false, "message": m });
    }
    shell.busy.store(false, Ordering::SeqCst);
    open_app(app, shell, "/");
    check_soon(app.clone(), shell.clone());
    json!({ "ok": true })
}

// ---- Automatic research ----
/// The server's view of runs and the report schedule (lib/schedule.ts), or None when it doesn't answer.
fn run_status() -> Option<Value> {
    let body = util::http_get(&format!("{}/api/research/status?light=1", BASE), None, Duration::from_secs(10)).ok()?;
    serde_json::from_str(&body).ok()
}

/// Opening the app never starts research. REPORT_GRACE after it opens, and from then on every minute, this
/// starts the automatic report once it's due (24 hours after the last report started; the server decides,
/// GET /api/research?ifDue=1), then whatever follows a report (lib/followups.ts). With nothing due it runs
/// that follow-up catch-up once (each step skips itself when it isn't due).
fn report_schedule(shell: S) {
    let grace = std::env::var("STD_REPORT_GRACE_SECS").ok().and_then(|v| v.parse().ok()).map(Duration::from_secs);
    if std::env::var("STD_SELFTEST").is_ok() && grace.is_none() {
        return;
    }
    let Some(secret) = util::read_env(&shell.root, "CRON_SECRET").filter(|v| !v.is_empty()) else {
        util::log(&shell.root, "No CRON_SECRET in .env.local, so automatic research is off. Run Setup.cmd.");
        return;
    };
    let opened = Instant::now();
    let grace = grace.unwrap_or(REPORT_GRACE);
    let mut followups_checked = false;
    let mut next_try = opened + grace;
    let call = |path: &str, minutes: u64| util::http_get(&format!("{}{}", BASE, path), Some(&secret), Duration::from_secs(minutes * 60));
    let short = |r: Result<String, String>| -> String { r.unwrap_or_else(|e| e).chars().take(200).collect() };
    loop {
        std::thread::sleep(Duration::from_secs(if opened.elapsed() < grace { 5 } else { 60 }));
        if shell.quitting.load(Ordering::SeqCst) {
            return;
        }
        // Not while the server is down or being updated.
        if Instant::now() < next_try || !shell.server_ready.load(Ordering::SeqCst) || shell.busy.load(Ordering::SeqCst) {
            continue;
        }
        let Some(st) = run_status() else { continue };
        if st["state"] == "running" || st["weekly"] == true {
            continue;
        }
        if st["reportDue"] == true {
            util::log(&shell.root, "The automatic report is due; starting it");
            let r = call("/api/research?ifDue=1", 26);
            let started = r.as_ref().map(|b| b.contains("reportId")).unwrap_or(false);
            util::log(&shell.root, &format!("Automatic report: {}", short(r)));
            while server::research_running() && !shell.quitting.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_secs(15));
            }
            // A refusal (e.g. Claude Code signed out) is tried again later, not every minute.
            next_try = Instant::now() + Duration::from_secs(if started { 5 * 60 } else { 30 * 60 });
            if !started {
                continue;
            }
        } else if followups_checked {
            continue;
        }
        followups_checked = true;
        let r = call("/api/weekly?run=1", 60);
        util::log(&shell.root, &format!("Follow-ups: {}", short(r)));
    }
}

// ---- Bridge commands (window.desk) ----
#[tauri::command]
fn desk_info() -> Value {
    json!({ "version": env!("CARGO_PKG_VERSION"), "platform": std::env::consts::OS, "shell": "tauri" })
}

#[tauri::command]
fn desk_loading_state(shell: State<'_, S>) -> Loading {
    let mut l = shell.loading.lock().unwrap();
    let out = l.clone();
    l.go = None;
    out
}

#[tauri::command]
fn desk_get_update(shell: State<'_, S>) -> UpdateState {
    shell.update.lock().unwrap().clone()
}

#[tauri::command]
async fn desk_check_update(app: AppHandle, shell: State<'_, S>) -> Result<UpdateState, String> {
    let shell = shell.inner().clone();
    *shell.last_check.lock().unwrap() = Instant::now();
    let s = tauri::async_runtime::spawn_blocking(move || {
        let prev = shell.update.lock().unwrap().clone();
        let s = updater::check(&shell.root, &prev);
        util::log(&shell.root, &format!("Update check (asked): {}", s.status));
        store_update(&shell, s)
    })
    .await
    .map_err(|e| e.to_string())?;
    emit(&app, "update", serde_json::to_value(&s).unwrap_or(Value::Null));
    Ok(s)
}

#[tauri::command]
async fn desk_apply_update(app: AppHandle, shell: State<'_, S>, when_free: bool) -> Result<Value, String> {
    let shell = shell.inner().clone();
    tauri::async_runtime::spawn_blocking(move || apply_update(&app, &shell, when_free)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn desk_theme(window: WebviewWindow, mode: String) {
    let (theme, (r, g, b)) = match mode.as_str() {
        "dark" => (tauri::Theme::Dark, PAGE_BG[0]),
        "light" => (tauri::Theme::Light, PAGE_BG[1]),
        _ => return,
    };
    let _ = window.set_theme(Some(theme));
    let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
}

#[tauri::command]
fn desk_window(window: WebviewWindow, action: String) {
    match action.as_str() {
        "minimize" => {
            let _ = window.minimize();
        }
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            } else {
                let _ = window.maximize();
            }
        }
        "close" => {
            let _ = window.close();
        }
        _ => {}
    }
}

#[tauri::command]
fn desk_open_external(url: String) {
    util::open_external(&url);
}

#[tauri::command]
fn desk_selftest(app: AppHandle, shell: State<'_, S>, report: Value) {
    if std::env::var("STD_SELFTEST").is_err() {
        return;
    }
    util::log(&shell.root, &format!("SELFTEST {}", report));
    let (app, shell) = (app.clone(), shell.inner().clone());
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(std::env::var("STD_SELFTEST_HOLD_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(300)));
        quit(&app, &shell);
    });
}

fn main() {
    let start_path = link_path(&std::env::args().collect::<Vec<_>>()).unwrap_or_else(|| "/".into());
    tauri::Builder::default()
        // One window at a time; a second launch (or a notification link) focuses it.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let Some(w) = main_window(app) else { return };
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
            let Some(shell) = app.try_state::<S>() else { return };
            match link_path(&argv) {
                Some(p) if p.contains("desk=update") => emit(app, "open-update", Value::Null),
                Some(p) if shell.server_ready.load(Ordering::SeqCst) && !shell.busy.load(Ordering::SeqCst) => open_app(app, &shell, &p),
                _ => {}
            }
        }))
        .invoke_handler(tauri::generate_handler![
            desk_info,
            desk_loading_state,
            desk_get_update,
            desk_check_update,
            desk_apply_update,
            desk_theme,
            desk_window,
            desk_open_external,
            desk_selftest
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let root = util::find_root().unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
            let _ = std::fs::create_dir_all(util::logs_dir(&root));
            util::log(&root, &format!("Starting (Rust app {})", env!("CARGO_PKG_VERSION")));
            let shell: S = Arc::new(Shell {
                root: root.clone(),
                server: Mutex::new(None),
                server_ready: AtomicBool::new(false),
                quitting: AtomicBool::new(false),
                busy: AtomicBool::new(false),
                update: Mutex::new(UpdateState::default()),
                last_check: Mutex::new(Instant::now()),
                loading: Mutex::new(Loading { message: "Starting…".into(), ..Default::default() }),
            });
            app.manage(shell.clone());
            #[cfg(windows)]
            register_protocol(&root);

            let (w, h, pos, maximized) = saved_bounds(&root);
            let mut script = BRIDGE.to_string();
            if std::env::var("STD_SELFTEST").is_ok() {
                script.push('\n');
                script.push_str(SELFTEST);
            }
            let nav_handle = handle.clone();
            let mut b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("loading.html".into()))
                .title("Steam Trend Desk")
                .inner_size(w, h)
                .min_inner_size(900.0, 600.0)
                .decorations(false)
                .background_color(tauri::window::Color(PAGE_BG[0].0, PAGE_BG[0].1, PAGE_BG[0].2, 255))
                .initialization_script(&script)
                // The app only shows itself: other sites open in the default browser.
                .on_navigation(move |url| {
                    let ok = url.scheme() == "tauri"
                        || url.host_str() == Some("tauri.localhost")
                        || (url.host_str() == Some("localhost") && url.port() == Some(server::PORT))
                        || url.scheme() == "about";
                    if !ok {
                        util::open_external(url.as_str());
                        let _ = &nav_handle;
                    }
                    ok
                });
            if let Some((x, y)) = pos {
                b = b.position(x, y);
            }
            let win = b.build()?;
            if maximized {
                let _ = win.maximize();
            }

            if check_handoff(&root) {
                // The update window is reinstalling the app's packages; starting now would lock the files it replaces.
                show_loading(&handle, &shell, "Steam Trend Desk is being updated in another window. It reopens by itself when it's done.");
                let h2 = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(8));
                    h2.exit(0);
                });
                return Ok(());
            }

            // Updates first: the last check's result shows at once if it still applies, and a fresh check
            // starts now, alongside the server, so "Update available" is there as soon as the page is.
            let (h3, s3) = (handle.clone(), shell.clone());
            std::thread::spawn(move || {
                if let Some(saved) = updater::saved_available(&s3.root) {
                    util::log(&s3.root, &format!("Update available since the last check ({} -> {})", saved.head, saved.remote));
                    let saved = store_update(&s3, saved);
                    emit(&h3, "update", serde_json::to_value(&saved).unwrap_or(Value::Null));
                }
                loop {
                    check_soon(h3.clone(), s3.clone());
                    std::thread::sleep(CHECK_EVERY);
                }
            });

            let (h2, s2) = (handle.clone(), shell.clone());
            std::thread::spawn(move || {
                if let Err(e) = prepare_and_open(&h2, &s2, &start_path) {
                    show_error(&h2, &s2, &e);
                }
            });
            let s4 = shell.clone();
            std::thread::spawn(move || report_schedule(s4));
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            let Some(shell) = app.try_state::<S>().map(|s| s.inner().clone()) else { return };
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if !shell.quitting.load(Ordering::SeqCst) {
                        api.prevent_close();
                        close_flow(app.clone(), shell);
                    }
                }
                WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                    if let Some(w) = main_window(app) {
                        remember_bounds(&shell.root, &w);
                    }
                }
                WindowEvent::Focused(true) => {
                    if shell.last_check.lock().unwrap().elapsed() > Duration::from_secs(3600) {
                        check_soon(app.clone(), shell);
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Steam Trend Desk");
}
