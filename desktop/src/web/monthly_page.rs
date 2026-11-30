//! /monthly drawn by the desktop app (port of app/monthly/page.tsx and the parts of components/WeeklyParts.tsx
//! it uses, same markup and styles): a calendar month against the month before, with the games' Steam art.
//! Saved reports only, plus Steam's store API for the art.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

use super::art::{get_art, Art};
use super::dates::{self, month_label, short_day};
use super::layout::page;
use super::period::{get_month, list_months, this_month, BoardRow, Dir, ShareMove, TagMove};
use super::reports::Store;
use super::text::{fmt_int, js_num, js_round, to_fixed};
use super::trends_page::{pill, steamdb_app};

fn report_switch(active: &str) -> Markup {
    html! {
        nav.rs-switch aria-label="Report view" {
            @for (href, id, label) in [("/", "daily", "Daily"), ("/weekly", "weekly", "Weekly"), ("/monthly", "monthly", "Monthly")] {
                @if id == active { a.on href=(href) aria-current="page" { (label) } } @else { a href=(href) { (label) } }
            }
        }
    }
}

fn month_picker(month: &str, months: &[String]) -> Markup {
    let i = months.iter().position(|m| m == month);
    let older = match i {
        Some(i) => months.get(i + 1),
        None => months.first(),
    };
    let newer = match i {
        Some(i) if i > 0 => months.get(i - 1),
        _ => None,
    };
    let go = |m: Option<&String>| m.map(|m| format!("/monthly?month={}", m));
    html! {
        div.wk-picker {
            button.chip type="button" data-href=[go(older)] disabled[older.is_none()] aria-label="Previous month" { "‹" }
            label.sr-only for="mo-select" { "Month" }
            select id="mo-select" data-go="/monthly?month=" {
                @if !months.iter().any(|m| m == month) { option value=(month) selected { (month_label(month, false)) } }
                @for m in months { option value=(m) selected[m == month] { (month_label(m, false)) } }
            }
            button.chip type="button" data-href=[go(newer)] disabled[newer.is_none()] aria-label="Next month" { "›" }
        }
    }
}

fn watch_star(label: &str, appid: i64, watched: bool) -> Markup {
    let data = json!({ "type": "game", "label": label, "appid": appid }).to_string();
    html! {
        button type="button" class=(if watched { "watch-star on" } else { "watch-star" }) data-watch=(data) aria-pressed=(if watched { "true" } else { "false" })
            title=(if watched { format!("Stop following {}", label) } else { format!("Follow {} in the weekly review", label) }) {
            svg viewBox="0 0 16 16" aria-hidden="true" { path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" {} }
            span.sr-only { (if watched { "Following" } else { "Follow" }) }
        }
    }
}

fn board_move(rows: &[BoardRow], days: &[String], split: usize, labels: [String; 2], steady_label: &str) -> Markup {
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

fn signed(x: f64) -> String {
    format!("{}{}%", if x >= 0.0 { "+" } else { "" }, js_num(js_round(x * 100.0)))
}

fn momentum_chart(rows: &[TagMove], watched: &[String], period: &str) -> Markup {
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

fn share_dumbbell(rows: &[ShareMove], period: &str) -> Markup {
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

fn thumb(art: &HashMap<i64, Art>, appid: i64, name: &str) -> Markup {
    match art.get(&appid).and_then(|a| a.capsule.as_ref()) {
        Some(src) => html! { img.mo-thumb src=(src) alt="" loading="lazy" title=(name); },
        None => html! { span.mo-thumb.empty aria-hidden="true" {} },
    }
}

fn watchlist(store: &Store) -> Vec<Value> {
    std::fs::read_to_string(store.root().join(".data").join("watchlist.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

/// The finished weekly review's headline for a week (.data/weekly/<monday>_weekly.json).
fn review_headline(store: &Store, week: &str) -> Option<String> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(store.root().join(".data").join("weekly").join(format!("{}_weekly.json", week))).ok()?).ok()?;
    if v["state"] != "done" {
        return None;
    }
    v["result"]["headline"].as_str().map(String::from)
}

pub fn render(store: &Store, query: &str) -> String {
    let months = list_months(store);
    let current = this_month();
    let asked = super::text::query_get(query, "month").filter(|m| dates::is_month_id(m));
    // Default: the last finished month that has reports, else this month so far.
    let month = asked.or_else(|| months.iter().find(|m| **m < current).cloned()).or_else(|| months.first().cloned()).unwrap_or_else(|| current.clone());
    let stats = get_month(store, &month);
    let watch = watchlist(store);
    let in_progress = month == current;
    let watched_tags: Vec<String> = watch.iter().filter(|w| w["type"] == "tag").filter_map(|w| w["key"].as_str().map(String::from)).collect();
    let watched_games: HashSet<i64> = watch.iter().filter(|w| w["type"] == "game").filter_map(|w| w["key"].as_str().and_then(|k| k.parse().ok())).collect();
    let ids: Vec<i64> = stats
        .top_of_period
        .iter()
        .map(|g| g.appid)
        .chain(stats.breakouts.iter().map(|b| b.appid))
        .chain(stats.sellers_in.iter().map(|s| s.appid))
        .chain(stats.sellers_out.iter().map(|s| s.appid))
        .chain(stats.wishlist.iter().map(|w| w.appid))
        .collect();
    let art = get_art(store.root(), &ids);
    let max_gain = stats.breakouts.iter().map(|b| b.per_day).fold(1.0, f64::max);
    let featured: Vec<_> = stats.top_of_period.iter().filter(|g| art.get(&g.appid).and_then(|a| a.header.as_ref()).is_some()).take(6).collect();
    let rest: Vec<_> = stats.top_of_period.iter().filter(|g| !featured.iter().any(|f| f.appid == g.appid)).collect();

    let mut weeks = vec![];
    let mut w = dates::week_of(&dates::month_start(&month));
    let end = dates::month_end(&month);
    while w <= end {
        weeks.push(w.clone());
        w = dates::add_days(&w, 7);
    }
    let reviews: Vec<(String, String)> = weeks.iter().filter_map(|w| review_headline(store, w).map(|h| (w.clone(), h))).collect();
    let prev = dates::prev_month(&month);
    let short = |m: &str| month_label(m, true);

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Monthly results" } p.muted { "What moved over the month, compared with the month before." } }
                }
                (report_switch("monthly"))
            }
            div.wk-bar {
                (month_picker(&month, &months))
                span.muted.small-note {
                    (month_label(&month, false))
                    @if in_progress { " (so far)" }
                    (format!(" · {} daily report{} · compared with {} from {}", stats.days.len(), if stats.days.len() == 1 { "" } else { "s" }, stats.prev_days.len(), month_label(&prev, false)))
                }
            }
            @if stats.days.is_empty() {
                section.panel { p.muted { (format!("No daily reports in {} yet.", month_label(&month, false))) } }
            } @else {
                @if !stats.top_of_period.is_empty() {
                    section.panel id="games" {
                        h2 { "The month's biggest games" }
                        p.muted.small { "Weekly top sellers by how many days of the month they were on the list, from Valve's store data." }
                        @if !featured.is_empty() {
                            div.mo-gallery {
                                @for (i, g) in featured.iter().enumerate() {
                                    a.mo-feature href=(steamdb_app(g.appid)) target="_blank" rel="noreferrer" {
                                        img src=(art[&g.appid].header.as_deref().unwrap_or("")) alt=(g.name) loading="lazy";
                                        span.mo-feature-rank.num { (i + 1) }
                                        span.mo-feature-text {
                                            b { (g.name) }
                                            span { (format!("{} day{} on the list · best #{}{}", g.days, if g.days == 1 { "" } else { "s" }, g.best, g.price.as_ref().filter(|p| !p.is_empty()).map(|p| format!(" · {}", p)).unwrap_or_default())) }
                                        }
                                    }
                                }
                            }
                        }
                        @if !rest.is_empty() {
                            ol.mo-list start=(featured.len() + 1) {
                                @for g in &rest {
                                    li {
                                        (thumb(&art, g.appid, &g.name))
                                        a href=(steamdb_app(g.appid)) target="_blank" rel="noreferrer" { (g.name) }
                                        span.muted.small.num { (format!("{} days · best #{}", g.days, g.best)) }
                                    }
                                }
                            }
                        }
                    }
                }
                @if !stats.board.is_empty() {
                    section.panel id="board" {
                        h2 { "The board over two months" }
                        p.muted.small { "Each square is one day's verdict; the right end is where the category finished the month." }
                        (board_move(&stats.board, &stats.calendar.iter().map(|d| short_day(d)).collect::<Vec<_>>(), stats.split, [short(&prev), short(&month)], "all month"))
                    }
                }
                div.grid-2.lp-two {
                    section.panel id="momentum" { h2 { "Momentum by tag" } (momentum_chart(&stats.momentum, &watched_tags, "month")) }
                    section.panel id="shares" { h2 { "Tag shares" } (share_dumbbell(&stats.shares, "month")) }
                }
                section.panel id="breakouts" {
                    h2 { "Breakout radar" }
                    p.muted.small { "Reviews gained per day over the month, from Valve's store data. A review is a rough sales signal." }
                    @if !stats.breakouts.is_empty() {
                        ol.wk-radar.mo-radar {
                            @for b in &stats.breakouts {
                                li title=(format!("+{} reviews this month; {} total", fmt_int(b.gained as i64), fmt_int(b.reviews as i64))) {
                                    (thumb(&art, b.appid, &b.name))
                                    span.wk-radar-name {
                                        a href=(steamdb_app(b.appid)) target="_blank" rel="noreferrer" { (b.name) }
                                        @if b.is_new { span.wk-new { "new" } }
                                        span.muted.wk-radar-tags { (b.tags.join(" · ")) }
                                    }
                                    span.wk-radar-track { span style=(format!("width:{}%", js_num((b.per_day / max_gain) * 100.0))) {} }
                                    span.num.wk-radar-val {
                                        (fmt_int(js_round(b.per_day) as i64)) "/day"
                                        span.muted { " +" (fmt_int(b.gained as i64)) }
                                    }
                                    (watch_star(&b.name, b.appid, watched_games.contains(&b.appid)))
                                }
                            }
                        }
                    } @else {
                        p.muted { "Not enough store data across the month yet." }
                    }
                }
                div.grid-2.lp-two {
                    section.panel id="sellers" {
                        h2 { "Weekly top sellers" }
                        p.muted.small { (format!("End of {} against the end of {}.", short(&month), short(&prev))) }
                        @if !stats.sellers_in.is_empty() || !stats.sellers_out.is_empty() {
                            div.wk-inout {
                                div {
                                    h3.glance-h { "Came in" }
                                    ul.mo-rows {
                                        @for s in &stats.sellers_in {
                                            li { (thumb(&art, s.appid, &s.name)) span.num.muted { "#" (s.after.unwrap_or(0)) } a href=(steamdb_app(s.appid)) target="_blank" rel="noreferrer" { (s.name) } }
                                        }
                                        @if stats.sellers_in.is_empty() { li.muted { "None" } }
                                    }
                                }
                                div {
                                    h3.glance-h { "Dropped out" }
                                    ul.mo-rows {
                                        @for s in &stats.sellers_out {
                                            li { (thumb(&art, s.appid, &s.name)) span.num.muted { "was #" (s.before.unwrap_or(0)) } a href=(steamdb_app(s.appid)) target="_blank" rel="noreferrer" { (s.name) } }
                                        }
                                        @if stats.sellers_out.is_empty() { li.muted { "None" } }
                                    }
                                }
                            }
                        } @else {
                            p.muted { "No change, or not enough data for both months." }
                        }
                    }
                    section.panel id="wishlist" {
                        h2 { "Most-wishlisted upcoming indies" }
                        @if !stats.wishlist.is_empty() {
                            ul.wk-ranks.mo-ranks {
                                @for m in &stats.wishlist {
                                    @let up = match (m.before, m.after) { (Some(b), Some(a)) => a < b, _ => m.before.is_none() };
                                    @let (cls, sym) = if m.after.is_none() { ("down", "▼") } else if m.before == m.after { ("same", "■") } else if up { ("up", "▲") } else { ("down", "▼") };
                                    li {
                                        span class=(format!("wk-dir {}", cls)) aria-hidden="true" { (sym) }
                                        (thumb(&art, m.appid, &m.name))
                                        a href=(steamdb_app(m.appid)) target="_blank" rel="noreferrer" { (m.name) }
                                        span.num.muted { (m.before.map(|b| format!("#{}", b)).unwrap_or_else(|| "new".into())) " → " (m.after.map(|a| format!("#{}", a)).unwrap_or_else(|| "off the list".into())) }
                                        (watch_star(&m.name, m.appid, watched_games.contains(&m.appid)))
                                    }
                                }
                            }
                        } @else {
                            p.muted { "No wishlist chart data for both months yet." }
                        }
                    }
                }
                div.grid-2.lp-two {
                    section.panel id="weeks" {
                        h2 { "The weeks of " (short(&month)) }
                        @if !reviews.is_empty() {
                            ul.mo-weeks {
                                @for (w, headline) in &reviews {
                                    li { a.small-note href=(format!("/weekly?week={}", w)) { "Week of " (short_day(w)) } p { (headline) } }
                                }
                            }
                        } @else {
                            p.muted { "No weekly reviews were written for weeks in this month." }
                        }
                    }
                    section.panel id="calls" {
                        h2 { "How the calls are holding up" }
                        p.wk-record {
                            span.tile-value.num { (stats.record_held) " of " (stats.record_judged) }
                            " "
                            span.muted { "verdict calls held up by the end of the month (judged 30 days after each call, on Valve's data)." }
                        }
                        a.small-note href="/trends#record" { "The full track record →" }
                    }
                }
            }
        }
    };
    page("Monthly results · Steam Trend Desk", &["launch", "weekly", "monthly"], main)
}
