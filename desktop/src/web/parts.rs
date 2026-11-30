//! Pieces several Rust pages share (ports of components/WeeklyParts.tsx, WatchStar.tsx, EventsStrip.tsx and
//! the pages' small helpers): the Daily/Weekly/Monthly switch, week and month pickers, follow stars, the
//! board over two periods, momentum and share charts, citations, source lists, the events strip and the
//! research "Write…" buttons (made to work by ui/desk.js).

use maud::{html, Markup};
use serde_json::{json, Value};

use super::dates;
use super::period::{BoardRow, Dir, ShareMove, TagMove};
use super::text::{js_num, js_round, to_fixed};
use super::trends_page::pill;

/// A picker of periods (newest first in `items`): ‹ select ›, each going to `go` + the id.
#[allow(clippy::too_many_arguments)]
pub fn picker(current: &str, items: &[String], select_id: &str, label: &str, go: &str, noun: &str, text: impl Fn(&str) -> String, missing: Option<&dyn Fn(&str) -> String>) -> Markup {
    let i = items.iter().position(|m| m == current);
    let older = match i {
        Some(i) => items.get(i + 1),
        None => items.first(),
    };
    let newer = match i {
        Some(i) if i > 0 => items.get(i - 1),
        _ => None,
    };
    let href = |m: Option<&String>| m.map(|m| format!("{}{}", go, m));
    html! {
        div.wk-picker {
            button.chip type="button" data-href=[href(older)] disabled[older.is_none()] aria-label=(format!("Previous {}", noun)) { "‹" }
            label.sr-only for=(select_id) { (label) }
            select id=(select_id) data-go=(go) {
                @if !items.iter().any(|m| m == current) { option value=(current) selected { (missing.map(|f| f(current)).unwrap_or_else(|| text(current))) } }
                @for m in items { option value=(m) selected[m == current] { (text(m)) } }
            }
            button.chip type="button" data-href=[href(newer)] disabled[newer.is_none()] aria-label=(format!("Next {}", noun)) { "›" }
        }
    }
}

/// components/WatchStar.tsx: follow or unfollow a category, tag or game (ui/desk.js posts to /api/watchlist).
pub fn watch_star(kind: &str, label: &str, appid: Option<i64>, watched: bool) -> Markup {
    let data = match appid {
        Some(a) => json!({ "type": kind, "label": label, "appid": a }),
        None => json!({ "type": kind, "label": label }),
    }
    .to_string();
    let what = if kind == "game" { label.to_string() } else { format!("{} ({})", label, kind) };
    html! {
        button type="button" class=(if watched { "watch-star on" } else { "watch-star" }) data-watch=(data) aria-pressed=(if watched { "true" } else { "false" })
            title=(if watched { format!("Stop following {}", what) } else { format!("Follow {} in the weekly review", what) }) {
            svg viewBox="0 0 16 16" aria-hidden="true" { path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" {} }
            span.sr-only { (if watched { "Following" } else { "Follow" }) }
        }
    }
}

/// lib/format.ts hostOf: the host name without "www.", or the text itself when it isn't a URL.
pub fn host_of(url: &str) -> String {
    let Some(rest) = url.split_once("://").map(|x| x.1) else { return url.to_string() };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit('@').next().unwrap_or(host);
    let host = host.split(':').next().unwrap_or(host).to_lowercase();
    if host.is_empty() {
        return url.to_string();
    }
    host.strip_prefix("www.").map(String::from).unwrap_or(host)
}

/// Numbered citations into a result's `sources` (0-based indexes).
pub fn cites(ids: &Value, sources: &Value) -> Markup {
    let ids: Vec<i64> = ids.as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
    html! {
        @if !ids.is_empty() {
            span.cites {
                @for n in &ids {
                    @let s = &sources[*n as usize];
                    a href=[s["url"].as_str()] target="_blank" rel="noreferrer" class="cite" title=[s["title"].as_str()] { (n + 1) }
                }
            }
        }
    }
}

/// A "Sources" list: title links with their host.
pub fn sources_list(sources: &Value) -> Markup {
    html! {
        ol.sources {
            @for s in sources.as_array().into_iter().flatten() {
                li {
                    a href=[s["url"].as_str()] target="_blank" rel="noreferrer" { (s["title"].as_str().unwrap_or("")) }
                    span.host { (host_of(s["url"].as_str().unwrap_or(""))) }
                }
            }
        }
    }
}

pub const EVENT_KINDS: [(&str, &str); 5] = [("next-fest", "Next Fest"), ("sale", "Steam sale"), ("festival", "Festival"), ("showcase", "Showcase"), ("other", "Event")];

fn event_kind(k: &str) -> &'static str {
    EVENT_KINDS.iter().find(|x| x.0 == k).map(|x| x.1).unwrap_or("")
}

/// components/EventsStrip.tsx: events in the next `weeks` weeks on a dated strip, numbered list under it.
/// `from` defaults to today on this PC. Returns None when nothing falls in the window.
pub fn events_strip(events: &Value, from: Option<&str>, weeks: i64, source_note: Option<Markup>) -> Option<Markup> {
    let start = from.map(String::from).unwrap_or_else(dates::local_today);
    let t0 = dates::parse_iso(&format!("{}T00:00:00Z", start))?;
    let t1 = t0 + weeks * 7 * dates::DAY_MS;
    let at = |d: &str, t: &str| dates::parse_iso(&format!("{}T{}Z", d, t));
    let fmt = |d: &str| dates::short_day(d);
    let shown: Vec<&Value> = events
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| {
            let date = e["date"].as_str().unwrap_or("");
            let end = e["endDate"].as_str().unwrap_or(date);
            at(end, "23:59:59").map(|x| x >= t0).unwrap_or(false) && at(date, "00:00:00").map(|x| x <= t1).unwrap_or(false)
        })
        .collect();
    if shown.is_empty() {
        return None;
    }
    let pos = |d: &str| at(d, "12:00:00").map(|x| ((x - t0) as f64 / (t1 - t0) as f64 * 100.0).clamp(0.0, 100.0)).unwrap_or(0.0);
    let when = |e: &Value| {
        let date = e["date"].as_str().unwrap_or("");
        format!("{}{}", fmt(date), e["endDate"].as_str().map(|x| format!(" – {}", fmt(x))).unwrap_or_default())
    };
    let label = shown
        .iter()
        .map(|e| format!("{}, {}{}", e["name"].as_str().unwrap_or(""), fmt(e["date"].as_str().unwrap_or("")), e["endDate"].as_str().map(|x| format!(" to {}", fmt(x))).unwrap_or_default()))
        .collect::<Vec<_>>()
        .join("; ");
    Some(html! {
        div.ev-strip {
            div.ev-track role="img" aria-label=(label) {
                @for i in 0..=weeks {
                    @let w = dates::fmt_day(t0.div_euclid(dates::DAY_MS) + i * 7);
                    span.ev-tick style=(format!("left:{}%", js_num(i as f64 / weeks as f64 * 100.0))) {
                        @if weeks <= 8 || i % 2 == 0 { span { (if i == 0 { "Today".to_string() } else { fmt(&w) }) } }
                    }
                }
                @for (i, e) in shown.iter().enumerate() {
                    @let a = pos(e["date"].as_str().unwrap_or(""));
                    @let b = e["endDate"].as_str().map(|d| pos(d)).unwrap_or(a);
                    @let style = if b > a { format!("left:{}%;width:calc({}% + 14px)", js_num(a), js_num(b - a)) } else { format!("left:{}%", js_num(a)) };
                    span class=(format!("ev-mark k-{}", e["kind"].as_str().unwrap_or("other"))) style=(style) title=(format!("{}: {}", e["name"].as_str().unwrap_or(""), when(e).replacen(" – ", " – ", 1))) { (i + 1) }
                }
            }
            ol.ev-list {
                @for (i, e) in shown.iter().enumerate() {
                    li {
                        span class=(format!("ev-num k-{}", e["kind"].as_str().unwrap_or("other"))) { (i + 1) }
                        span.ev-when.num { (when(e)) }
                        span {
                            b { (e["name"].as_str().unwrap_or("")) } " " span.ev-kind { (event_kind(e["kind"].as_str().unwrap_or(""))) }
                            @if let Some(n) = e["note"].as_str().filter(|n| !n.is_empty()) { span.muted { " " (n) } }
                        }
                    }
                }
            }
            @if let Some(n) = source_note { p.fine.muted { (n) } }
        }
    })
}

/// The "Write…" button of a research run (ReviewRunner, PitchRunner, ChinaRunner): ui/desk.js starts it,
/// polls it and reloads the page when it's done. `start` is the POST body; `poll` the GET that reports it.
pub struct Runner<'a> {
    pub job: &'a str,
    pub start_url: &'a str,
    pub start_body: Value,
    pub poll_url: String,
    /// The key in the poll answer holding { state, error } ("review", "pitch", "research").
    pub poll_key: &'a str,
    pub running: bool,
    pub label: &'a str,
    pub note: &'a str,
    pub passcode: bool,
    pub passcode_prompt: &'a str,
    pub disabled_reason: Option<String>,
    /// "Writing" or "Researching", shown while it runs.
    pub verb: &'a str,
}

pub fn runner(r: Runner) -> Markup {
    let cfg = json!({
        "job": r.job, "startUrl": r.start_url, "startBody": r.start_body, "pollUrl": r.poll_url, "pollKey": r.poll_key,
        "label": r.label, "note": r.note, "passcode": r.passcode, "prompt": r.passcode_prompt,
        "disabledReason": r.disabled_reason, "running": r.running, "verb": r.verb,
    });
    html! {
        div.idea-actions data-runner=(cfg.to_string()) {
            button.update-btn type="button" disabled[r.running || r.disabled_reason.is_some()] title=[r.disabled_reason.as_deref()] {
                @if r.running { span.spinner aria-hidden="true" {} (format!(" {}… 0:00", r.verb)) } @else { (r.label) }
            }
            @if r.running { button.cancel-btn type="button" title="Stop this research now. Usage already spent isn't refunded." { "Cancel" } }
            p.update-note role="status" aria-live="polite" { (r.disabled_reason.clone().unwrap_or_else(|| if r.running { r.note.to_string() } else { String::new() })) }
        }
    }
}

pub fn report_switch(active: &str) -> Markup {
    html! {
        nav.rs-switch aria-label="Report view" {
            @for (href, id, label) in [("/", "daily", "Daily"), ("/weekly", "weekly", "Weekly"), ("/monthly", "monthly", "Monthly")] {
                @if id == active { a.on href=(href) aria-current="page" { (label) } } @else { a href=(href) { (label) } }
            }
        }
    }
}

pub fn board_move(rows: &[BoardRow], days: &[String], split: usize, labels: [&str; 2], steady_label: &str) -> Markup {
    let n = rows.first().map(|r| r.cells.len()).unwrap_or(days.len());
    let cols = format!("grid-template-columns:repeat({}, minmax(0, 1fr))", n);
    html! {
        div class=(if n > 20 { "wk-board long" } else { "wk-board" }) {
            div.wk-board-head aria-hidden="true" style=(format!("grid-template-columns:minmax(120px, 230px) minmax(0, {}fr) minmax(0, {}fr) minmax(190px, auto)", split, n - split)) {
                span {}
                span.wk-half { (labels[0]) }
                span.wk-half { (labels[1]) }
                span {}
            }
            @for r in rows {
                div.wk-board-row {
                    span.wk-board-name title=(r.name) { (r.name) }
                    span.wk-cells style=(cols) role="img" aria-label=(format!("{}: {} at the end of the earlier period, {} now", r.name, r.before.map(|v| v.label()).unwrap_or("not on board"), r.after.map(|v| v.label()).unwrap_or("not on board"))) {
                        @for (i, c) in r.cells.iter().enumerate() {
                            @let sp = if i == split { " split" } else { "" };
                            i class=(match c { Some(v) => format!("wk-cell v-{}{}", v.id(), sp), None => format!("wk-cell none{}", sp) })
                              title=(format!("{}: {}", days.get(i).map(String::as_str).unwrap_or(""), c.map(|v| v.label()).unwrap_or("no report or not on board"))) {}
                        }
                    }
                    span.wk-board-end {
                        @if r.dir == Dir::Same {
                            @if let Some(a) = r.after {
                                (pill(a))
                                @if r.steady { span.muted.wk-steady { (steady_label) } }
                            }
                        } @else {
                            @let dir = match r.dir { Dir::Up => "up", Dir::Down => "down", Dir::New => "new", Dir::Gone => "gone", Dir::Same => "same" };
                            span class=(format!("wk-dir {}", dir)) aria-hidden="true" { (if matches!(r.dir, Dir::Up | Dir::New) { "▲" } else { "▼" }) }
                            @if let Some(b) = r.before { (pill(b)) } @else { span.muted { "new" } }
                            span.muted { "→" }
                            @if let Some(a) = r.after { (pill(a)) } @else { span.muted { "off the board" } }
                        }
                    }
                }
            }
        }
    }
}

pub fn signed(x: f64) -> String {
    format!("{}{}%", if x >= 0.0 { "+" } else { "" }, js_num(js_round(x * 100.0)))
}

pub fn momentum_chart(rows: &[TagMove], watched: &[String], period: &str) -> Markup {
    if rows.is_empty() {
        return html! { p.muted { (format!("Not enough releases sighted in both {}s to compare tags yet.", period)) } };
    }
    let shown: Vec<&TagMove> = if rows.len() > 12 { rows[..6].iter().chain(rows[rows.len() - 6..].iter()).collect() } else { rows.iter().collect() };
    let max = shown.iter().map(|r| r.change.abs()).fold(0.1, f64::max);
    html! {
        div.wk-div {
            @for r in &shown {
                @let w = (r.change.abs().min(max) / max) * 50.0;
                div.wk-div-row title=(format!("{}: {} reviews/day this {} vs {} last {} ({} and {} releases)", r.tag, to_fixed(r.pace_now, 1), period, to_fixed(r.pace_prev, 1), period, r.n_now, r.n_prev)) {
                    span.wk-div-label {
                        (r.tag)
                        @if watched.contains(&r.tag.to_lowercase()) { span.wk-watched aria-label="followed" { " ★" } }
                    }
                    span.wk-div-track {
                        span.wk-div-mid aria-hidden="true" {}
                        @if r.change >= 0.0 { span.wk-div-bar.up style=(format!("left:50%;width:{}%", js_num(w))) {} }
                        @else { span.wk-div-bar.down style=(format!("right:50%;width:{}%", js_num(w))) {} }
                    }
                    span class=(format!("wk-div-val num {}", if r.change >= 0.0 { "up" } else { "down" })) { (signed(r.change)) }
                }
            }
            p.lp-key {
                span { i.wk-key.up {} (format!(" Faster than last {}", period)) }
                span { i.wk-key.down {} " Slower" }
                span { (format!("Median reviews per day since release, popular new indie releases with the tag (3+ each {})", period)) }
            }
        }
    }
}

pub fn share_dumbbell(rows: &[ShareMove], period: &str) -> Markup {
    if rows.is_empty() {
        return html! { p.muted { (format!("No store data this {}.", period)) } };
    }
    let max = rows.iter().map(|r| r.now.max(r.prev)).fold(10.0, f64::max);
    let x = |v: f64| format!("{}%", js_num((v / max) * 100.0));
    html! {
        div.wk-db {
            @for r in rows {
                @let (lo, hi) = (r.now.min(r.prev), r.now.max(r.prev));
                div.wk-db-row title=(format!("{}: {}% this {}, {}% last {}", r.tag, to_fixed(r.now, 0), period, to_fixed(r.prev, 0), period)) {
                    span.wk-db-label { (r.tag) }
                    span.wk-db-track {
                        span class=(if r.now >= r.prev { "wk-db-line up" } else { "wk-db-line down" }) style=(format!("left:{};width:calc({} - {})", x(lo), x(hi), x(lo))) {}
                        i.wk-db-dot.prev style=(format!("left:{}", x(r.prev))) {}
                        i.wk-db-dot.now style=(format!("left:{}", x(r.now))) {}
                    }
                    span.wk-db-val.num {
                        (to_fixed(r.now, 0)) "%"
                        span.muted { " " (if r.now - r.prev >= 0.0 { "+" } else { "−" }) (to_fixed((r.now - r.prev).abs(), 0)) }
                    }
                }
            }
            p.lp-key {
                span { i.wk-db-dot.prev.static {} (format!(" Last {}", period)) }
                span { i.wk-db-dot.now.static {} (format!(" This {}", period)) }
                span { (format!("Share of popular new indie releases carrying the tag (average of the {}'s days)", period)) }
            }
        }
    }
}


/// .data/watchlist.json (lib/watchlist.ts): what the owner follows.
pub fn watchlist(root: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(root.join(".data").join("watchlist.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

/// What only the Next.js server knows (GET /api/desk/state): Claude Code's readiness, the passcode, the report
/// run's status and running jobs.
#[allow(dead_code)]
pub struct DeskState {
    pub claude_ok: bool,
    pub claude_message: Option<String>,
    pub claude_warning: Option<String>,
    pub passcode: bool,
    /// lib/runner.ts currentStatus: { state, origin, startedAt, finishedAt, error, lastReportId, cancelled }.
    pub status: Value,
    pub busy_review: bool,
    pub busy_china: bool,
    pub busy_pitch: bool,
    pub busy_idea: bool,
    pub busy_plan: bool,
    pub busy_followups: bool,
}

pub fn desk_state() -> DeskState {
    // With the research server stopped, nothing is running; Claude Code's readiness is the server's last check.
    let Some(v) = crate::backend::server_state() else { return idle_state(crate::backend::root()) };
    let busy = |k: &str| v["busy"][k] == true;
    DeskState {
        claude_ok: v["claude"]["ok"] == true,
        claude_message: v["claude"]["message"].as_str().map(String::from),
        claude_warning: v["claude"]["warning"].as_str().map(String::from),
        passcode: v["passcodeRequired"] == true,
        status: if v["status"].is_object() { v["status"].clone() } else { json!({ "state": "idle" }) },
        busy_review: busy("review"),
        busy_china: busy("china"),
        busy_pitch: busy("pitch"),
        busy_idea: busy("idea"),
        busy_plan: busy("plan"),
        busy_followups: busy("followups"),
    }
}

/// .data/claude-check.json: the research server's last Claude Code check (lib/claude.ts checkClaude).
/// A failed one older than RECHECK is checked again in the background (it starts the research server
/// briefly), so fixing the sign-in shows up without a research click.
fn idle_state(root: &std::path::Path) -> DeskState {
    const RECHECK_MS: i64 = 10 * 60_000;
    let check = std::fs::read_to_string(root.join(".data").join("claude-check.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
    let ok = check["ok"] != false;
    if !ok && check["checkedAt"].as_str().and_then(dates::parse_iso).map(|t| dates::now_ms() - t > RECHECK_MS).unwrap_or(true) {
        static RECHECKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !RECHECKING.swap(true, std::sync::atomic::Ordering::SeqCst) {
            std::thread::spawn(|| {
                if crate::backend::ensure().is_ok() {
                    let _ = crate::backend::server_state();
                }
                RECHECKING.store(false, std::sync::atomic::Ordering::SeqCst);
            });
        }
    }
    let mut status = std::fs::read_to_string(root.join(".data").join("status.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).filter(|v| v.is_object()).unwrap_or_else(|| json!({ "state": "idle" }));
    if status["state"] == "running" {
        status["state"] = json!("failed");
        status["error"] = json!("The last run stopped without finishing (the server was probably closed mid-run).");
    }
    DeskState {
        claude_ok: ok,
        claude_message: if ok { None } else { check["message"].as_str().map(String::from) },
        claude_warning: if ok { check["warning"].as_str().map(String::from) } else { None },
        passcode: crate::util::read_env(root, "UPDATE_PASSCODE").map(|p| !p.is_empty()).unwrap_or(false),
        status,
        busy_review: false,
        busy_china: false,
        busy_pitch: false,
        busy_idea: false,
        busy_plan: false,
        busy_followups: false,
    }
}

impl DeskState {
    /// The `claude` part of /api/research/status.
    pub fn claude_json(&self) -> Value {
        let mut c = json!({ "ok": self.claude_ok });
        if let Some(m) = &self.claude_message {
            c["message"] = json!(m);
        }
        if let Some(w) = &self.claude_warning {
            c["warning"] = json!(w);
        }
        c
    }

    /// Why research can't start (None when it can).
    pub fn disabled_reason(&self) -> Option<String> {
        if self.claude_ok { None } else { Some(self.claude_message.clone().unwrap_or_default()) }
    }
}
