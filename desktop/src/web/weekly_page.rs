//! /weekly drawn by the desktop app (port of app/weekly/page.tsx, same markup and styles): the written
//! review of a week (lib/weekly-review.ts, research on the subscription, run by Next.js), what the owner
//! follows, launch-plan check-ins, and the week's measured charts from saved reports.

use maud::html;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;

use super::dates::{self, short_day};
use super::layout::page;
use super::parts::{board_move, cites, desk_state, events_strip, momentum_chart, picker, report_switch, runner, share_dumbbell, sources_list, watch_star, watchlist, Runner};
use super::period::{get_week, is_week_id, list_weeks, this_week, Dir, PeriodStats};
use super::reports::Store;
use super::text::{fmt_int, js_num, js_round, to_fixed};
use super::trends_page::steamdb_app;

pub const MIN_DAYS: usize = 3;
pub const FULL_WEEK: usize = 7;
const REVIEW_STALE_MS: i64 = 18 * 60_000;

/// "Nov 9" or "Nov 15, 2026".
fn day(d: &str, year: bool) -> String {
    if year {
        format!("{}, {}", short_day(d), &d[..4])
    } else {
        short_day(d)
    }
}

/// A week's review file (.data/weekly/<monday>_weekly.json), with a run that died marked failed (lib/weekly-review.ts getReview).
pub fn get_review(root: &Path, week: &str) -> Option<Value> {
    if !is_week_id(week) {
        return None;
    }
    let mut r: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".data").join("weekly").join(format!("{}_weekly.json", week))).ok()?).ok()?;
    if r["state"] == "running" && r["createdAt"].as_str().and_then(dates::parse_iso).map(|t| dates::now_ms() - t > REVIEW_STALE_MS).unwrap_or(false) {
        r["state"] = json!("failed");
        r["error"] = json!("The review stopped without finishing (the app was probably closed while it ran).");
    }
    Some(r)
}

fn pct(x: f64) -> String {
    format!("{}{}%", if x >= 0.0 { "+" } else { "" }, js_num(js_round(x * 100.0)))
}

/// lib/weekly-review.ts watchMoves: how each followed item moved this week. (item, dir, text)
fn watch_moves(items: &[Value], w: &PeriodStats) -> Vec<(Value, &'static str, String)> {
    items
        .iter()
        .map(|item| {
            let k = item["key"].as_str().unwrap_or("");
            let kind = item["type"].as_str().unwrap_or("");
            let (dir, text) = if kind == "category" {
                match w.board.iter().find(|r| r.name.trim().to_lowercase() == k) {
                    None => ("none", "Not on the board this week.".to_string()),
                    Some(b) => {
                        let v = |x: Option<super::reports::Verdict>| x.map(|v| v.id()).unwrap_or("undefined");
                        match b.dir {
                            Dir::Same => ("same", format!("Held at {}{}.", v(b.after), if b.steady { " all week" } else { "" })),
                            Dir::New => ("up", format!("Joined the board as {}.", v(b.after))),
                            Dir::Gone => ("down", format!("Left the board (was {}).", v(b.before))),
                            Dir::Up => ("up", format!("{} → {}.", v(b.before), v(b.after))),
                            Dir::Down => ("down", format!("{} → {}.", v(b.before), v(b.after))),
                        }
                    }
                }
            } else if kind == "tag" {
                let m = w.momentum.iter().find(|x| x.tag.to_lowercase() == k);
                let s = w.shares.iter().find(|x| x.tag.to_lowercase() == k);
                if m.is_none() && s.is_none() {
                    ("none", "Not enough releases with this tag in the store lists this week.".to_string())
                } else {
                    let mut parts = vec![];
                    if let Some(m) = m {
                        parts.push(format!("review pace {}/day vs {} ({})", to_fixed(m.pace_now, 1), to_fixed(m.pace_prev, 1), pct(m.change)));
                    }
                    if let Some(s) = s {
                        parts.push(format!("{}% of popular new releases vs {}%", to_fixed(s.now, 0), to_fixed(s.prev, 0)));
                    }
                    let dir = match m {
                        Some(m) if m.change > 0.1 => "up",
                        Some(m) if m.change < -0.1 => "down",
                        _ => "same",
                    };
                    (dir, format!("{}.", parts.join("; ")))
                }
            } else {
                let appid: i64 = k.parse().unwrap_or(0);
                let b = w.breakouts.iter().find(|x| x.appid == appid);
                let s_in = w.sellers_in.iter().find(|x| x.appid == appid);
                let s_out = w.sellers_out.iter().find(|x| x.appid == appid);
                let wl = w.wishlist.iter().find(|x| x.appid == appid);
                let mut parts = vec![];
                if let Some(b) = b {
                    parts.push(format!("+{} reviews this week ({}/day)", fmt_int(b.gained as i64), js_num(js_round(b.per_day))));
                }
                if let Some(s) = s_in {
                    parts.push(format!("entered the weekly top sellers at #{}", s.after.unwrap_or(0)));
                }
                if s_out.is_some() {
                    parts.push("left the weekly top sellers".to_string());
                }
                if let Some(wl) = wl {
                    parts.push(match wl.after {
                        Some(a) => format!("#{} most wishlisted{}", a, wl.before.map(|b| format!(" (was #{})", b)).unwrap_or_else(|| " (new)".into())),
                        None => "left the most-wishlisted list".to_string(),
                    });
                }
                if parts.is_empty() {
                    ("none", "Not in the store lists this week.".to_string())
                } else {
                    (if s_out.is_some() || wl.map(|w| w.after.is_none()).unwrap_or(false) { "down" } else { "up" }, format!("{}.", parts.join("; ")))
                }
            };
            (item.clone(), dir, text)
        })
        .collect()
}

struct PlanCheckin {
    id: String,
    title: String,
    due: usize,
    done_due: usize,
    overdue: Vec<String>,
    next_week: usize,
    total: usize,
}

/// lib/launch.ts planTitle.
fn plan_title(p: &Value, max: usize) -> String {
    if let Some(n) = p["name"].as_str().filter(|n| !n.is_empty()) {
        return n.to_string();
    }
    let pitch = p["input"]["pitch"].as_str().unwrap_or("");
    let chars: Vec<char> = pitch.chars().collect();
    if chars.len() > max {
        format!("{}…", chars[..max - 3].iter().collect::<String>())
    } else {
        pitch.to_string()
    }
}

/// lib/weekly-review.ts planCheckins: the latest launch plans' progress at the end of a week.
fn plan_checkins(root: &Path, week: &str) -> Vec<PlanCheckin> {
    let end = dates::add_days(week, 6);
    let next_end = dates::add_days(week, 13);
    let dir = root.join(".data").join("plans");
    let mut files: Vec<String> = std::fs::read_dir(&dir).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with("_plan.json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.truncate(20);
    files
        .iter()
        .filter_map(|f| serde_json::from_str::<Value>(&std::fs::read_to_string(dir.join(f)).ok()?).ok())
        .filter(|p| p["state"] == "done" && p["result"].is_object() && p["input"]["start"].as_str().map(|s| s <= end.as_str()).unwrap_or(false))
        .take(3)
        .map(|p| {
            let sched: Vec<&Value> = p["result"]["schedule"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
            let date = |s: &Value| s["date"].as_str().unwrap_or("").to_string();
            let due: Vec<&&Value> = sched.iter().filter(|s| date(s).as_str() <= end.as_str()).collect();
            let done: HashSet<String> = p["done"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            let is_done = |s: &Value| s["id"].as_str().map(|i| done.contains(i)).unwrap_or(false);
            PlanCheckin {
                id: p["id"].as_str().unwrap_or("").to_string(),
                title: plan_title(&p, 60),
                due: due.len(),
                done_due: due.iter().filter(|s| is_done(s)).count(),
                overdue: due.iter().filter(|s| !is_done(s)).map(|s| s["title"].as_str().unwrap_or("").to_string()).take(6).collect(),
                next_week: sched.iter().filter(|s| date(s).as_str() > end.as_str() && date(s).as_str() <= next_end.as_str()).count(),
                total: sched.len(),
            }
        })
        .collect()
}

fn status(s: &str) -> Option<(&'static str, &'static str)> {
    match s {
        "ahead" => Some(("Ahead", "v-build")),
        "on-track" => Some(("On track", "v-consider")),
        "behind" => Some(("Behind", "v-careful")),
        _ => None,
    }
}

fn texts(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let weeks = list_weeks(store);
    let current = this_week();
    let asked = super::text::query_get(query, "week").filter(|w| is_week_id(w));
    let week = asked.or_else(|| weeks.iter().find(|w| **w < current).cloned()).or_else(|| weeks.first().cloned()).unwrap_or_else(|| current.clone());
    let stats = get_week(store, &week);
    let review = get_review(root, &week);
    let watch = watchlist(root);
    let plans = plan_checkins(root, &week);
    let state = desk_state();
    let moves = watch_moves(&watch, &stats);
    let r: Option<&Value> = review.as_ref().filter(|x| x["state"] == "done").map(|x| &x["result"]).filter(|x| x.is_object());
    let rstate = review.as_ref().and_then(|x| x["state"].as_str()).unwrap_or("");
    let in_progress = week == current;
    let watched_tags: Vec<String> = watch.iter().filter(|w| w["type"] == "tag").filter_map(|w| w["key"].as_str().map(String::from)).collect();
    let watched_games: HashSet<i64> = watch.iter().filter(|w| w["type"] == "game").filter_map(|w| w["key"].as_str().and_then(|k| k.parse().ok())).collect();
    let max_gain = stats.breakouts.iter().map(|b| b.per_day).fold(1.0, f64::max);
    let week_end = dates::add_days(&week, 6);
    let empty = Value::Null;
    let sources = r.map(|r| &r["sources"]).unwrap_or(&empty);
    // A few tags to follow: the fastest risers and fallers.
    let n = stats.momentum.len();
    let mut follow_tags: Vec<String> = vec![];
    for m in stats.momentum[..n.min(4)].iter().chain(stats.momentum[n.saturating_sub(4)..].iter()) {
        if !follow_tags.contains(&m.tag) {
            follow_tags.push(m.tag.clone());
        }
    }

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Weekly review" } p.muted { "What moved over the week, compared with the week before." } }
                }
                (report_switch("weekly"))
            }
            div.wk-bar {
                (picker(&week, &weeks, "wk-select", "Week", "/weekly?week=", "week", |w| format!("Week of {} – {}", short_day(w), short_day(&dates::add_days(w, 6))), Some(&|w: &str| format!("Week of {}", short_day(w)))))
                span.muted.small-note {
                    (format!("{} – {}", day(&week, false), day(&week_end, true)))
                    @if in_progress { " (so far)" }
                    (format!(" · {} of 7 daily reports · compared with {} from the week of {}", stats.days.len(), stats.prev_days.len(), day(&dates::add_days(&week, -7), false)))
                }
            }
            @if let Some(r) = r {
                article.panel.lp-hero id="week" {
                    p.eyebrow { "Week in review" }
                    p.headline { (r["headline"].as_str().unwrap_or("")) }
                    p.lp-summary { (r["summary"].as_str().unwrap_or("")) }
                    @if r["shifts"].as_array().map(|a| !a.is_empty()).unwrap_or(false) {
                        ol.wk-shifts {
                            @for s in r["shifts"].as_array().into_iter().flatten() {
                                li {
                                    h3 { span class=(format!("kind kind-{}", s["kind"].as_str().unwrap_or(""))) { (if s["kind"] == "data" { "Data" } else { "Opinion" }) } " " (s["title"].as_str().unwrap_or("")) }
                                    p { (s["evidence"].as_str().unwrap_or("")) " " (cites(&s["sources"], sources)) }
                                    p.wk-meaning { b { "For you:" } " " (s["meaning"].as_str().unwrap_or("")) }
                                }
                            }
                        }
                    }
                }
            } @else {
                section.panel {
                    h2 { "Week in review" }
                    @if rstate == "running" || state.busy_review {
                        p.muted { "The review for this week is being written." }
                    } @else if rstate == "failed" {
                        p.banner.warn { b { "The review didn't finish." } " " (review.as_ref().and_then(|x| x["error"].as_str()).unwrap_or("")) }
                    } @else if stats.days.len() < MIN_DAYS {
                        p.muted { (format!("A written review needs at least {} daily reports in the week; this one has {}. The numbers below are measured from what there is.", MIN_DAYS, stats.days.len())) }
                    } @else {
                        p.muted {
                            @if stats.days.len() >= FULL_WEEK { "All 7 daily reports are in. The review is written automatically after the daily report; you can also write it now." }
                            @else { (format!("{} of 7 daily reports so far. The review is written automatically once all 7 are in{}; you can write one now from what there is.", stats.days.len(), if in_progress { "" } else { " (this week has fewer, so it won't be)" })) }
                        }
                    }
                    @if stats.days.len() >= MIN_DAYS {
                        (runner(Runner {
                            job: "review",
                            start_url: "/api/weekly",
                            start_body: json!({ "week": week }),
                            poll_url: format!("/api/weekly?week={}", week),
                            poll_key: "review",
                            running: rstate == "running",
                            label: if rstate == "failed" { "Try again" } else if in_progress { "Write a review of the week so far" } else { "Write this week's review" },
                            note: "Takes about 5–10 minutes on your Claude subscription. You can leave this page.",
                            passcode: state.passcode,
                            passcode_prompt: "Passcode to write the weekly review:",
                            disabled_reason: state.disabled_reason(),
                            verb: "Writing",
                        }))
                    }
                }
            }
            div.grid-2.lp-two {
                section.panel id="follow" {
                    h2 { "What you follow" }
                    @if !moves.is_empty() {
                        ul.wk-follow {
                            @for (item, dir, text) in &moves {
                                @let label = item["label"].as_str().unwrap_or("");
                                @let kind = item["type"].as_str().unwrap_or("");
                                @let appid = item["appid"].as_i64();
                                @let note = r.and_then(|r| r["watchlist"].as_array()).and_then(|a| a.iter().find(|w| {
                                    let wi = w["item"].as_str().unwrap_or("").to_lowercase();
                                    wi.contains(&label.to_lowercase()) || label.to_lowercase().contains(&wi)
                                }));
                                li {
                                    span class=(format!("wk-dir {}", dir)) aria-hidden="true" { (match *dir { "up" => "▲", "down" => "▼", "same" => "■", _ => "·" }) }
                                    div {
                                        b { @if kind == "game" && appid.unwrap_or(0) != 0 { a href=(steamdb_app(appid.unwrap())) target="_blank" rel="noreferrer" { (label) } } @else { (label) } }
                                        " "
                                        span.ev-kind { (kind) }
                                        p.muted { (text) }
                                        @if let Some(n) = note { p.wk-note { (n["note"].as_str().unwrap_or("")) } }
                                    }
                                    (watch_star(kind, label, appid.filter(|a| *a != 0), true))
                                }
                            }
                        }
                    } @else {
                        p.muted { "Nothing followed yet. Star a category on the " a href="/#board" { "report's board" } ", or a tag or game below; the weekly review then starts with how they moved." }
                    }
                }
                section.panel id="plans" {
                    h2 { "Launch plan check-in" }
                    @if !plans.is_empty() {
                        ul.wk-plans {
                            @for p in &plans {
                                @let rp = r.and_then(|r| r["plans"].as_array()).and_then(|a| a.iter().find(|x| x["planId"] == p.id.as_str()));
                                @let st = rp.and_then(|rp| status(rp["status"].as_str().unwrap_or("")));
                                li {
                                    div.wk-plan-head {
                                        a href=(format!("/launch?id={}", p.id)) { (p.title) }
                                        @if let Some((l, c)) = st { span class=(format!("vpill {}", c)) { (l) } }
                                    }
                                    div.lp-bar role="img" aria-label=(format!("{} of {} steps due by the end of the week are done", p.done_due, p.due)) {
                                        span style=(format!("width:{}%", js_num(if p.due > 0 { p.done_due as f64 / p.due as f64 * 100.0 } else { 100.0 }))) {}
                                    }
                                    p.muted.small-note { (format!("{} of {} steps due by {} done · {} next week · {} in the plan", p.done_due, p.due, day(&week_end, false), p.next_week, p.total)) }
                                    @if !p.overdue.is_empty() { p.wk-note { (format!("Still open: {}{}", p.overdue.iter().take(3).cloned().collect::<Vec<_>>().join("; "), if p.overdue.len() > 3 { "…" } else { "" })) } }
                                    @if let Some(n) = rp.and_then(|rp| rp["note"].as_str()).filter(|n| !n.is_empty()) { p { (n) } }
                                    @if let Some(adj) = rp.map(|rp| texts(&rp["adjust"])).filter(|a| !a.is_empty()) {
                                        ul.idea-list { @for a in &adj { li { (a) } } }
                                    }
                                }
                            }
                        }
                    } @else {
                        p.muted { "No launch plans yet. " a href="/launch" { "Make one" } " and the weekly review checks its progress." }
                    }
                }
            }
            @if !stats.board.is_empty() {
                section.panel id="board" {
                    h2 { "The board over two weeks" }
                    p.muted.small { "Each square is one day's verdict; the right end is where the category finished the week." }
                    (board_move(&stats.board, &stats.calendar.iter().map(|d| day(d, false)).collect::<Vec<_>>(), stats.split, ["Last week", "This week"], "all week"))
                }
            }
            div.grid-2.lp-two {
                section.panel id="momentum" {
                    h2 { "Momentum by tag" }
                    (momentum_chart(&stats.momentum, &watched_tags, "week"))
                    @if !stats.momentum.is_empty() {
                        p.wk-follow-tags {
                            "Follow a tag: "
                            @for t in &follow_tags { span.wk-tag { (t) " " (watch_star("tag", t, None, watched_tags.contains(&t.to_lowercase()))) } }
                        }
                    }
                }
                section.panel id="shares" { h2 { "Tag shares" } (share_dumbbell(&stats.shares, "week")) }
            }
            section.panel id="breakouts" {
                h2 { "Breakout radar" }
                p.muted.small { "Reviews gained per day during the week, from Valve's store data. A review is a rough sales signal." }
                @if !stats.breakouts.is_empty() {
                    ol.wk-radar {
                        @for b in &stats.breakouts {
                            li title=(format!("+{} reviews this week; {} total", fmt_int(b.gained as i64), fmt_int(b.reviews as i64))) {
                                span.wk-radar-name {
                                    a href=(steamdb_app(b.appid)) target="_blank" rel="noreferrer" { (b.name) }
                                    @if b.is_new { span.wk-new { "new" } }
                                    span.muted.wk-radar-tags { (b.tags.join(" · ")) }
                                }
                                span.wk-radar-track { span style=(format!("width:{}%", js_num((b.per_day / max_gain) * 100.0))) {} }
                                span.num.wk-radar-val { (fmt_int(js_round(b.per_day) as i64)) "/day" span.muted { " +" (fmt_int(b.gained as i64)) } }
                                (watch_star("game", &b.name, Some(b.appid), watched_games.contains(&b.appid)))
                            }
                        }
                    }
                } @else {
                    p.muted { "Not enough store data across the week yet." }
                }
            }
            div.grid-2.lp-two {
                section.panel id="sellers" {
                    h2 { "Weekly top sellers" }
                    @if !stats.sellers_in.is_empty() || !stats.sellers_out.is_empty() {
                        div.wk-inout {
                            div {
                                h3.glance-h { "Came in" }
                                ul {
                                    @for s in &stats.sellers_in { li { span.num.muted { "#" (s.after.unwrap_or(0)) } " " a href=(steamdb_app(s.appid)) target="_blank" rel="noreferrer" { (s.name) } } }
                                    @if stats.sellers_in.is_empty() { li.muted { "None" } }
                                }
                            }
                            div {
                                h3.glance-h { "Dropped out" }
                                ul {
                                    @for s in &stats.sellers_out { li { span.num.muted { "was #" (s.before.unwrap_or(0)) } " " a href=(steamdb_app(s.appid)) target="_blank" rel="noreferrer" { (s.name) } } }
                                    @if stats.sellers_out.is_empty() { li.muted { "None" } }
                                }
                            }
                        }
                    } @else {
                        p.muted { "No change, or not enough data for both weeks." }
                    }
                }
                section.panel id="wishlist" {
                    h2 { "Most-wishlisted upcoming indies" }
                    @if !stats.wishlist.is_empty() {
                        ul.wk-ranks {
                            @for m in &stats.wishlist {
                                @let up = match (m.before, m.after) { (Some(b), Some(a)) => a < b, _ => m.before.is_none() };
                                @let (cls, sym) = if m.after.is_none() { ("down", "▼") } else if m.before == m.after { ("same", "■") } else if up { ("up", "▲") } else { ("down", "▼") };
                                li {
                                    span class=(format!("wk-dir {}", cls)) aria-hidden="true" { (sym) }
                                    a href=(steamdb_app(m.appid)) target="_blank" rel="noreferrer" { (m.name) }
                                    span.num.muted { (m.before.map(|b| format!("#{}", b)).unwrap_or_else(|| "new".into())) " → " (m.after.map(|a| format!("#{}", a)).unwrap_or_else(|| "off the list".into())) }
                                    (watch_star("game", &m.name, Some(m.appid), watched_games.contains(&m.appid)))
                                }
                            }
                        }
                    } @else {
                        p.muted { "No wishlist chart data for both weeks yet." }
                    }
                }
            }
            div.grid-2.lp-two {
                section.panel id="calls" {
                    h2 { "How the calls are holding up" }
                    p.wk-record {
                        span.tile-value.num { (stats.record_held) " of " (stats.record_judged) }
                        " "
                        span.muted { "checked calls held up so far" }
                    }
                    @if let Some(c) = r.and_then(|r| r["calls"].as_str()).filter(|c| !c.is_empty()) { p { (c) } }
                    p.small-note { a href="/trends#record" { "See every checked call" } }
                }
                @if let Some(next) = r.map(|r| texts(&r["nextWeek"])).filter(|n| !n.is_empty()) {
                    section.panel id="next" { h2 { "Watch next week" } ul.idea-list { @for n in &next { li { (n) } } } }
                }
            }
            @if r.and_then(|r| r["events"].as_array()).map(|a| !a.is_empty()).unwrap_or(false) {
                section.panel id="events" { h2 { "Coming up" } @if let Some(s) = events_strip(&r.unwrap()["events"], None, 8, None) { (s) } }
            }
            @if sources.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
                section.panel id="sources" { h2 { "Sources" } (sources_list(sources)) }
            }
        }
    };
    page("Weekly review · Steam Trend Desk", &["launch", "weekly"], main)
}
