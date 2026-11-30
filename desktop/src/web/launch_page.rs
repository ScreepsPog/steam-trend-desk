//! "Launch plan" (/launch), drawn by the desktop app (port of app/launch/page.tsx with
//! components/LaunchForm.tsx; same markup and styles). Plans are written by Next.js (lib/launch.ts, on the
//! subscription); this page reads .data/plans/. ui/desk.js draws the timeline and wishlist charts at the
//! page's width and the plan board (components/PlanBoard.tsx: progress, the plan at a glance, the
//! schedule with tick boxes, checklists), and drives the form.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::path::Path;

use super::dates::{self, fmt_date, local_parts, local_today, now_ms, parse_iso, relative};
use super::idea_page::{get_idea, idea_title, list_ideas};
use super::layout::page;
use super::measured::{comparables, load_pool, measured_comparables};
use super::parts::{desk_state, host_of};
use super::report_parts::{arr, s};
use super::reports::{Store, Verdict};
use super::text::{fmt_int, js_num, js_round, query_get};

const STALE_MS: i64 = 22 * 60_000;
const DAY: i64 = dates::DAY_MS;

const STAGES: [(&str, &str); 6] = [
    ("idea", "Idea / paper design"),
    ("prototype", "Prototype"),
    ("vertical-slice", "Vertical slice"),
    ("production", "Full production"),
    ("content-complete", "Content complete / polishing"),
    ("early-access", "Out in Early Access"),
];
const STEAM_PAGE: [(&str, &str); 3] = [("none", "Not yet"), ("draft", "Being made"), ("live", "Live (coming soon)")];
const DEMO: [(&str, &str); 4] = [("none", "No demo"), ("planned", "Planned"), ("ready", "Ready, not public"), ("public", "Public demo")];
const GRANULARITY: [(&str, &str); 3] = [("overview", "Big picture: phases and monthly milestones"), ("weekly", "Week by week"), ("daily", "Day by day")];
const STREAMS: [(&str, &str); 6] = [
    ("steam-page", "Steam page & assets"),
    ("demo-events", "Demo, Next Fest & events"),
    ("community", "Community & social"),
    ("creators", "Creators & press"),
    ("launch", "Launch"),
    ("build", "Game & build"),
];
const FOCUS: [(&str, &str); 8] = [
    ("steam-page", "Steam page, capsule & trailer"),
    ("demo", "Demo & Next Fest"),
    ("festivals", "Festivals & showcases"),
    ("creators", "Streamers & YouTubers"),
    ("social", "Social media & community"),
    ("press", "Press"),
    ("launch", "Launch week & discounts"),
    ("budget", "Little or no budget"),
];
fn label_of(table: &[(&str, &'static str)], k: &str) -> &'static str {
    table.iter().find(|x| x.0 == k).map(|x| x.1).unwrap_or("")
}
fn spans(g: &str) -> Vec<(i64, &'static str)> {
    match g {
        "overview" => vec![(91, "3 months"), (182, "6 months"), (365, "12 months"), (548, "18 months"), (730, "24 months")],
        "daily" => vec![(14, "2 weeks"), (28, "4 weeks"), (42, "6 weeks"), (56, "8 weeks"), (84, "12 weeks"), (112, "16 weeks")],
        _ => vec![(28, "4 weeks"), (56, "8 weeks"), (84, "12 weeks"), (182, "6 months"), (365, "12 months")],
    }
}
fn detail_hint(g: &str) -> &'static str {
    match g {
        "overview" => "Phases and a few milestones a month. Good for seeing the whole road to launch.",
        "daily" => "Small steps for every working day. Good for the next sprint, such as the run-up to Next Fest.",
        _ => "A handful of steps for every week. Good for the next few months.",
    }
}
fn hook(v: &str) -> (&'static str, &'static str) {
    match v {
        "strong" => ("Strong", "v-build"),
        "needs-work" => ("Needs work", "v-careful"),
        _ => ("Unclear", "v-avoid"),
    }
}

fn valid_id(id: &str) -> bool {
    id.ends_with("_plan") && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// lib/launch.ts getPlan (with the stale check).
pub fn get_plan(root: &Path, id: &str) -> Option<Value> {
    if !valid_id(id) {
        return None;
    }
    let mut p: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".data").join("plans").join(format!("{}.json", id))).ok()?).ok()?;
    if !p.is_object() {
        return None;
    }
    if p["state"] == "running" && p["createdAt"].as_str().and_then(parse_iso).map(|t| now_ms() - t > STALE_MS).unwrap_or(false) {
        p["state"] = json!("failed");
        p["error"] = json!("The plan stopped without finishing (the app was probably closed while it ran).");
    }
    Some(p)
}

pub fn list_plans(root: &Path) -> Vec<Value> {
    let mut files: Vec<String> = std::fs::read_dir(root.join(".data").join("plans")).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with("_plan.json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.truncate(100);
    files.iter().filter_map(|f| get_plan(root, f.trim_end_matches(".json"))).collect()
}

/// lib/launch.ts planTitle.
fn plan_title(p: &Value, max: usize) -> String {
    if let Some(n) = p["name"].as_str().filter(|n| !n.is_empty()) {
        return n.to_string();
    }
    let t = s(&p["input"], "pitch");
    if t.chars().count() > max {
        format!("{}…", t.chars().take(max - 3).collect::<String>())
    } else {
        t.to_string()
    }
}

/// "Nov 16" or "Nov 16, 2026" of a YYYY-MM-DD day (read in UTC, as the page does).
fn day(d: &str, year: bool) -> String {
    let Some(ms) = parse_iso(d) else { return "Invalid Date".into() };
    let (y, m, dd) = dates::civil_from_days(ms.div_euclid(DAY));
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    if year {
        format!("{} {}, {}", M[(m - 1) as usize], dd, y)
    } else {
        format!("{} {}", M[(m - 1) as usize], dd)
    }
}
fn add_days(d: &str, n: i64) -> String {
    dates::iso(parse_iso(d).unwrap_or(0) + n * DAY)[..10].to_string()
}

fn cites(ids: &Value, sources: &Value) -> Markup {
    let ids: Vec<i64> = ids.as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
    html! {
        @if !ids.is_empty() {
            span.cites { @for n in &ids { a href=[sources[*n as usize]["url"].as_str()] target="_blank" rel="noreferrer" class="cite" title=[sources[*n as usize]["title"].as_str()] { (n + 1) } } }
        }
    }
}

// ---- components/LaunchForm.tsx (ui/desk.js `data-lp-form` drives it) ----

fn text_field(id: &str, label: &str, v: &Value, key: &str, placeholder: &str, max: usize) -> Markup {
    html! { label.field { span { (label) } input id=(id) data-field=(key) value=(s(v, key)) maxlength=(max) placeholder=(placeholder); } }
}
fn select_field(id: &str, label: &str, v: &Value, key: &str, options: &[(&str, &str)]) -> Markup {
    html! {
        label.field { span { (label) } select id=(id) data-field=(key) { @for (k, l) in options { option value=(k) selected[s(v, key) == *k] { (l) } } } }
    }
}

/// "Runs to Feb 8, 2027." on the PC's own clock (as the form computes it).
fn end_day(start: &str, span: i64) -> String {
    let Some(t) = parse_iso(if start.is_empty() { "x" } else { start }).or_else(|| parse_iso(&local_today())) else { return String::new() };
    let (y, m, d, ..) = local_parts(t + span * DAY);
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    format!("{} {}, {}", M[(m - 1) as usize], d, y)
}

fn launch_form(ideas: &[Value], values: &Value, name: &str, from: Option<&str>, prefill: bool, running_id: Option<&str>, passcode: bool, disabled_reason: Option<&str>) -> Markup {
    let busy = running_id.is_some();
    let g = s(values, "granularity");
    let span = values["spanDays"].as_i64().unwrap_or(84);
    let focus: Vec<&str> = values["focus"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
    let options: Vec<Value> = ideas.iter().map(|c| json!({ "id": c["id"], "title": idea_title(c, 70), "pitch": c["input"]["pitch"], "genre": c["input"]["genre"], "team": c["input"]["team"], "price": if s(&c["result"]["pricing"], "suggested").is_empty() { c["input"]["price"].clone() } else { c["result"]["pricing"]["suggested"].clone() } })).collect();
    let cfg = json!({ "running": running_id, "passcode": passcode, "prefill": prefill, "from": from, "disabled": disabled_reason, "ideas": options, "spans": { "overview": spans("overview"), "weekly": spans("weekly"), "daily": spans("daily") } });
    let note = disabled_reason.map(String::from).unwrap_or_else(|| if busy { "You can leave this page; you'll get a notification when it's ready.".into() } else { String::new() });
    html! {
        form.panel.idea-form.lp-form id="form" data-lp-form=(cfg.to_string()) {
            h2 { (if from.is_some() { "Refresh this plan" } else { "Make a launch plan" }) }
            p.muted.small { "A marketing plan for getting this game onto Steam, built on How To Market A Game's advice (cited), the latest report and real comparable games. Runs on your Claude subscription and takes about 5–15 minutes, longer for day-by-day plans." }
            @if from.is_some() {
                p.banner.small-banner { "Prefilled from your plan. Update what changed (wishlists, demo, dates); the new plan says what's different and keeps the steps you ticked. " a href="/launch" { "Start blank instead" } }
            }
            fieldset.lp-group disabled[busy] {
                legend { "The game" }
                @if !ideas.is_empty() {
                    label.field {
                        span { "Start from an idea check" }
                        select id="lp-idea" data-field="ideaId" {
                            option value="" selected[s(values, "ideaId").is_empty()] { "None, I'll describe it" }
                            @for i in &options { option value=(s(i, "id")) selected[s(values, "ideaId") == s(i, "id")] { (s(i, "title")) } }
                        }
                    }
                }
                label.field { span { "Plan name (optional)" } input id="lp-name" data-field="name" value=(name) maxlength="80" placeholder="e.g. Haunted repair shop"; }
                label.field.wide { span { "The game" } textarea id="lp-pitch" data-field="pitch" maxlength="2000" rows="3" required minlength="10" placeholder="What it is, who it's for and what makes it different." { (s(values, "pitch")) } }
                div.fields {
                    (text_field("lp-genre", "Genre / tags", values, "genre", "e.g. co-op horror", 200))
                    (text_field("lp-team", "Team", values, "team", "e.g. solo", 100))
                    (text_field("lp-price", "Planned price", values, "price", "e.g. $14.99", 50))
                    (text_field("lp-release", "Target release", values, "release", "e.g. spring 2027", 100))
                }
            }
            fieldset.lp-group disabled[busy] {
                legend { "Where it stands" }
                div.fields {
                    (select_field("lp-stage", "Build stage", values, "stage", &STAGES))
                    (select_field("lp-steam", "Steam page", values, "steamPage", &STEAM_PAGE))
                    (select_field("lp-demo", "Demo", values, "demo", &DEMO))
                    (text_field("lp-wl", "Wishlists now", values, "wishlists", "e.g. 850", 9))
                    (text_field("lp-followers", "Existing audience", values, "followers", "e.g. 300 on Discord", 200))
                    (text_field("lp-hours", "Marketing hours / week", values, "hoursPerWeek", "e.g. 6", 2))
                    (text_field("lp-budget", "Marketing budget", values, "budget", "e.g. $0, or $500 for a trailer", 100))
                }
            }
            fieldset.lp-group disabled[busy] {
                legend { "How detailed" }
                div.lp-detail role="radiogroup" aria-label="Plan detail" {
                    @for (k, _) in GRANULARITY {
                        label class=(if g == k { "lp-opt on" } else { "lp-opt" }) {
                            input type="radio" name="granularity" id=(format!("lp-g-{}", k)) checked[g == k];
                            b { (match k { "overview" => "Big picture", "weekly" => "Week by week", _ => "Day by day" }) }
                            span { (detail_hint(k)) }
                        }
                    }
                }
                div.fields.lp-span {
                    label.field { span { "Plan length" } select id="lp-span" { @for (days, l) in spans(g) { option value=(days) selected[days == span] { (l) } } } }
                    label.field { span { "Starting" } input id="lp-start" type="date" value=(s(values, "start")); }
                    p.muted.small.lp-ends { "Runs to " (end_day(s(values, "start"), span)) "." }
                }
                div.field {
                    span { "Focus on (optional)" }
                    div.lp-focus {
                        @for (k, l) in FOCUS {
                            label class=(if focus.contains(&k) { "chip on" } else { "chip" }) { input type="checkbox" id=(format!("lp-f-{}", k)) checked[focus.contains(&k)]; (l) }
                        }
                    }
                }
                label.field.wide { span { "Anything else (optional)" } textarea id="lp-notes" data-field="notes" maxlength="1500" rows="2" placeholder="e.g. I can't do video; I already have a publisher contact; launch must avoid December." { (s(values, "notes")) } }
            }
            div.idea-actions {
                button.update-btn type="submit" disabled[busy || disabled_reason.is_some()] title=[disabled_reason] {
                    @if busy { span.spinner aria-hidden="true" {} " Planning… 0:00" } @else if from.is_some() { "Refresh the plan" } @else { "Make the plan" }
                }
                @if busy { button.cancel-btn type="button" title="Stop this research now. Usage already spent isn't refunded." { "Cancel" } }
                p.update-note role="status" aria-live="polite" { (note) }
            }
        }
    }
}

// ---- The plan (app/launch/page.tsx Plan) ----

fn plan_view(store: &Store, plan: &Value) -> Markup {
    let id = s(plan, "id");
    if plan["state"] == "running" {
        return html! { section.panel { p.muted { "This plan is still being made. The form above shows its progress." } } };
    }
    let r = &plan["result"];
    if plan["state"] != "done" || !r.is_object() {
        return html! {
            section.panel {
                p.banner.warn { b { "This plan didn't finish." } " " (s(plan, "error")) }
                p.idea-again { a href=(format!("/launch?refresh={}#form", id)) { "Try again with the same details" } }
            }
        };
    }
    let input = &plan["input"];
    let end = add_days(s(input, "start"), input["spanDays"].as_i64().unwrap_or(0));
    let now = local_today();
    let events = arr(&r["events"]);
    let next_event = events.iter().find(|e| s(e, "date") >= now.as_str());
    let wl = arr(&r["wishlists"]);
    let goal = wl.last();
    let days_to = |d: &str| js_round((parse_iso(d).unwrap_or(0) - parse_iso(&now).unwrap_or(0)) as f64 / DAY as f64) as i64;
    let gran = label_of(&GRANULARITY, s(input, "granularity")).split(':').next().unwrap_or("").to_string();
    let (hook_label, hook_cls) = hook(s(&r["hook"], "verdict"));
    let sources = &r["sources"];
    let comps = {
        let tags: Option<Vec<String>> = input["ideaId"].as_str().and_then(|i| get_idea(store.root(), i)).and_then(|c| c["result"]["steamTags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()));
        let as_of = parse_iso(plan["finishedAt"].as_str().unwrap_or(s(plan, "createdAt"))).unwrap_or_else(now_ms);
        comparables(&load_pool(store, as_of), &tags, input["genre"].as_str(), s(input, "pitch"))
    };
    let board = json!({
        "planId": id,
        "granularity": s(input, "granularity"),
        "done": plan["done"].as_array().cloned().unwrap_or_default(),
        "result": { "schedule": r["schedule"], "phases": r["phases"], "checklists": r["checklists"], "sources": r["sources"] },
    });
    let wishlist_now = input["wishlists"].as_f64();
    html! {
        article.panel.lp-hero id="plan" {
            p.eyebrow { "Launch plan · " (gran) " · " (day(s(input, "start"), false)) " – " (day(&end, true)) }
            h2.lp-title { (plan_title(plan, 90)) }
            p.headline { (s(r, "headline")) }
            p.lp-summary { (s(r, "summary")) }
            div.tiles.lp-tiles {
                div.tile {
                    span.tile-label { "Stage" }
                    span.tile-value.tile-long { (if s(&r["stage"], "label").is_empty() { label_of(&STAGES, s(input, "stage")).to_string() } else { s(&r["stage"], "label").to_string() }) }
                    span.tile-sub { "Steam page " (label_of(&STEAM_PAGE, s(input, "steamPage")).to_lowercase()) " · " (label_of(&DEMO, s(input, "demo")).to_lowercase()) }
                }
                div.tile {
                    span.tile-label { "Hook" }
                    span class=(format!("tile-value tile-long lp-hook-v {}", hook_cls)) { (hook_label) }
                    span.tile-sub { (s(&r["hook"], "line")) }
                }
                div.tile {
                    span.tile-label { "Wishlists" }
                    span.tile-value.num {
                        (wishlist_now.map(|w| fmt_int(w as i64)).unwrap_or_else(|| "—".into()))
                        @if let Some(g) = goal { span.lp-goal { " → " (fmt_int(g["target"].as_f64().unwrap_or(0.0) as i64)) } }
                    }
                    span.tile-sub { (goal.map(|g| format!("goal by {} ({})", day(s(g, "date"), true), if s(g, "kind") == "data" { "sourced" } else { "plan's judgement" })).unwrap_or_else(|| "no goal set".into())) }
                }
                div.tile {
                    span.tile-label { "Next event" }
                    span.tile-value.tile-long { (next_event.map(|e| s(e, "name")).unwrap_or("None in the window")) }
                    span.tile-sub { (next_event.map(|e| format!("{} · in {} days{}", day(s(e, "date"), true), days_to(s(e, "date")), if s(e, "deadline").is_empty() { String::new() } else { format!(" · submit by {}", day(s(e, "deadline"), false)) })).unwrap_or_default()) }
                }
            }
            @let changed = arr(&r["changed"]);
            @if !changed.is_empty() {
                div.lp-changed { h3.glance-h { "What changed since the last plan" } ul { @for c in &changed { li { (c.as_str().unwrap_or("")) } } } }
            }
        }
        section.panel id="road" {
            h2 { "Road to launch" }
            div.tc-wrap data-lp-chart="timeline" data-lp-data=(json!({ "r": { "phases": r["phases"], "events": r["events"] }, "start": s(input, "start"), "end": end }).to_string()) {}
            ol.lp-phases {
                @for p in arr(&r["phases"]) {
                    li { b { (s(p, "name")) } span.muted.num { (day(s(p, "start"), false)) " – " (day(s(p, "end"), true)) } p { (s(p, "goal")) } }
                }
            }
        }
        div.grid-2.lp-two {
            section.panel id="path" {
                h2 { "Your path" }
                p.lp-path { (s(&r["path"], "name")) }
                p { (s(&r["path"], "why")) }
                @let alts = arr(&r["path"]["alternatives"]);
                @if !alts.is_empty() {
                    h3.glance-h { "Considered instead" }
                    ul.lp-alts { @for a in &alts { li { b { (s(a, "name")) } " " span.muted { (s(a, "whyNot")) } } } }
                }
            }
            section.panel id="hook" {
                h2 { "Hook check" }
                p.lp-hook-line { "“" (s(&r["hook"], "line")) "”" }
                p { span class=(format!("vpill {}", hook_cls)) { (hook_label) } " " (s(&r["hook"], "notes")) }
                @let fixes = arr(&r["hook"]["fixes"]);
                @if !fixes.is_empty() {
                    h3.glance-h { "Make it sharper" }
                    ul.idea-list { @for f in &fixes { li { (f.as_str().unwrap_or("")) } } }
                }
            }
        }
        @let week = arr(&r["thisWeek"]);
        @if !week.is_empty() {
            section.panel.lp-week id="week" { h2 { "This week" } ol { @for w in &week { li { (w.as_str().unwrap_or("")) } } } }
        }
        div data-plan-board=(board.to_string()) {}
        div.grid-2.lp-two {
            @if !wl.is_empty() {
                section.panel id="wishlists" {
                    h2 { "Wishlist goals" }
                    div.tc-wrap data-lp-chart="wishlist" data-lp-data=(json!({ "points": r["wishlists"], "current": input["wishlists"] }).to_string()) {}
                    ul.lp-wl-notes {
                        @for w in &wl {
                            li {
                                span.num { (day(s(w, "date"), false)) } " " b.num { (fmt_int(w["target"].as_f64().unwrap_or(0.0) as i64)) } " "
                                span class=(format!("kind kind-{}", s(w, "kind"))) { (if s(w, "kind") == "data" { "Data" } else { "Opinion" }) } " "
                                span.muted { (s(w, "basis")) }
                                (cites(&w["sources"], sources))
                            }
                        }
                    }
                }
            }
            @let effort = arr(&r["effort"]);
            @if !effort.is_empty() {
                section.panel id="effort" { h2 { "Where your time goes" } (effort_bar(&effort)) }
            }
        }
        @let bench = arr(&r["benchmarks"]);
        @if !bench.is_empty() {
            section.panel id="benchmarks" {
                h2 { "Numbers worth knowing" }
                div.tiles { @for b in &bench { div.tile { span.tile-label { (s(b, "label")) } span.tile-value.tile-long { (s(b, "value")) } span.tile-sub { (s(b, "note")) " " (cites(&b["sources"], sources)) } } } }
            }
        }
        @if !events.is_empty() {
            section.panel id="events" {
                h2 { "Events in the window" }
                ul.lp-events {
                    @for e in &events {
                        li class=[(s(e, "date") < now.as_str()).then_some("past")] {
                            span.lp-ev-date.num { (day(s(e, "date"), false)) @if !s(e, "endDate").is_empty() { " – " (day(s(e, "endDate"), false)) } }
                            div {
                                b { (s(e, "name")) }
                                @if !s(e, "deadline").is_empty() { span.lp-ev-deadline { " Submit by " (day(s(e, "deadline"), true)) } }
                                p.muted { (s(e, "fit")) " " (cites(&e["sources"], sources)) }
                            }
                        }
                    }
                }
            }
        }
        @if let Some(c) = &comps { section.panel id="comparables" { (measured_comparables(c, Verdict::Consider)) } }
        @let risks = arr(&r["risks"]);
        @if !risks.is_empty() {
            section.panel id="risks" { h2 { "Risks" } ul.lp-risks { @for x in &risks { li { b { (s(x, "risk")) } span.muted { (s(x, "mitigation")) } } } } }
        }
        @let srcs = arr(sources);
        @if !srcs.is_empty() {
            section.panel id="sources" {
                h2 { "Sources" }
                p.muted.small { "How To Market A Game articles are highlighted." }
                ol.sources {
                    @for x in &srcs {
                        @let h = host_of(s(x, "url"));
                        li class=[(h == "howtomarketagame.com" || h.ends_with(".howtomarketagame.com")).then_some("sdb")] { a href=(s(x, "url")) target="_blank" rel="noreferrer" { (s(x, "title")) } span.host { (h) } }
                    }
                }
            }
        }
        p.idea-again {
            a href=(format!("/launch?refresh={}#form", id)) { "Refresh this plan" }
            span.muted { " when something changes (new wishlist numbers, a demo, a slipped date). Ticked steps carry over." }
        }
        p.fine.muted {
            "Made " (fmt_date(plan["finishedAt"].as_str().unwrap_or(s(plan, "createdAt")))) " against the report "
            @match plan["reportId"].as_str().filter(|x| !x.is_empty()) { Some(rid) => { a href=(format!("/?run={}", rid)) { "from that day" } } None => { "of that day" } }
            ". Advice follows How To Market A Game where cited; numbers marked opinion are the plan's own judgement."
        }
    }
}

/// components/LaunchCharts.tsx EffortBar.
fn effort_bar(effort: &[&Value]) -> Markup {
    let rows: Vec<&Value> = STREAMS.iter().filter_map(|(k, _)| effort.iter().find(|e| s(e, "stream") == *k).copied()).collect();
    let total = rows.iter().map(|e| e["percent"].as_f64().unwrap_or(0.0)).sum::<f64>();
    let total = if total == 0.0 { 1.0 } else { total };
    let pct = |e: &Value| js_num(js_round(e["percent"].as_f64().unwrap_or(0.0) / total * 100.0));
    html! {
        @if !rows.is_empty() {
            div.lp-effort {
                div.lp-effort-bar role="img" aria-label=(rows.iter().map(|e| format!("{} {}%", label_of(&STREAMS, s(e, "stream")), pct(e))).collect::<Vec<_>>().join(", ")) {
                    @for e in &rows { span class=(format!("lp-seg st-{}", s(e, "stream"))) style=(format!("flex-grow:{}", js_num(e["percent"].as_f64().unwrap_or(0.0)))) title=(format!("{}: {}%", label_of(&STREAMS, s(e, "stream")), pct(e))) {} }
                }
                ul.lp-effort-list {
                    @for e in &rows {
                        li class=(format!("st-{}", s(e, "stream"))) { i aria-hidden="true" {} b { (label_of(&STREAMS, s(e, "stream"))) } span.num { (pct(e)) "%" } p { (s(e, "why")) } }
                    }
                }
            }
        }
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let plans = list_plans(root);
    let ideas: Vec<Value> = list_ideas(root).into_iter().filter(|c| c["state"] == "done").collect();
    let state = desk_state();
    let id = query_get(query, "id");
    let idea = query_get(query, "idea");
    let refresh = query_get(query, "refresh");
    let running = plans.iter().find(|p| p["state"] == "running");
    let selected = id
        .and_then(|i| get_plan(root, &i))
        .or_else(|| if idea.is_none() && refresh.is_none() { plans.iter().find(|p| p["state"] != "running").cloned() } else { None });

    // The form's starting values: blank, a plan to refresh, or an idea check to plan.
    let mut values = json!({ "ideaId": "", "pitch": "", "genre": "", "stage": "production", "steamPage": "none", "wishlists": "", "followers": "", "demo": "none", "release": "", "team": "", "hoursPerWeek": "", "budget": "", "price": "", "notes": "", "granularity": "weekly", "spanDays": 84, "start": local_today(), "focus": [] });
    let mut name = String::new();
    let mut from: Option<String> = None;
    let mut prefill = false;
    if let Some(p) = refresh.as_deref().and_then(|r| get_plan(root, r)) {
        prefill = true;
        if p["state"] == "done" {
            from = Some(s(&p, "id").to_string());
        }
        name = s(&p, "name").to_string();
        if let Some(inp) = p["input"].as_object() {
            for (k, v) in inp {
                values[k] = v.clone();
            }
        }
        values["ideaId"] = json!(s(&p["input"], "ideaId"));
        values["wishlists"] = json!(p["input"]["wishlists"].as_f64().map(js_num).unwrap_or_default());
        values["hoursPerWeek"] = json!(p["input"]["hoursPerWeek"].as_f64().filter(|h| *h != 0.0).map(js_num).unwrap_or_default());
        values["start"] = json!(local_today());
    } else if let Some(c) = idea.as_deref().and_then(|i| get_idea(root, i)) {
        prefill = true;
        name = s(&c, "name").to_string();
        let suggested = s(&c["result"]["pricing"], "suggested");
        values["ideaId"] = c["id"].clone();
        values["pitch"] = c["input"]["pitch"].clone();
        values["genre"] = json!(s(&c["input"], "genre"));
        values["team"] = json!(s(&c["input"], "team"));
        values["price"] = json!(if suggested.is_empty() { s(&c["input"], "price") } else { suggested });
    }
    if running.is_some() {
        // A plan in progress shows the blank form (busy) instead of a prefill.
        prefill = false;
        from = None;
        name = String::new();
        values = json!({ "ideaId": "", "pitch": "", "genre": "", "stage": "production", "steamPage": "none", "wishlists": "", "followers": "", "demo": "none", "release": "", "team": "", "hoursPerWeek": "", "budget": "", "price": "", "notes": "", "granularity": "weekly", "spanDays": 84, "start": local_today(), "focus": [] });
    }
    let disabled = if state.claude_ok { None } else { state.claude_message.clone() };
    let selected_id = selected.as_ref().map(|p| s(p, "id").to_string());
    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Launch plan" } p.muted { "A marketing plan for getting your game onto Steam, at the level of detail you choose." } }
                }
                a.nav-link href="/" { "← Back to the report" }
            }
            (launch_form(&ideas, &values, &name, from.as_deref(), prefill, running.map(|r| s(r, "id")), state.passcode, disabled.as_deref()))
            @if let Some(p) = &selected { (plan_view(store, p)) }
            @if !plans.is_empty() {
                section.panel id="history" {
                    h2 { "Your plans" }
                    ul.lp-history {
                        @for p in &plans {
                            @let total = arr(&p["result"]["schedule"]).len();
                            @let done_ids: Vec<&str> = p["done"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
                            @let d = if p["result"].is_object() { arr(&p["result"]["schedule"]).iter().filter(|x| done_ids.contains(&s(x, "id"))).count() } else { 0 };
                            li class=[(Some(s(p, "id").to_string()) == selected_id).then_some("on")] {
                                a href=(format!("/launch?id={}", s(p, "id"))) { (plan_title(p, 70)) }
                                span.muted.small-note {
                                    (if p["state"] == "running" { "being made".to_string() } else if p["state"] == "failed" { "didn't finish".to_string() } else { format!("{} · {}/{} done", label_of(&GRANULARITY, s(&p["input"], "granularity")).split(':').next().unwrap_or(""), d, total) })
                                    " · " (relative(s(p, "createdAt")))
                                }
                                @if total > 0 { div.lp-bar.small aria-hidden="true" { span style=(format!("width:{}%", js_num(d as f64 / total as f64 * 100.0))) {} } }
                            }
                        }
                    }
                }
            }
        }
    };
    page("Launch plan · Steam Trend Desk", &["idea", "trends", "launch"], main)
}
