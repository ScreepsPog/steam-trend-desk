//! The research server (Next.js on 127.0.0.1:3778), started only when research needs it. The app draws
//! every page itself (web/); Node.js runs for research (a report, an idea check, a launch plan, a weekly
//! review, game ideas, the China research) and is stopped once nothing has been running for IDLE.
//! A server something else started (the 6 AM task) is used the same way and stopped the same way.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::server::{self, BACKEND};
use crate::util;

/// How long the server stays up after the last research finished (or the last request through it).
pub const IDLE: Duration = Duration::from_secs(10 * 60);

struct State {
    root: PathBuf,
    child: Mutex<Option<Child>>,
    /// Held while starting, so two requests can't both start a server.
    starting: Mutex<()>,
    last_used: Mutex<Instant>,
    inflight: AtomicUsize,
    /// Set while the app updates itself: nothing may start the server then.
    paused: AtomicBool,
}

static STATE: OnceLock<State> = OnceLock::new();

pub fn init(root: &Path) {
    let _ = STATE.set(State { root: root.to_path_buf(), child: Mutex::new(None), starting: Mutex::new(()), last_used: Mutex::new(Instant::now()), inflight: AtomicUsize::new(0), paused: AtomicBool::new(false) });
}

fn st() -> &'static State {
    STATE.get().expect("backend::init first")
}

pub fn root() -> &'static Path {
    &st().root
}

/// The research server answers on its port.
pub fn up() -> bool {
    server::port_open()
}

pub fn touch() {
    *st().last_used.lock().unwrap() = Instant::now();
}

/// Starts the research server if it isn't running (building the site first when its source changed) and
/// waits until it answers. Err with a plain-language reason.
pub fn ensure() -> Result<(), String> {
    let s = st();
    let _g = s.starting.lock().unwrap();
    touch();
    if up() {
        return Ok(());
    }
    if s.paused.load(Ordering::SeqCst) {
        return Err("The app is installing an update. Try again in a minute.".into());
    }
    if !server::next_bin(&s.root).exists() {
        return Err("The app's research packages aren't installed. Run Setup.cmd.".into());
    }
    if server::build_stale(&s.root) {
        server::build(&s.root)?;
    }
    util::log(&s.root, "Starting the research server");
    let child = server::start(&s.root)?;
    *s.child.lock().unwrap() = child;
    touch();
    Ok(())
}

/// Stops the research server: ours, or one the 6 AM task started.
pub fn stop() {
    let s = st();
    let child = s.child.lock().unwrap().take();
    if child.is_some() || up() {
        util::log(&s.root, "Stopping the research server");
        server::stop(child);
    }
}

/// While updating: stops the server and keeps it stopped until `pause(false)`.
pub fn pause(on: bool) {
    st().paused.store(on, Ordering::SeqCst);
    if on {
        stop();
    }
}

/// A request passing through to the server; it counts as use until dropped.
pub struct InFlight;
pub fn inflight() -> InFlight {
    st().inflight.fetch_add(1, Ordering::SeqCst);
    touch();
    InFlight
}
impl Drop for InFlight {
    fn drop(&mut self) {
        st().inflight.fetch_sub(1, Ordering::SeqCst);
        touch();
    }
}

/// GET /api/desk/state from the running server (None when it isn't running or doesn't answer). `light`
/// leaves out the Claude Code sign-in check.
fn fetch_state(light: bool) -> Option<Value> {
    if !up() {
        return None;
    }
    let body = util::http_get(&format!("{}/api/desk/state{}", BACKEND, if light { "?light=1" } else { "" }), None, Duration::from_secs(40)).ok()?;
    serde_json::from_str(&body).ok()
}

pub fn server_state() -> Option<Value> {
    fetch_state(false)
}

/// Any research run (a report, a follow-up, an idea check, a plan, a review, ideas, China) in progress.
pub fn busy() -> bool {
    match fetch_state(true) {
        Some(v) => v["status"]["state"] == "running" || v["busy"].as_object().map(|b| b.values().any(|x| x == true)).unwrap_or(false),
        None => false,
    }
}

/// Stops the server once nothing has used it for IDLE. Runs for the life of the app.
pub fn idle_loop(quitting: impl Fn() -> bool + Send + 'static) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        if quitting() {
            return;
        }
        let s = st();
        if s.paused.load(Ordering::SeqCst) || !up() {
            continue;
        }
        if s.inflight.load(Ordering::SeqCst) > 0 || busy() {
            touch();
            continue;
        }
        let idle = s.last_used.lock().unwrap().elapsed();
        if idle >= idle_after() {
            util::log(&s.root, &format!("Research server idle for {} min", idle.as_secs() / 60));
            stop();
        }
    });
}

fn idle_after() -> Duration {
    std::env::var("STD_IDLE_SECS").ok().and_then(|v| v.parse().ok()).map(Duration::from_secs).unwrap_or(IDLE)
}

/// Whether any follow-up of a daily report is due (lib/followups.ts: idea of the day, weekly review, China
/// research, ideas of the week; each step's own check), so the catch-up starts the server only for work.
pub fn followups_due(store: &crate::web::reports::Store) -> bool {
    use crate::web::{china_data, dates, ideas_page, period, weekly_page};
    let root = store.root();
    let today = dates::pacific_day(dates::now_ms());
    let this_week = period::this_week();
    let prev_week = dates::add_days(&this_week, -7);
    let pitch_open = |id: &str| ideas_page::get_pitch(root, id).map(|p| p["state"] == "failed").unwrap_or(true);
    let review_done = |w: &str| weekly_page::get_review(root, w).map(|r| r["state"] == "done").unwrap_or(false);
    let days_in = |w: &str| {
        let end = dates::add_days(w, 6);
        let mut days: Vec<String> = store.list_all().into_iter().filter(|s| s.origin != "seed").map(|s| crate::web::reports::day_of(&s.generated_at)).filter(|d| d.as_str() >= w && d.as_str() <= end.as_str()).collect();
        days.dedup();
        days.len()
    };
    // Idea of the day: today has a report and no idea yet.
    if let Some(l) = store.latest() {
        if l.origin != "seed" && crate::web::reports::day_of(&l.generated_at) == today && pitch_open(&format!("{}_daily", today)) {
            return true;
        }
    }
    // Weekly review: a week with all 7 daily reports and no review (a failed one is retried).
    for w in [&this_week, &prev_week] {
        let open = weekly_page::get_review(root, w).map(|r| r["state"] == "failed").unwrap_or(true);
        if open && days_in(w) >= 7 {
            return true;
        }
    }
    // China research: a reviewed week without it, unless the last one is under 5 days old.
    let fresh = china_data::list_china(root)
        .into_iter()
        .find(|c| c["state"] == "done" && c["result"].is_object())
        .and_then(|c| c["finishedAt"].as_str().or(c["createdAt"].as_str()).and_then(dates::parse_iso))
        .map(|t| dates::now_ms() - t < 5 * dates::DAY_MS)
        .unwrap_or(false);
    if !fresh {
        for w in [&this_week, &prev_week] {
            if review_done(w) && china_data::get_china(root, w).map(|c| c["state"] == "failed").unwrap_or(true) {
                return true;
            }
        }
    }
    // Ideas of the week: a reviewed week with 3+ daily reports and no ideas yet.
    for w in [&this_week, &prev_week] {
        if review_done(w) && days_in(w) >= 3 && pitch_open(&format!("{}_weekly", w)) {
            return true;
        }
    }
    false
}
