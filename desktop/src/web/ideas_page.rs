//! /ideas drawn by the desktop app (port of app/ideas/page.tsx with components/IdeaCard.tsx, IdeaMap.tsx,
//! ChinaFit.tsx and the markup of IdeaParts.tsx; same markup and styles). The ideas themselves are written
//! by Next.js (lib/pitch.ts, research on the subscription); this page reads .data/pitches/ and the saved
//! reports, and ui/desk.js makes "Write…" and 👍/👎 work.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::path::Path;

use super::dates::{self, short_day};
use super::layout::page;
use super::measured::{comparables, load_pool, measured_comparables, Comparables};
use super::parts::{cites, desk_state, runner, sources_list, Runner};
use super::period::{get_week, is_week_id, this_week};
use super::reports::{day_of, Store, Verdict};
use super::text::{js_num, lower_trim};
use super::trends_page::steamdb_app;
use super::weekly_page::{get_review, MIN_DAYS};

pub const WEEKLY_IDEAS: usize = 4;
const SCOPE_MAX: f64 = 24.0;

const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// "Sun, Nov 29", or "Nov 23, 2026" with the year.
fn day(d: &str, year: bool) -> String {
    if year {
        return format!("{}, {}", short_day(d), &d[..4]);
    }
    let n = dates::day_num(d);
    format!("{}, {}", WEEKDAYS[(n + 4).rem_euclid(7) as usize], short_day(d))
}

fn when(p: &Value) -> String {
    let date = p["date"].as_str().unwrap_or("");
    if p["kind"] == "daily" {
        day(date, false)
    } else {
        format!("Week of {}", day(date, true))
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}

fn arr(v: &Value) -> Vec<&Value> {
    v.as_array().map(|a| a.iter().collect()).unwrap_or_default()
}

// ---- lib/pitch.ts storage ----

pub fn parse_pitch_id(id: &str) -> Option<(String, String)> {
    let (date, kind) = id.split_once('_')?;
    if !matches!(kind, "daily" | "weekly") || dates::parse_iso(date).is_none() || date.len() != 10 || (kind == "weekly" && !is_week_id(date)) {
        return None;
    }
    Some((kind.to_string(), date.to_string()))
}

pub fn get_pitch(root: &Path, id: &str) -> Option<Value> {
    let (kind, _) = parse_pitch_id(id)?;
    let mut p: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".data").join("pitches").join(format!("{}.json", id))).ok()?).ok()?;
    let stale = if kind == "weekly" { 38 } else { 18 } * 60_000;
    if p["state"] == "running" && p["createdAt"].as_str().and_then(dates::parse_iso).map(|t| dates::now_ms() - t > stale).unwrap_or(false) {
        p["state"] = json!("failed");
        p["error"] = json!("Stopped without finishing (the app was probably closed while it ran).");
    }
    Some(p)
}

/// Newest first.
pub fn list_pitches(root: &Path) -> Vec<Value> {
    let mut files: Vec<String> = std::fs::read_dir(root.join(".data").join("pitches")).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with(".json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.truncate(120);
    files.iter().filter_map(|f| get_pitch(root, f.trim_end_matches(".json"))).collect()
}

// ---- components/IdeaCard.tsx ----

/// A 1–10 score as ten blocks.
pub fn score_bar(label: &str, score: f64, why: Option<&str>) -> Markup {
    html! {
        div.gi-score {
            div.gi-score-head { span.tile-label { (label) } b.num { (js_num(score)) span.muted { "/10" } } }
            div.gi-blocks role="img" aria-label=(format!("{}: {} out of 10", label, js_num(score))) {
                @for i in 0..10 { @if (i as f64) < score { i.on {} } @else { i {} } }
            }
            @if let Some(w) = why.filter(|w| !w.is_empty()) { p.gi-score-why { (w) } }
        }
    }
}

fn fit(f: &str) -> (&'static str, &'static str) {
    match f {
        "fits" => ("Fits solo", "v-build"),
        "tight" => ("Tight for solo", "v-careful"),
        _ => ("A stretch solo", "v-avoid"),
    }
}

/// "8–12" → (8, 12); "10" → (10, 10).
fn month_range(s: &str) -> Option<(f64, f64)> {
    let mut nums = vec![];
    let mut cur = String::new();
    let b: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < b.len() {
        if b[i].is_ascii_digit() {
            cur.push(b[i]);
            if i + 2 <= b.len() - 1 && b[i + 1] == '.' && b[i + 2].is_ascii_digit() && !cur.contains('.') {
                cur.push('.');
                i += 1;
            }
        } else if !cur.is_empty() {
            nums.push(cur.clone());
            cur.clear();
        }
        i += 1;
    }
    if !cur.is_empty() {
        nums.push(cur);
    }
    let n: Vec<f64> = nums.iter().filter_map(|x| x.parse::<f64>().ok()).filter(|x| *x > 0.0 && *x <= 60.0).collect();
    if n.is_empty() {
        return None;
    }
    Some((n.iter().cloned().fold(f64::INFINITY, f64::min), n.iter().cloned().fold(f64::NEG_INFINITY, f64::max)))
}

fn scope_bar(scope: &Value) -> Markup {
    let months = s(scope, "months");
    let r = month_range(months);
    let (label, cls) = fit(s(scope, "fit"));
    let x = |m: f64| format!("{}%", js_num((m.min(SCOPE_MAX) / SCOPE_MAX) * 100.0));
    html! {
        div.gi-scope {
            div.gi-score-head { span.tile-label { "Solo build time" } span class=(format!("vpill {}", cls)) { (label) } }
            @if let Some((a, b)) = r {
                div.gi-scope-track role="img" aria-label=(format!("About {} months for one person", months)) {
                    @for m in [6.0, 12.0, 18.0] { span.gi-scope-tick style=(format!("left:{}", x(m))) aria-hidden="true" {} }
                    span class=(format!("gi-scope-band {}", cls)) style=(format!("left:{};width:max(8px, calc({} - {}))", x(a), x(b), x(a))) {}
                }
                div.gi-scope-scale aria-hidden="true" { span { "0" } span { "6" } span { "12" } span { "18" } span { "24 mo" } }
                p.gi-score-why { b.num { (months) " months" } " for one person in Unreal." }
            } @else {
                p.gi-score-why { (months) }
            }
        }
    }
}

fn level(l: &str) -> (&'static str, &'static str) {
    match l {
        "strong" => ("Strong", "v-build"),
        "good" => ("Good", "v-consider"),
        _ => ("Weak", "v-careful"),
    }
}

/// components/ChinaFit.tsx: the "China" box with a strong / good / weak pill.
pub fn china_fit(fit_level: &str, cls: &str, body: Markup) -> Markup {
    let (label, pill) = level(fit_level);
    html! {
        section class=(cls) {
            h3.glance-h { "China " span class=(format!("vpill {}", pill)) { (label) " fit" } a.small-note href="/china" { "China page →" } }
            (body)
        }
    }
}

const THUMB: &str = "M2 7h2.5v7H2zM6 14V7l3-5c1 0 1.8.8 1.6 1.8L10 6.5h3.4c.9 0 1.5.8 1.3 1.7l-1.1 4.7c-.2.7-.8 1.1-1.5 1.1z";

/// components/IdeaParts.tsx IdeaReact (ui/desk.js saves it).
fn idea_react(id: &str, index: usize, initial: &Value) -> Markup {
    let reaction = initial["reaction"].as_str().filter(|r| *r == "up" || *r == "down");
    let why = initial["why"].as_str().unwrap_or("");
    let cfg = json!({ "id": id, "index": index, "reaction": reaction, "why": why }).to_string();
    html! {
        div class=(format!("gi-react{}", reaction.map(|r| format!(" on-{}", r)).unwrap_or_default())) data-react=(cfg) {
            span.gi-react-q { "Worth making?" }
            button type="button" class=(if reaction == Some("up") { "chip gi-up picked" } else { "chip gi-up" }) aria-pressed=(if reaction == Some("up") { "true" } else { "false" }) {
                svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" { path d=(THUMB) fill="currentColor" {} } " I like it"
            }
            button type="button" class=(if reaction == Some("down") { "chip gi-down picked" } else { "chip gi-down" }) aria-pressed=(if reaction == Some("down") { "true" } else { "false" }) {
                svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" style="transform:rotate(180deg)" { path d=(THUMB) fill="currentColor" {} } " Not for me"
            }
            @if let Some(r) = reaction {
                form.gi-why {
                    label.sr-only for=(format!("why-{}-{}", id, index)) { "Why" }
                    input id=(format!("why-{}-{}", id, index)) maxlength="300" value=(why) placeholder=(if r == "up" { "What do you like about it? (optional, steers the next ideas)" } else { "What puts you off? (optional, steers the next ideas)" });
                    button.chip type="submit" disabled { (if why.trim().is_empty() { "Save" } else { "Saved" }) }
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn idea_card(pitch: &Value, index: usize, idea: &Value, eyebrow: &str, comp: Option<&Comparables>, board_verdict: Option<Verdict>, based_on_title: Option<String>) -> Markup {
    let sources = &pitch["result"]["sources"];
    let pid = s(pitch, "id");
    let base = &idea["base"];
    html! {
        article.panel.gi-card id=(format!("idea-{}", index + 1)) {
            p.eyebrow { (eyebrow) }
            h2.gi-title { (s(idea, "title")) }
            p.gi-hook { (s(idea, "hook")) }
            div.gi-base {
                span.muted.small { "Stands on" }
                @if let Some(v) = board_verdict {
                    a href="/#board" class=(format!("vpill v-{}", v.id())) title=(format!("On today's board as {}", v.id())) { (s(base, "category")) }
                } @else {
                    span.tag { (s(base, "category")) }
                }
                @for t in arr(&base["tags"]) { span.tag { (t.as_str().unwrap_or("")) } }
                @if let (Some(t), Some(b)) = (based_on_title, idea["basedOn"].as_str()) {
                    a.small-note href=(format!("/ideas?id={}", b)) { "Developed from the idea of the day “" (t) "”" }
                }
            }
            div.gi-grid {
                div.gi-main {
                    p.gi-pitch { (s(idea, "pitch")) }
                    div.gi-twist { span.tile-label { "The twist" } p { (s(idea, "twist")) } }
                    @if !arr(&idea["loop"]).is_empty() {
                        div {
                            span.tile-label { "Core loop" }
                            ol.gi-loop {
                                @for (i, st) in arr(&idea["loop"]).iter().enumerate() { li { span.gi-loop-n.num { (i + 1) } (st.as_str().unwrap_or("")) } }
                                li.gi-loop-back aria-label="and repeat" { "↺" }
                            }
                        }
                    }
                    @if !s(idea, "moment").is_empty() { p.gi-moment { span.tile-label { "The 5-second clip" } " " (s(idea, "moment")) } }
                }
                aside.gi-side {
                    (score_bar("Originality", idea["originality"]["score"].as_f64().unwrap_or(0.0), idea["originality"]["why"].as_str()))
                    (score_bar("Chance of success", idea["success"]["score"].as_f64().unwrap_or(0.0), idea["success"]["why"].as_str()))
                    (scope_bar(&idea["scope"]))
                    dl.gi-facts {
                        @if !s(idea, "price").is_empty() { dt { "Price" } dd.num { (s(idea, "price")) } }
                        @if !s(idea, "audience").is_empty() { dt { "Who buys it" } dd { (s(idea, "audience")) } }
                        @if !s(&idea["scope"], "unreal").is_empty() { dt { "In Unreal" } dd { (s(&idea["scope"], "unreal")) } }
                        @if !s(&idea["scope"], "cut").is_empty() { dt { "Cut first" } dd { (s(&idea["scope"], "cut")) } }
                    }
                }
            }
            @if !arr(&idea["why"]).is_empty() {
                section.gi-sec {
                    h3.glance-h { "Why it could work" }
                    ul.findings.gi-why-list {
                        @for w in arr(&idea["why"]) {
                            li {
                                span class=(format!("kind kind-{}", s(w, "kind"))) { (if w["kind"] == "data" { "Data" } else { "Opinion" }) }
                                span { (s(w, "point")) " " (cites(&w["sources"], sources)) }
                            }
                        }
                    }
                }
            }
            div.grid-2.gi-two {
                section.gi-sec {
                    h3.glance-h { "Nearest games, and how this differs" }
                    @if !arr(&idea["originality"]["nearest"]).is_empty() {
                        ul.gi-nearest {
                            @for n in arr(&idea["originality"]["nearest"]) {
                                li {
                                    b { @match n["appid"].as_i64().filter(|a| *a != 0) { Some(a) => a href=(steamdb_app(a)) target="_blank" rel="noreferrer" title="Open on SteamDB" { (s(n, "name")) }, None => (s(n, "name")) } }
                                    span { (s(n, "differs")) }
                                }
                            }
                        }
                    } @else {
                        p.muted { "No close match found." }
                    }
                }
                @if let Some(c) = comp {
                    (measured_comparables(c, board_verdict.unwrap_or(Verdict::Consider)))
                } @else {
                    section.gi-sec { h3.glance-h { "Closest new indie releases on Steam" } p.muted.small { "Not enough saved store data with these tags yet." } }
                }
            }
            div.grid-2.gi-two {
                section.gi-sec {
                    h3.glance-h { "Left to you" }
                    @if !arr(&idea["open"]).is_empty() { ul.gi-open { @for o in arr(&idea["open"]) { li { (o.as_str().unwrap_or("")) } } } }
                    @if !arr(&idea["directions"]).is_empty() {
                        div.gi-dirs {
                            @for (i, d) in arr(&idea["directions"]).iter().enumerate() {
                                div.gi-dir { span.gi-dir-n.num { (char::from(b'A' + i as u8)) } div { b { (s(d, "name")) } p { (s(d, "sketch")) } } }
                            }
                        }
                    }
                }
                section.gi-sec {
                    @if !s(idea, "prototype").is_empty() { h3.glance-h { "Prototype first (2 weeks)" } p { (s(idea, "prototype")) } }
                    @if !arr(&idea["risks"]).is_empty() { h3.glance-h { "Risks" } ul.gi-risks { @for r in arr(&idea["risks"]) { li { (r.as_str().unwrap_or("")) } } } }
                }
            }
            @if idea["china"].is_object() {
                (china_fit(s(&idea["china"], "fit"), "gi-china", html! {
                    p { (s(&idea["china"], "note")) }
                    @if !s(&idea["china"], "blend").is_empty() { p { b { "For both audiences:" } " " (s(&idea["china"], "blend")) } }
                }))
            }
            footer.gi-foot {
                (idea_react(pid, index, &pitch["feedback"][index.to_string()]))
                a.nav-link href=(format!("/idea?pitch={}.{}#form", pid, index)) { "Check this idea →" }
            }
        }
    }
}

// ---- components/IdeaMap.tsx ----

struct MapPoint {
    href: String,
    title: String,
    o: f64,
    s: f64,
    reaction: Option<String>,
    current: bool,
}

fn idea_map(points: &[MapPoint]) -> Markup {
    const W: f64 = 340.0;
    const H: f64 = 250.0;
    let (pl, pr, pt, pb) = (34.0, 12.0, 12.0, 34.0);
    let x = |v: f64| pl + ((v - 0.5) / 10.0) * (W - pl - pr);
    let y = |v: f64| H - pb - ((v - 0.5) / 10.0) * (H - pt - pb);
    let mut seen: Vec<(String, usize)> = vec![];
    let mut placed: Vec<(&MapPoint, f64, f64)> = points
        .iter()
        .map(|p| {
            let k = format!("{}:{}", js_num(p.o), js_num(p.s));
            let n = match seen.iter_mut().find(|e| e.0 == k) {
                Some(e) => {
                    e.1 += 1;
                    e.1 - 1
                }
                None => {
                    seen.push((k, 1));
                    0
                }
            };
            let a = n as f64 * 2.4;
            let r = if n > 0 { 6.0 + n as f64 * 1.2 } else { 0.0 };
            (p, x(p.o) + a.cos() * r, y(p.s) + a.sin() * r)
        })
        .collect();
    placed.sort_by_key(|p| p.0.current);
    let liked = points.iter().filter(|p| p.reaction.as_deref() == Some("up")).count();
    let disliked = points.iter().filter(|p| p.reaction.as_deref() == Some("down")).count();
    html! {
        figure.gi-map {
            svg viewBox=(format!("0 0 {} {}", W, H)) role="img" aria-label=(format!("{} ideas by originality and chance of success; {} liked, {} not for you", points.len(), liked, disliked)) {
                rect.gi-map-target x=(x(6.5)) y=(y(10.5)) width=(x(10.5) - x(6.5)) height=(y(6.5) - y(10.5)) {}
                text.gi-map-target-label x=(x(10.5) - 4.0) y=(y(10.5) + 12.0) text-anchor="end" { "Original and likely" }
                @for v in [1.0, 4.0, 7.0, 10.0] {
                    g {
                        line.gi-map-grid x1=(x(v)) x2=(x(v)) y1=(y(0.5)) y2=(y(10.5)) {}
                        line.gi-map-grid x1=(x(0.5)) x2=(x(10.5)) y1=(y(v)) y2=(y(v)) {}
                        text.gi-map-tick x=(x(v)) y=(H - pb + 14.0) text-anchor="middle" { (v) }
                        text.gi-map-tick x=(pl - 8.0) y=(y(v) + 4.0) text-anchor="end" { (v) }
                    }
                }
                text.gi-map-axis x=((x(0.5) + x(10.5)) / 2.0) y=(H - 4.0) text-anchor="middle" { "Originality →" }
                text.gi-map-axis transform=(format!("translate(11 {}) rotate(-90)", (y(0.5) + y(10.5)) / 2.0)) text-anchor="middle" { "Chance of success →" }
                @for (p, cx, cy) in &placed {
                    a href=(p.href) aria-label=(p.title) {
                        title { (format!("{}: originality {}, success {}{}", p.title, js_num(p.o), js_num(p.s), match p.reaction.as_deref() { Some("up") => ", liked", Some("down") => ", not for you", _ => "" })) }
                        @if p.current { circle.gi-map-ring cx=(cx) cy=(cy) r="9" {} }
                        circle class=(format!("gi-map-dot {}", p.reaction.as_deref().unwrap_or("none"))) cx=(cx) cy=(cy) r="5" {}
                    }
                }
            }
            figcaption.lp-key {
                span { i.gi-key.up {} " Liked" }
                span { i.gi-key.down {} " Not for you" }
                span { i.gi-key.none {} " Not rated" }
                span { i.gi-key.ring {} " On this page" }
            }
        }
    }
}

// ---- The page ----

fn switch(view: &str) -> Markup {
    html! {
        nav.rs-switch aria-label="Idea view" {
            @if view == "daily" { a.on href="/ideas?view=daily" aria-current="page" { "Idea of the day" } } @else { a href="/ideas?view=daily" { "Idea of the day" } }
            @if view == "weekly" { a.on href="/ideas?view=weekly" aria-current="page" { "Ideas of the week" } } @else { a href="/ideas?view=weekly" { "Ideas of the week" } }
        }
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let all = list_pitches(root);
    let state = desk_state();
    let report = store.latest();
    let requested = super::text::query_get(query, "id").and_then(|id| get_pitch(root, &id));
    let view = match requested.as_ref().and_then(|p| p["kind"].as_str()) {
        Some(k) => k.to_string(),
        None => if super::text::query_get(query, "view").as_deref() == Some("weekly") { "weekly".into() } else { "daily".into() },
    };
    let list: Vec<&Value> = all.iter().filter(|p| p["kind"] == view.as_str()).collect();
    let shown: Option<Value> = requested.clone().or_else(|| list.iter().find(|p| p["state"] == "done").map(|p| (*p).clone())).or_else(|| list.first().map(|p| (*p).clone()));
    let at = shown.as_ref().and_then(|sh| list.iter().position(|p| p["id"] == sh["id"]));
    let older = at.and_then(|i| list.get(i + 1)).copied();
    let newer = at.filter(|i| *i > 0).and_then(|i| list.get(i - 1)).copied();
    let running = all.iter().find(|p| p["state"] == "running");
    let running_here = list.iter().find(|p| p["state"] == "running").copied();
    let disabled_reason = state.disabled_reason();

    let today = dates::pacific_day(dates::now_ms());
    let today_id = format!("{}_daily", today);
    let todays = all.iter().find(|p| p["id"] == today_id.as_str());
    let report_today = report.as_ref().map(|r| r.origin != "seed" && day_of(&r.generated_at) == today).unwrap_or(false);
    let mut week_target: Option<(String, usize, bool)> = None;
    if view == "weekly" {
        let tw = this_week();
        for week in [tw.clone(), dates::add_days(&tw, -7)] {
            if all.iter().any(|p| p["id"] == format!("{}_weekly", week).as_str() && p["state"] != "failed") {
                continue;
            }
            let days = get_week(store, &week).days.len();
            if days < MIN_DAYS && week != tw {
                continue;
            }
            let reviewed = get_review(root, &week).map(|r| r["state"] == "done").unwrap_or(false);
            week_target = Some((week, days, reviewed));
            break;
        }
    }

    let verdict_of = |name: &str| -> Option<Verdict> { report.as_ref().and_then(|r| r.categories.iter().find(|c| lower_trim(&c.name) == lower_trim(name)).map(|c| c.verdict)) };
    let shown_done = shown.as_ref().filter(|p| p["state"] == "done" && p["result"].is_object());
    let ideas: Vec<&Value> = shown_done.map(|p| arr(&p["result"]["ideas"])).unwrap_or_default();
    let comps: Vec<Option<Comparables>> = match shown_done {
        Some(p) if !ideas.is_empty() => {
            let as_of = p["finishedAt"].as_str().or(p["createdAt"].as_str()).and_then(dates::parse_iso).unwrap_or(0);
            let pool = load_pool(store, as_of);
            ideas
                .iter()
                .map(|i| {
                    let tags: Option<Vec<String>> = i["base"]["tags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect());
                    comparables(&pool, &tags, None, &format!("{} {}", s(i, "hook"), s(i, "pitch")))
                })
                .collect()
        }
        _ => vec![],
    };
    let title_of = |id: Option<&str>| -> Option<String> { id.and_then(|id| all.iter().find(|p| p["id"] == id)).and_then(|p| p["result"]["ideas"][0]["title"].as_str().map(String::from)) };

    let done: Vec<&Value> = all.iter().filter(|p| p["state"] == "done" && p["result"].is_object()).collect();
    let points: Vec<MapPoint> = done
        .iter()
        .flat_map(|p| {
            let pid = s(p, "id").to_string();
            let current = shown.as_ref().map(|sh| sh["id"] == p["id"]).unwrap_or(false);
            arr(&p["result"]["ideas"])
                .into_iter()
                .enumerate()
                .map(move |(n, i)| MapPoint {
                    href: format!("/ideas?id={}#idea-{}", pid, n + 1),
                    title: s(i, "title").to_string(),
                    o: i["originality"]["score"].as_f64().unwrap_or(0.0),
                    s: i["success"]["score"].as_f64().unwrap_or(0.0),
                    reaction: p["feedback"][n.to_string()]["reaction"].as_str().map(String::from),
                    current,
                })
                .collect::<Vec<_>>()
        })
        .collect();
    let rated = points.iter().filter(|p| p.reaction.is_some()).count();
    let busy_note = |d: &Option<String>| d.clone().or_else(|| running.map(|_| "Ideas are being written.".to_string()));

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Game ideas" } p.muted { "Original game ideas for a solo Unreal developer, built on what's working on Steam, with room left for you." } }
                }
                (switch(&view))
            }
            @if view == "daily" && todays.map(|t| t["state"] == "failed").unwrap_or(true) {
                section.panel.gi-status {
                    h2 { "Today's idea" }
                    @if let Some(t) = todays.filter(|t| t["state"] == "failed") { p.banner.warn { b { "Today's idea didn't finish." } " " (s(t, "error")) } }
                    p.muted {
                        (if report_today { "Today's report is in, but its idea hasn't been written. You can write it now." } else { "The idea of the day is written right after the daily report (6 AM, or when the app catches up). You can also write one now from the latest report." })
                    }
                    (runner(Runner { job: "pitch", start_url: "/api/ideas", start_body: json!({ "kind": "daily" }), poll_url: format!("/api/ideas?id={}", today_id), poll_key: "pitch", running: false, label: if todays.is_some() { "Try again" } else { "Write today's idea" }, note: "About 5–10 minutes on your Claude subscription. You can leave this page.", passcode: state.passcode, passcode_prompt: "Passcode:", disabled_reason: busy_note(&disabled_reason), verb: "Writing" }))
                }
            }
            @if let Some((week, days, reviewed)) = week_target.as_ref().filter(|_| view == "weekly") {
                section.panel.gi-status {
                    h2 { "Ideas for the week of " (day(week, true)) }
                    p.muted {
                        (format!("{} deeply researched ideas are written after the weekly review: the week's best idea of the day developed further, two built on the week's strongest movement and one bolder long shot. ", WEEKLY_IDEAS))
                        (if *reviewed { "This week's review is done; its ideas can be written now.".to_string() } else if *days >= MIN_DAYS { format!("The review is written automatically once all 7 daily reports are in ({} so far); you can write the ideas now from what there is.", days) } else { format!("The week has {} of the {} daily reports needed.", days, MIN_DAYS) })
                    }
                    @if *days >= MIN_DAYS {
                        (runner(Runner { job: "pitch", start_url: "/api/ideas", start_body: json!({ "kind": "weekly", "week": week }), poll_url: format!("/api/ideas?id={}_weekly", week), poll_key: "pitch", running: false, label: "Write this week's ideas", note: "A deep run: about 20–30 minutes on your Claude subscription. You can leave this page.", passcode: state.passcode, passcode_prompt: "Passcode:", disabled_reason: busy_note(&disabled_reason), verb: "Writing" }))
                    }
                }
            }
            @if let Some(sh) = &shown {
                div.wk-bar {
                    div.wk-picker {
                        @if let Some(o) = older { a.chip href=(format!("/ideas?id={}", s(o, "id"))) aria-label="Older" { "‹" } } @else { span.chip aria-disabled="true" { "‹" } }
                        b.gi-when { (when(sh)) }
                        @if let Some(n) = newer { a.chip href=(format!("/ideas?id={}", s(n, "id"))) aria-label="Newer" { "›" } } @else { span.chip aria-disabled="true" { "›" } }
                    }
                    span.muted.small-note {
                        @if sh["kind"] == "weekly" { (format!("{} – {} · ", day(s(sh, "date"), false), day(&dates::add_days(s(sh, "date"), 6), true))) }
                        (format!("{} {} so far", list.len(), if view == "daily" { "ideas of the day" } else { "weekly sets" }))
                    }
                }
            }
            @if let Some(rh) = running_here {
                section.panel.gi-status {
                    h2 { (if rh["kind"] == "daily" { "Today's idea".to_string() } else { format!("Ideas for the week of {}", day(s(rh, "date"), true)) }) }
                    (runner(Runner { job: "pitch", start_url: "/api/ideas", start_body: if rh["kind"] == "weekly" { json!({ "kind": "weekly", "week": s(rh, "date") }) } else { json!({ "kind": "daily" }) }, poll_url: format!("/api/ideas?id={}", s(rh, "id")), poll_key: "pitch", running: true, label: "", note: if rh["kind"] == "daily" { "Researching it and checking it's original: about 5–10 minutes." } else { "A deep run: about 20–30 minutes. You can leave this page." }, passcode: state.passcode, passcode_prompt: "Passcode:", disabled_reason: None, verb: "Writing" }))
                }
            }
            @if let Some(sh) = shown.as_ref().filter(|sh| sh["state"] == "failed" && todays.map(|t| t["id"] != sh["id"]).unwrap_or(true)) {
                p.banner.warn { b { "These ideas didn't finish." } " " (s(sh, "error")) }
            }
            @if shown.is_none() && view == "weekly" && week_target.is_none() { p.muted { "No ideas of the week yet." } }
            @if let Some(sh) = shown_done {
                @if sh["kind"] == "weekly" {
                    section.panel.lp-hero.gi-week {
                        p.eyebrow { "Ideas of the week" }
                        @if !s(&sh["result"], "theme").is_empty() { p.headline { (s(&sh["result"], "theme")) } }
                        ol.gi-overview {
                            @for (n, i) in ideas.iter().enumerate() {
                                li {
                                    a.gi-ov-link href=(format!("#idea-{}", n + 1)) {
                                        span.gi-ov-n.num { (n + 1) }
                                        span.gi-ov-text { b { (s(i, "title")) } span.muted { (s(i, "hook")) } }
                                    }
                                    div.gi-ov-scores {
                                        (score_bar("Originality", i["originality"]["score"].as_f64().unwrap_or(0.0), None))
                                        (score_bar("Success", i["success"]["score"].as_f64().unwrap_or(0.0), None))
                                    }
                                }
                            }
                        }
                    }
                }
                @for (n, idea) in ideas.iter().enumerate() {
                    @let eyebrow = if sh["kind"] == "daily" { format!("Idea of the day · {}", day(s(sh, "date"), false)) } else { format!("Idea {} of {}{}", n + 1, ideas.len(), if idea["basedOn"].as_str().map(|b| !b.is_empty()).unwrap_or(false) { " · developed further" } else if n == ideas.len() - 1 && ideas.len() >= WEEKLY_IDEAS { " · the long shot" } else { "" }) };
                    (idea_card(sh, n, idea, &eyebrow, comps.get(n).and_then(|c| c.as_ref()), verdict_of(s(&idea["base"], "category")), title_of(idea["basedOn"].as_str())))
                }
            }
            @if !points.is_empty() {
                div.grid-2.lp-two {
                    section.panel id="map" {
                        h2 { "Every idea so far" }
                        p.muted.small {
                            "Where each idea landed on the two scores. "
                            @if rated > 0 { (format!("You've rated {} of {}; ", rated, points.len())) }
                            "your 👍 and 👎 (and why) steer the next ideas, so rating them is how they get better."
                        }
                        (idea_map(&points))
                    }
                    section.panel id="history" {
                        h2 { "Past ideas" }
                        ul.gi-history {
                            @for p in done.iter().take(30) {
                                @for (n, i) in arr(&p["result"]["ideas"]).iter().enumerate() {
                                    @let r = p["feedback"][n.to_string()]["reaction"].as_str();
                                    li class=[shown.as_ref().filter(|sh| sh["id"] == p["id"]).map(|_| "on")] {
                                        span class=(format!("gi-h-mark {}", r.unwrap_or("none"))) aria-label=(match r { Some("up") => "Liked", Some("down") => "Not for you", _ => "Not rated" }) { (match r { Some("up") => "▲", Some("down") => "▼", _ => "·" }) }
                                        div {
                                            a href=(format!("/ideas?id={}#idea-{}", s(p, "id"), n + 1)) { (s(i, "title")) }
                                            span.muted.small { " " (if p["kind"] == "daily" { day(s(p, "date"), false) } else { format!("Week of {}", day(s(p, "date"), false)) }) " · " (s(&i["base"], "category")) }
                                        }
                                        span.num.gi-h-scores title="Originality / chance of success" { (js_num(i["originality"]["score"].as_f64().unwrap_or(0.0))) "·" (js_num(i["success"]["score"].as_f64().unwrap_or(0.0))) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            @if let Some(sh) = shown_done.filter(|sh| sh["result"]["sources"].as_array().map(|a| !a.is_empty()).unwrap_or(false)) {
                section.panel id="sources" { h2 { "Sources" } (sources_list(&sh["result"]["sources"])) }
            }
        }
    };
    page("Game ideas · Steam Trend Desk", &["idea", "launch", "weekly", "ideas", "china"], main)
}
