//! /trends drawn by the desktop app (port of app/trends/page.tsx, same markup and styles): board mix,
//! per-category verdict history, the change log, tag shares and the track record. Saved reports only.
//! The two interactive charts are drawn by ui/desk.js from the data in their data-* attributes.

use maud::{html, Markup, PreEscaped};
use serde_json::json;

use super::dates::{now_ms, short_day};
use super::history::{trend_history, track_record, CategoryHistory, EventKind, Range, TagRow, TrackRecord, TrendEvent, HORIZON_DAYS};
use super::layout::page;
use super::reports::{Store, Verdict};
use super::text::{form_encode, hl, js_num, js_round, lower_trim, to_fixed, uri_encode};

pub fn steamdb_app(appid: i64) -> String {
    format!("https://steamdb.info/app/{}/", appid)
}
fn steamdb_search(name: &str) -> String {
    format!("https://steamdb.info/search/?a=app&q={}", uri_encode(name))
}

pub fn hl_markup(text: &str) -> Markup {
    html! {
        @for (em, s) in hl(text) {
            @if em { strong.hl { (s) } } @else { (s) }
        }
    }
}

fn href(range: Range, cat: Option<&str>) -> String {
    let mut q: Vec<String> = vec![];
    if range != Range::D30 {
        q.push(format!("range={}", range.id()));
    }
    if let Some(c) = cat {
        q.push(format!("cat={}", form_encode(c)));
    }
    if q.is_empty() {
        "/trends".into()
    } else {
        format!("/trends?{}#detail", q.join("&"))
    }
}

pub fn pill(v: Verdict) -> Markup {
    html! { span class=(format!("vpill v-{}", v.id())) { (v.label()) } }
}

fn event_line(e: &TrendEvent, range: Range) -> Markup {
    let name = html! { a.ev-name href=(href(range, Some(&e.name))) { (e.name) } };
    match e.kind {
        EventKind::Move => html! {
            span class=(format!("ev-dir {}", if e.up { "up" } else { "down" })) aria-label=(if e.up { "Better bet" } else { "Worse bet" }) { (if e.up { "▲" } else { "▼" }) }
            (name)
            span.ev-pills { (pill(e.from.unwrap())) " → " (pill(e.to.unwrap())) }
        },
        EventKind::Added => html! {
            span.ev-dir aria-hidden="true" { "+" }
            (name)
            span.ev-pills { "joined the board as " (pill(e.to.unwrap())) }
        },
        EventKind::Dropped => html! {
            span.ev-dir aria-hidden="true" { "−" }
            (name)
            span.ev-pills { "left the board (was " (pill(e.from.unwrap())) ")" }
        },
    }
}

fn expected(text: &str) -> Markup {
    html! { p.ev-expected { span { "Flagged beforehand:" } " " (text) } }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{} {}", n, if n == 1 { one } else { many })
}

fn non_empty(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|x| !x.is_empty())
}

fn detail(c: &CategoryHistory, days: &[String], range: Range, events: &[TrendEvent]) -> Markup {
    let now = c.cells.last().copied().flatten();
    let on_days: usize = Verdict::ALL.iter().map(|v| c.days_at[v]).sum();
    let mine: Vec<&TrendEvent> = events.iter().filter(|e| e.name == c.name).collect();
    let present: Vec<Verdict> = Verdict::ALL.iter().copied().filter(|v| c.days_at[v] > 0).collect();
    html! {
        section class=(format!("panel tr-detail{}", now.map(|v| format!(" v-{}", v.id())).unwrap_or_default())) id="detail" {
            div.tr-detail-head {
                div { p.eyebrow { "Category history" } h2 { (c.name) } }
                a.link-close href=(href(range, None)) aria-label="Close category history" { "✕ Close" }
            }
            div.tiles.tr-tiles {
                div.tile {
                    span.tile-label { "Today" }
                    span.tile-value { (now.map(|v| v.label()).unwrap_or("Off the board")) }
                    span.tile-sub {
                        @if now.is_some() { (format!("{} in a row", plural(c.streak, "report day", "report days"))) }
                        @else if let Some(d) = &c.latest_day { (format!("Last seen {}", short_day(d))) }
                    }
                }
                div.tile {
                    span.tile-label { "Changes" }
                    span.tile-value.num { (c.changes) }
                    span.tile-sub { "verdict changes in this range" }
                }
                div.tile {
                    span.tile-label { "Direction" }
                    span class=(format!("tile-value {}", if c.net > 0 { "up" } else if c.net < 0 { "down" } else { "" })) { (if c.net > 0 { "▲ Better" } else if c.net < 0 { "▼ Worse" } else { "■ Same" }) }
                    span.tile-sub { "first day vs last day on the board" }
                }
                div.tile {
                    span.tile-label { "Time at each verdict" }
                    span.tr-split aria-label=(Verdict::ALL.iter().map(|v| format!("{} {} days", v.label(), c.days_at[v])).collect::<Vec<_>>().join(", ")) {
                        @for v in &present {
                            span class=(format!("v-{}", v.id())) style=(format!("flex:{}", c.days_at[v])) title=(format!("{}: {} of {} days", v.label(), c.days_at[v], on_days)) {}
                        }
                    }
                    span.tile-sub {
                        (present.iter().map(|v| format!("{} {}%", v.label(), js_num(js_round(c.days_at[v] as f64 / on_days.max(1) as f64 * 100.0)))).collect::<Vec<_>>().join(" · "))
                    }
                }
            }
            h3.glance-h { "Verdict by day" }
            (step_chart(days, &c.cells, &c.name))
            div.grid-2.tr-detail-cols {
                div {
                    @if let Some(lc) = &c.latest {
                        h3.glance-h { "As of " (c.latest_day.as_deref().map(short_day).unwrap_or_else(|| "the latest report".into())) }
                        p.tr-pitch { (hl_markup(&lc.pitch)) }
                        dl.tr-facts {
                            @if let Some(t) = non_empty(&lc.odds) { dt { "Odds / demand" } dd { (hl_markup(t)) } }
                            @if let Some(t) = non_empty(&lc.winning_hook) { dt { "Winning hook" } dd { (t) } }
                            @if let Some(t) = non_empty(&lc.risks) { dt { "Risks" } dd { (t) } }
                            @if let Some(t) = non_empty(&lc.engine_fit) { dt { "Engine fit" } dd { (t) } }
                            @if let Some(t) = non_empty(&lc.flip_if) { dt { "Would change if" } dd { (t) } }
                            @if let Some(t) = non_empty(&lc.confidence) { dt { "Confidence" } dd.cap { (t) } }
                        }
                        @if !lc.examples.is_empty() {
                            p.tr-ex {
                                @for e in &lc.examples {
                                    a href=(e.appid.filter(|a| *a != 0).map(steamdb_app).unwrap_or_else(|| steamdb_search(&e.name))) target="_blank" rel="noreferrer" { (e.name) }
                                }
                            }
                        }
                    }
                }
                div {
                    @if !c.prices.is_empty() || !c.scopes.is_empty() {
                        h3.glance-h { "Price band and scope over time" }
                        ul.tr-hist {
                            @for p in &c.prices { li { span.muted.num { (short_day(&p.since)) } " Price " b.num { (p.value) } } }
                            @for p in &c.scopes { li { span.muted.num { (short_day(&p.since)) } " Scope " b { (p.value) } } }
                        }
                    }
                    h3.glance-h { "Changes" }
                    @if !mine.is_empty() {
                        ul.events {
                            @for e in &mine {
                                li {
                                    span.ev-day.num { (short_day(&e.day)) }
                                    (event_line(e, range))
                                    @if let Some(x) = &e.expected { (expected(x)) }
                                }
                            }
                        }
                    } @else {
                        p.muted { "No verdict changes in this range." }
                    }
                }
            }
        }
    }
}

fn step_chart(days: &[String], cells: &[Option<Verdict>], name: &str) -> Markup {
    let data = json!({ "days": days, "labels": days.iter().map(|d| short_day(d)).collect::<Vec<_>>(), "cells": cells.iter().map(|c| c.map(|v| v.id())).collect::<Vec<_>>(), "name": name });
    html! { div.tc-wrap data-chart="step" data-chart-data=(data.to_string()) {} }
}

fn mix_chart(days: &[String], mix: &[std::collections::HashMap<Verdict, usize>]) -> Markup {
    let data = json!({
        "days": days,
        "labels": days.iter().map(|d| short_day(d)).collect::<Vec<_>>(),
        "mix": mix.iter().map(|m| Verdict::ALL.iter().map(|v| m[v]).collect::<Vec<_>>()).collect::<Vec<_>>(),
    });
    html! { div.tc-wrap data-chart="mix" data-chart-data=(data.to_string()) {} }
}

fn fmt_ratio(r: f64) -> String {
    format!("{}×", to_fixed(r, 1))
}

fn track_record_panel(t: &TrackRecord, range: Range) -> Markup {
    let judged = t.results.len();
    html! {
        section.panel.tr-record id="record" {
            h2 { "How the calls held up" }
            p.muted.small {
                span.kind.kind-data { "Measured" }
                (format!(" Each verdict is checked {} days after it was given, against the new indie releases that came out after it (Valve review pace). A Build or Consider call holds up when releases with the category's Steam tags beat the median new release; Careful or Avoid when they trail it.", t.horizon_days))
            }
            @if judged == 0 {
                p.trends-wait {
                    "No call is old enough to check yet"
                    @if t.pending > 0 { (format!(" ({} waiting)", t.pending)) }
                    "."
                    @if let Some(d) = &t.next_due { (format!(" The first can be checked around {}.", short_day(d))) }
                    @else { (format!(" Checks start {} days after the first report with Steam data.", HORIZON_DAYS)) }
                }
            } @else {
                div.tiles {
                    div.tile {
                        span.tile-label { "Held up" }
                        span.tile-value.num { (t.held) " of " (judged) }
                        span.tile-sub { (js_num(js_round(t.held as f64 / judged as f64 * 100.0))) "% of checked calls" }
                    }
                    @for v in Verdict::ALL.iter().filter(|v| t.by_verdict[v].calls > 0) {
                        div.tile {
                            span.tile-label { (pill(*v)) " calls" }
                            span.tile-value.num { (fmt_ratio(t.by_verdict[v].median_ratio)) }
                            span.tile-sub { "median vs new releases · " (t.by_verdict[v].held) "/" (t.by_verdict[v].calls) " held" }
                        }
                    }
                }
                ul.events.tr-calls {
                    @for r in t.results.iter().take(20) {
                        li {
                            span.ev-day.num { (short_day(&r.day)) }
                            span class=(format!("ev-dir {}", if r.held { "up" } else { "down" })) aria-label=(if r.held { "Held up" } else { "Missed" }) { (if r.held { "✓" } else { "✗" }) }
                            a.ev-name href=(href(range, Some(&r.name))) { (r.name) }
                            span.ev-pills {
                                (pill(r.verdict)) " "
                                @if r.n > 0 { "went on to " b.num { (fmt_ratio(r.ratio)) } (format!(" ({} of {} releases)", r.n, r.pool)) }
                                @else { (format!("none of the {} new releases after it carried these tags", r.pool)) }
                            }
                        }
                    }
                }
            }
            @if (t.pending > 0 || t.unjudged > 0) && judged > 0 {
                p.muted.tiny {
                    @if t.pending > 0 { (format!("{} newer call{} still inside {} days. ", t.pending, if t.pending == 1 { " is" } else { "s are" }, t.horizon_days)) }
                    @if t.unjudged > 0 { (format!("{} couldn't be checked (no matching tags, or too few releases in their window).", t.unjudged)) }
                }
            }
        }
    }
}

/// components/Trends.tsx Spark: one tag's share over the days, as a small SVG.
pub fn spark(row: &TagRow, days: &[String]) -> Markup {
    const W: f64 = 180.0;
    const H: f64 = 34.0;
    const PAD: f64 = 5.0;
    let pts: Vec<(usize, i64)> = row.shares.iter().enumerate().filter_map(|(i, v)| v.map(|v| (i, v))).collect();
    let max = pts.iter().map(|p| p.1 as f64).fold(10.0, f64::max);
    let x = |i: usize| if days.len() < 2 { W / 2.0 } else { PAD + (i as f64 / (days.len() - 1) as f64) * (W - PAD * 2.0) };
    let y = |v: i64| H - PAD - (v as f64 / max) * (H - PAD * 2.0);
    let mut segments: Vec<String> = vec![];
    let mut cur: Vec<String> = vec![];
    for (i, v) in row.shares.iter().enumerate() {
        match v {
            None => {
                if !cur.is_empty() {
                    segments.push(cur.join(" "));
                }
                cur.clear();
            }
            Some(v) => cur.push(format!("{},{}", to_fixed(x(i), 1), to_fixed(y(*v), 1))),
        }
    }
    if !cur.is_empty() {
        segments.push(cur.join(" "));
    }
    let label = format!("{}: {}", row.tag, pts.iter().map(|(i, v)| format!("{} {}%", short_day(&days[*i]), v)).collect::<Vec<_>>().join(", "));
    html! {
        svg.spark viewBox=(format!("0 0 {} {}", W, H)) width=(W) height=(H) role="img" aria-label=(label) {
            line x1=(PAD) x2=(W - PAD) y1=(H - PAD) y2=(H - PAD) class="spark-base" {}
            @for s in &segments { polyline points=(s) class="spark-line" {} }
            @if let Some(&(i, v)) = pts.last() { circle cx=(x(i)) cy=(y(v)) r="4" class="spark-dot" {} }
            @for &(i, v) in &pts {
                circle cx=(x(i)) cy=(y(v)) r="9" class="spark-hit" { title { (format!("{}: {}% of new indie hits", short_day(&days[i]), v)) } }
            }
        }
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let range = Range::parse(super::text::query_get(query, "range").as_deref());
    let cat = super::text::query_get(query, "cat");
    let t = trend_history(store, range);
    let record = track_record(store, now_ms());
    let days = &t.days;
    let selected = cat.as_deref().and_then(|c| t.categories.iter().find(|x| lower_trim(&x.name) == lower_trim(c)));
    let enough = days.len() >= 2;

    let moves: Vec<&TrendEvent> = t.events.iter().filter(|e| e.kind == EventKind::Move).collect();
    // Array sort is stable: the first category wins ties.
    let first_max = |f: &dyn Fn(&CategoryHistory) -> i64| -> Option<&CategoryHistory> {
        let mut best: Option<&CategoryHistory> = None;
        for c in &t.categories {
            if best.map(|b| f(c) > f(b)).unwrap_or(true) {
                best = Some(c);
            }
        }
        best
    };
    let busiest = first_max(&|c| c.changes as i64);
    let riser = first_max(&|c| c.net as i64);
    let faller = first_max(&|c| -(c.net as i64));
    let current: Vec<&CategoryHistory> = t.categories.iter().filter(|c| c.cells.last().copied().flatten().is_some()).collect();
    let gone: Vec<&CategoryHistory> = t.categories.iter().filter(|c| c.cells.last().copied().flatten().is_none()).collect();

    let row = |c: &CategoryHistory| -> Markup {
        let now = c.cells.last().copied().flatten();
        html! {
            li class=(if selected.map(|s| s.name == c.name).unwrap_or(false) { "tl-row on" } else { "tl-row" }) {
                a.tl-name href=(href(range, Some(&c.name))) title=(format!("{}: open its history", c.name)) { (c.name) }
                span.tl-changes.num title="Verdict changes in this range" { (if c.changes > 0 { format!("{}×", c.changes) } else { "—".into() }) }
                span.tl-now { @if let Some(v) = now { (pill(v)) } @else { span.muted.small-note { "off" } } }
                span.tl-cells style=(format!("--cols:{}", days.len())) {
                    @for (i, v) in c.cells.iter().enumerate() {
                        span class=(v.map(|v| format!("vtl-cell v-{}", v.id())).unwrap_or_else(|| "vtl-cell none".into())) title=(format!("{}: {}", short_day(&days[i]), v.map(|v| v.label()).unwrap_or("not on the board"))) {}
                    }
                }
            }
        }
    };

    let legend = html! {
        @for v in Verdict::ALL { li class=(format!("v-{}", v.id())) { i aria-hidden="true" {} " " (v.label()) } }
    };

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Trends over time" } p.muted { "How the category board and Steam's new indie hits have moved, one report per day." } }
                }
                a.nav-link href="/" { "← Back to the report" }
            }
            div.tr-bar {
                nav.chips aria-label="Time range" {
                    @for r in Range::ALL {
                        @let h = href(r, selected.map(|s| s.name.as_str())).replace("#detail", "");
                        @if r == range { a.chip.on aria-current="page" href=(h) { (r.label()) } } @else { a.chip href=(h) { (r.label()) } }
                    }
                }
                span.muted.small-note {
                    (plural(days.len(), "report day", "report days"))
                    @if days.len() > 1 { (format!(" · {} – {}", short_day(&days[0]), short_day(&days[days.len() - 1]))) }
                    @if range != Range::All && t.total_days > days.len() { (format!(" · {} saved in all", t.total_days)) }
                    " · costs nothing: built from saved reports"
                }
                @if !days.is_empty() {
                    span.tr-csv {
                        "Download CSV: "
                        a href=(format!("/api/trends/csv?range={}&kind=verdicts", range.id())) download="" { "verdicts" }
                        @if !t.tag_rows.is_empty() { " · " a href=(format!("/api/trends/csv?range={}&kind=tags", range.id())) download="" { "tag shares" } }
                    }
                }
            }
            @if !enough {
                section.panel {
                    p.trends-wait {
                        (format!("Trends fill in as daily reports build up. There {} of reports so far; check back after the next 6 AM run.", if days.len() == 1 { "is 1 day".to_string() } else { format!("are {} days", days.len()) }))
                    }
                }
            } @else {
                div.tiles.tr-summary {
                    div.tile {
                        span.tile-label { "Verdict changes" }
                        span.tile-value.num { (moves.len()) }
                        span.tile-sub { (moves.iter().filter(|m| m.up).count()) " better · " (moves.iter().filter(|m| !m.up).count()) " worse" }
                    }
                    div.tile {
                        span.tile-label { "Most changeable" }
                        span.tile-value.tile-name { @match busiest.filter(|b| b.changes > 0) { Some(b) => a href=(href(range, Some(&b.name))) { (b.name) }, None => "Nothing moved" } }
                        span.tile-sub { (busiest.filter(|b| b.changes > 0).map(|b| format!("{} changes", b.changes)).unwrap_or_else(|| "every verdict held".into())) }
                    }
                    div.tile {
                        span.tile-label { "Biggest riser" }
                        span.tile-value.tile-name { @match riser.filter(|b| b.net > 0) { Some(b) => a href=(href(range, Some(&b.name))) { (b.name) }, None => "None" } }
                        span.tile-sub { (riser.filter(|b| b.net > 0).map(|b| format!("▲ {} step{} toward Build", b.net, if b.net == 1 { "" } else { "s" })).unwrap_or_else(|| "no category improved".into())) }
                    }
                    div.tile {
                        span.tile-label { "Biggest faller" }
                        span.tile-value.tile-name { @match faller.filter(|b| b.net < 0) { Some(b) => a href=(href(range, Some(&b.name))) { (b.name) }, None => "None" } }
                        span.tile-sub { (faller.filter(|b| b.net < 0).map(|b| format!("▼ {} step{} toward Avoid", -b.net, if b.net == -1 { "" } else { "s" })).unwrap_or_else(|| "no category got worse".into())) }
                    }
                }
                @if let Some(c) = selected { (detail(c, days, range, &t.events)) }
                (track_record_panel(&record, range))
                section.panel {
                    h2 { "Category verdicts, day by day" }
                    p.muted.small { "Pick a category for its full history. Today's board first, best bet first; categories that dropped off are listed after." }
                    ul.tl {
                        li.tl-axis aria-hidden="true" {
                            span {}
                            span.tl-days { span { (short_day(&days[0])) } span { (short_day(&days[days.len() - 1])) } }
                            span { "Moves" }
                            span { "Today" }
                        }
                        @for c in &current { (row(c)) }
                        @if !gone.is_empty() { li.tl-sep aria-hidden="true" { "No longer on the board" } }
                        @for c in &gone { (row(c)) }
                    }
                    ul.vlegend {
                        (legend)
                        li.none-key { i aria-hidden="true" {} " Not on the board" }
                    }
                }
                section.panel {
                    h2 { "Board mix" }
                    p.muted.small { "How many categories sat at each verdict on each day. More green at the bottom means more good bets for a small team." }
                    ul.vlegend.tr-legend { (legend) }
                    (mix_chart(days, &t.mix))
                }
                div.grid-2 {
                    section.panel {
                        h2 { "Change log" }
                        p.muted.small { "Every verdict change, newest first." }
                        @if !t.events.is_empty() {
                            ul.events {
                                @for e in t.events.iter().take(60) {
                                    li {
                                        span.ev-day.num { (short_day(&e.day)) }
                                        (event_line(e, range))
                                        @if let Some(x) = &e.expected { (expected(x)) }
                                    }
                                }
                            }
                        } @else {
                            p.muted { "No changes in this range: every category kept its verdict." }
                        }
                        @if t.events.len() > 60 { p.muted.tiny { (format!("Showing the latest 60 of {}.", t.events.len())) } }
                    }
                    section.panel {
                        h2 { "Tags among new indie hits" }
                        p.muted.small { "Share of each day's popular indie releases (last 90 days, from Steam) carrying the tag. Change is in percentage points." }
                        @if t.market_days < 2 {
                            p.trends-wait { (format!("Tag trends start once two days have saved Steam data ({} so far).", t.market_days)) }
                        } @else {
                            ul.sparks.tr-sparks {
                                @for r in &t.tag_rows {
                                    @let known: Vec<i64> = r.shares.iter().flatten().copied().collect();
                                    @let now = known.last().copied().unwrap_or(0);
                                    @let delta = now - known.first().copied().unwrap_or(now);
                                    li {
                                        span.spark-name { (r.tag) }
                                        (spark(r, days))
                                        span.num.spark-now { (now) "%" }
                                        span class=(format!("num spark-delta {}", if delta > 0 { "up" } else if delta < 0 { "down" } else { "" })) {
                                            (if delta > 0 { format!("▲ {}", delta) } else if delta < 0 { format!("▼ {}", -delta) } else { "■ 0".into() })
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    };
    let _ = PreEscaped("");
    page("Trends · Steam Trend Desk", &["trends"], main)
}

/// GET /api/trends/csv?range=…&kind=verdicts|tags (port of app/api/trends/csv/route.ts). Returns (file name, CSV).
pub fn csv(store: &Store, query: &str) -> (String, String) {
    let range = Range::parse(super::text::query_get(query, "range").as_deref());
    let kind = if super::text::query_get(query, "kind").as_deref() == Some("tags") { "tags" } else { "verdicts" };
    let t = trend_history(store, range);
    let mut rows: Vec<Vec<String>> = vec![];
    if kind == "tags" {
        rows.push(vec!["date".into(), "tag".into(), "share_pct".into()]);
        for (i, day) in t.days.iter().enumerate() {
            for r in &t.tag_rows {
                if let Some(v) = r.shares[i] {
                    rows.push(vec![csv_cell(day), csv_cell(&r.tag), v.to_string()]);
                }
            }
        }
    } else {
        rows.push(vec!["date".into(), "report_id".into(), "category".into(), "verdict".into()]);
        for (i, day) in t.days.iter().enumerate() {
            for (name, cells) in &t.verdict_rows {
                rows.push(vec![csv_cell(day), csv_cell(&t.ids[i]), csv_cell(name), cells[i].map(|v| v.id().to_string()).unwrap_or_default()]);
            }
        }
    }
    let body = format!("\u{feff}{}\r\n", rows.iter().map(|r| r.join(",")).collect::<Vec<_>>().join("\r\n"));
    let span = if range == Range::All { "all".to_string() } else { format!("{}d", range.id()) };
    (format!("steam-trends-{}-{}-{}.csv", kind, span, t.days.last().map(String::as_str).unwrap_or("empty")), body)
}

/// lib/csv.ts csvCell: quoted when needed, and a leading = + - @ tab or CR (a spreadsheet formula) defused.
fn csv_cell(v: &str) -> String {
    let v = if v.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{}", v) } else { v.to_string() };
    if v.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", v.replace('"', "\"\""))
    } else {
        v
    }
}
