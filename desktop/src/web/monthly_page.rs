//! /monthly drawn by the desktop app (port of app/monthly/page.tsx and the parts of components/WeeklyParts.tsx
//! it uses, same markup and styles): a calendar month against the month before, with the games' Steam art.
//! Saved reports only, plus Steam's store API for the art.

use maud::{html, Markup};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

use super::art::{get_art, Art};
use super::dates::{self, month_label, short_day};
use super::layout::page;
use super::parts::{board_move, momentum_chart, picker, report_switch, share_dumbbell, watch_star};
use super::period::{get_month, list_months, this_month};
use super::reports::Store;
use super::text::{fmt_int, js_num, js_round};
use super::trends_page::steamdb_app;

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
                (picker(&month, &months, "mo-select", "Month", "/monthly?month=", "month", |m| month_label(m, false), None))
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
                        (board_move(&stats.board, &stats.calendar.iter().map(|d| short_day(d)).collect::<Vec<_>>(), stats.split, [&short(&prev), &short(&month)], "all month"))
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
                                    (watch_star("game", &b.name, Some(b.appid), watched_games.contains(&b.appid)))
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
                                        (watch_star("game", &m.name, Some(m.appid), watched_games.contains(&m.appid)))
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
