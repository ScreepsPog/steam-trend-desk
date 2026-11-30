//! /china drawn by the desktop app (port of app/china/page.tsx with components/ChinaCharts.tsx; same markup
//! and styles). The weekly research is written by Next.js (lib/china.ts, on the subscription); this page
//! reads .data/china/ and measures the saved Steam snapshots itself.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::collections::HashMap;

use super::art::get_art;
use super::china_data::{ai_measured, china_measured, list_china, get_china, ChinaMeasured, MIN_GAMES, MIN_REVIEWS};
use super::dates::{self, fmt_date, pacific_short, relative};
use super::layout::page;
use super::measured::fmt_pace;
use super::parts::{desk_state, events_strip, host_of, runner, Runner};
use super::report_parts::{ai_panel, arr, category_board, changes, cite, compare, copy_summary, glance, is_steamdb, report_summary, s, section_nav, top_bets};
use super::reports::Store;
use super::text::{fmt_int, js_num, js_round, to_fixed, uri_encode};
use super::trends_page::{hl_markup, steamdb_app};

fn pct(x: f64) -> String {
    format!("{}%", js_num(js_round(x * 100.0)))
}

fn level(l: &str) -> (&'static str, &'static str) {
    match l {
        "strong" => ("Strong", "v-build"),
        "good" => ("Good", "v-consider"),
        _ => ("Weak", "v-careful"),
    }
}
fn level_rank(l: &str) -> i64 {
    match l {
        "strong" => 2,
        "good" => 1,
        _ => 0,
    }
}
fn kind_label(k: &str) -> &'static str {
    if k == "data" {
        "Data"
    } else {
        "Opinion"
    }
}
fn texts(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// components/Hl.tsx splitLede: the first sentence (30+ characters) and the rest.
pub fn split_lede(text: &str) -> (String, String) {
    let re = fancy_regex::Regex::new(r#"^(.+?[.!?])\s+(?=["'(\[]?[A-Z0-9$])"#).unwrap();
    match re.captures(text).ok().flatten() {
        Some(c) if c.get(1).map(|m| m.as_str().chars().count() >= 30).unwrap_or(false) => {
            let all = c.get(0).unwrap();
            (c.get(1).unwrap().as_str().to_string(), text[all.end()..].to_string())
        }
        _ => (text.to_string(), String::new()),
    }
}

fn tiles(m: Option<&ChinaMeasured>, r: &Value) -> Markup {
    let mut t: Vec<(String, String, String, Option<String>)> = vec![];
    if let Some(m) = m {
        if let Some(ts) = &m.top_share {
            t.push(("Reviews in Chinese".into(), pct(ts.share), format!("median for weekly top sellers · {} games", ts.n), Some("Share of a game's Steam reviews written in Simplified Chinese (Valve data)".into())));
        }
        if let Some((yes, of)) = m.support_top {
            t.push(("Top sellers in Chinese".into(), pct(yes as f64 / of as f64), format!("{} of {} support Simplified Chinese", yes, of), None));
        }
        if let Some(((w, _), (wo, _))) = m.pace.filter(|p| p.1 .0 > 0.0) {
            t.push(("New releases with Chinese".into(), format!("{}×", to_fixed(w / wo, 1)), "the review pace of those without".into(), Some("Median reviews per day since release, popular new indie releases".into())));
        }
    }
    for n in arr(&r["numbers"]) {
        if t.len() >= 4 {
            break;
        }
        t.push((s(n, "label").into(), s(n, "value").into(), s(n, "note").into(), None));
    }
    let (mut rising, mut steady, mut cooling) = (0, 0, 0);
    for c in arr(&r["categories"]) {
        match s(c, "trend") {
            "rising" => rising += 1,
            "steady" => steady += 1,
            "cooling" => cooling += 1,
            _ => {}
        }
    }
    if t.len() < 4 && rising + steady + cooling > 0 {
        t.push(("Category momentum".into(), format!("{} rising", rising), format!("{} steady · {} cooling", steady, cooling), None));
    }
    html! {
        @if !t.is_empty() {
            div.tiles {
                @for (label, value, sub, title) in t.iter().take(4) {
                    div.tile title=[title.as_deref()] {
                        span.tile-label { (label) }
                        span class=(format!("tile-value num{}", if value.encode_utf16().count() > 12 { " tile-long" } else { "" })) { (value) }
                        span.tile-sub { (sub) }
                    }
                }
            }
        }
    }
}

fn chinese_tags_block(m: Option<&ChinaMeasured>) -> Option<Markup> {
    let m = m?;
    let rows: Vec<_> = m.by_tag.iter().take(6).collect();
    if rows.is_empty() {
        return None;
    }
    let max = if rows[0].1 != 0.0 { rows[0].1 } else { 1.0 };
    Some(html! {
        div.glance-block {
            h3.glance-h { "Where Chinese players review most" }
            p.glance-sub { (format!("Median share of reviews in Simplified Chinese, by Steam tag ({} games, Valve data)", m.games)) }
            ul.tagbars {
                @for (tag, share, n) in &rows {
                    li title=(format!("{}: {} across {} games", tag, pct(*share), n)) {
                        span.tagbar-name { (tag) }
                        span.tagbar-track { span style=(format!("width:{}%", js_num((share / max) * 100.0))) {} }
                        span.tagbar-val.num { (pct(*share)) }
                    }
                }
            }
        }
    })
}

/// components/ChinaCharts.tsx TagShareBars.
fn tag_share_bars(rows: &[(String, f64, usize)]) -> Markup {
    let shown: Vec<_> = rows.iter().take(12).collect();
    let top = {
        let x = shown.iter().map(|r| r.1).fold(f64::NEG_INFINITY, f64::max);
        0.1f64.max((x / 0.1).ceil() * 0.1)
    };
    html! {
        div.cn-bars role="list" {
            @for (tag, share, n) in &shown {
                div.cn-bar-row role="listitem" title=(format!("{}: median {} of reviews in Simplified Chinese across {} games", tag, pct(*share), n)) {
                    span.cn-bar-label { (tag) }
                    span.cn-bar-track { span.cn-bar style=(format!("width:{}%", js_num((share / top) * 100.0))) {} }
                    span.cn-bar-val.num { (pct(*share)) span.muted { (format!(" · {}", n)) } }
                }
            }
            p.lp-key { span { (format!("Median share of a game's reviews written in Simplified Chinese · number of games measured. Scale 0–{}.", pct(top))) } }
        }
    }
}

/// components/ChinaCharts.tsx PaceCompare.
fn pace_compare(with: (f64, usize), without: (f64, usize)) -> Markup {
    let top = with.0.max(without.0).max(0.1);
    let ratio = if without.0 > 0.0 { with.0 / without.0 } else { 0.0 };
    html! {
        div.cn-pace {
            p.cn-pace-head { @if ratio > 0.0 { b.num { (to_fixed(ratio, 1)) "×" } " the review pace" } }
            @for (label, (pace, n)) in [("With Simplified Chinese", with), ("Without", without)] {
                div.cn-bar-row title=(format!("{}: median {} reviews/day across {} new indie releases", label, fmt_pace(pace), n)) {
                    span.cn-bar-label { (label) }
                    span.cn-bar-track { span.cn-bar style=(format!("width:{}%", js_num((pace / top) * 100.0))) {} }
                    span.cn-bar-val.num { (fmt_pace(pace)) "/day" span.muted { (format!(" · {}", n)) } }
                }
            }
            p.lp-key { span { "Median reviews per day since release, popular new indie releases · number of games. Games that add Chinese are often bigger productions too, so read it as a pattern, not proof." } }
        }
    }
}

fn tier(t: &str) -> String {
    match t {
        "indie" => "Indie".into(),
        "aa" => "AA".into(),
        "aaa" => "AAA".into(),
        "f2p" => "Free-to-play".into(),
        x => x.into(),
    }
}
fn tier_rank(t: &str) -> i64 {
    match t {
        "indie" => 0,
        "aa" => 1,
        _ => 2,
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let all = list_china(root);
    let state = desk_state();
    let done: Vec<&Value> = all.iter().filter(|c| c["state"] == "done" && c["result"].is_object()).collect();
    let requested = super::text::query_get(query, "week").and_then(|w| get_china(root, &w));
    let selected: Option<Value> = requested.filter(|r| r["state"] == "done" && r["result"].is_object()).or_else(|| done.first().map(|v| (*v).clone()));
    let is_latest = selected.as_ref().map(|sel| done.first().map(|d| d["week"] == sel["week"]).unwrap_or(false)).unwrap_or(true);
    let prev: Option<&Value> = selected.as_ref().and_then(|sel| done.iter().find(|c| s(c, "week") < s(sel, "week")).copied());
    let empty = Value::Null;
    let r: Option<&Value> = selected.as_ref().map(|sel| &sel["result"]);
    let generated_at = selected.as_ref().map(|sel| sel["finishedAt"].as_str().or(sel["createdAt"].as_str()).unwrap_or("").to_string()).unwrap_or_default();
    let cats: Vec<Value> = r.map(|r| r["categories"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
    let cmp = match (r, prev) {
        (Some(_), Some(p)) => Some(compare(&cats, p["result"]["categories"].as_array().map(|a| &a[..]).unwrap_or(&[]), p["finishedAt"].as_str().or(p["createdAt"].as_str()).unwrap_or(""))),
        _ => None,
    };
    let now = dates::now_ms();
    let cat_tags: Vec<(String, Option<Vec<String>>)> = cats.iter().map(|c| (s(c, "name").to_string(), c["steamTags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()))).collect();
    let m = china_measured(store, now, &cat_tags);
    let ai = ai_measured(store, now);
    let art = match r {
        Some(r) => {
            let ids: Vec<i64> = cats.iter().flat_map(|c| arr(&c["examples"]).into_iter().map(|e| e["appid"].as_i64().unwrap_or(0))).chain(arr(&r["breakouts"]).into_iter().map(|b| b["appid"].as_i64().unwrap_or(0))).collect();
            get_art(root, &ids)
        }
        None => HashMap::new(),
    };
    let running = state.busy_china || all.iter().any(|c| c["state"] == "running");
    let last_failed = all.first().filter(|c| c["state"] == "failed");
    let sources = r.map(|r| &r["sources"]).unwrap_or(&empty);
    let source_count = sources.as_array().map(|a| a.len()).unwrap_or(0);
    let (lede, rest) = r.map(|r| split_lede(s(r, "headline"))).unwrap_or_default();
    let today = dates::fmt_day(now.div_euclid(dates::DAY_MS));
    let upcoming = r.map(|r| arr(&r["events"]).iter().any(|e| e["endDate"].as_str().or(e["date"].as_str()).unwrap_or("") >= today.as_str())).unwrap_or(false);
    let has = |k: &str| r.map(|r| !arr(&r[k]).is_empty()).unwrap_or(false);
    let changed = r.map(|r| texts(&r["changed"])).unwrap_or_default();
    let china_lines: HashMap<String, (f64, usize)> = m.by_category.iter().map(|(k, v)| (k.clone(), (v.share, v.n))).collect();

    let mut nav: Vec<(&str, &str)> = vec![];
    if r.is_some() {
        nav.push(("answer", "Short answer"));
    }
    if cmp.is_some() || !changed.is_empty() {
        nav.push(("changes", "What changed"));
    }
    if !cats.is_empty() {
        nav.push(("board", "Categories"));
    }
    nav.push(("measured", "Measured"));
    nav.push(("ai", "AI"));
    if has("blend") {
        nav.push(("blend", "China & West"));
    }
    if has("breakouts") {
        nav.push(("breakouts", "Breakouts"));
    }
    if has("likes") {
        nav.push(("rewards", "Deep dive"));
    }
    if r.is_some() && (has("recommendations") || has("niches")) {
        nav.push(("next", "Next steps"));
    }
    if r.is_some() {
        nav.push(("market", "Key numbers"));
    }
    if has("channels") {
        nav.push(("channels", "Channels"));
    }
    if r.is_some() {
        nav.push(("sources", "Sources"));
    }
    let kind_span = |k: &str| html! { span class=(format!("kind kind-{}", k)) { (kind_label(k)) } };

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "China" } p.muted { "Chinese players on Steam: which kinds of games to bring them, what they reward and refund, and how to reach them alongside Western players." } }
                }
                div.controls {
                    a.nav-link href="/" { "← Daily report" }
                    (runner(Runner { job: "china", start_url: "/api/china", start_body: json!({}), poll_url: "/api/china".into(), poll_key: "research", running, label: if r.is_some() { "Research again now" } else { "Research the Chinese market" }, note: "About 10–20 minutes on your Claude subscription. You can leave this page.", passcode: state.passcode, passcode_prompt: "Passcode:", disabled_reason: state.disabled_reason(), verb: "Researching" }))
                }
            }
            @if let (Some(sel), Some(r)) = (&selected, r) {
                div.meta-bar {
                    span.meta-status title=(fmt_date(&generated_at)) {
                        i class=(if is_latest { "meta-dot" } else { "meta-dot old" }) aria-hidden="true" {}
                        b { "China research" } " " (relative(&generated_at))
                    }
                    @if done.len() > 1 {
                        span.meta-item.cn-weeks {
                            "Earlier: "
                            @for (i, c) in done.iter().filter(|c| c["week"] != sel["week"]).take(4).enumerate() {
                                span { @if i > 0 { " · " } a href=(format!("/china?week={}", s(c, "week"))) { (pacific_short(c["finishedAt"].as_str().or(c["createdAt"].as_str()).unwrap_or(""))) } }
                            }
                        }
                    }
                    span.meta-item { "↻ Weekly, after the weekly review" }
                    span.meta-item { (source_count) " sources" }
                    span.meta-item { (copy_summary(&report_summary(s(r, "headline"), &cats, &changed, &pacific_short(&generated_at)).replacen("Steam Trend Desk,", "Steam Trend Desk China,", 1))) }
                }
            }
            @if nav.len() > 1 { (section_nav(&nav)) }
            @if !state.claude_ok { p.banner.warn { b { "Research is paused." } " " (state.claude_message.clone().unwrap_or_default()) } }
            @if let Some(f) = last_failed {
                p.banner.warn { b { "The latest China research didn't finish" (if r.is_some() { " (showing the one before)" } else { "" }) "." } " " (s(f, "error")) }
            }
            @if r.is_some() && !is_latest { p.banner { "You're viewing earlier China research. " a href="/china" { "Go to the latest" } "." } }
            @if let Some(r) = r {
                section.hero id="answer" {
                    p.eyebrow { "For your game in China: the short answer" }
                    div.hero-top {
                        div {
                            p.lede { (hl_markup(&lede)) }
                            @if !rest.is_empty() { p.lede-rest { (hl_markup(&rest)) } }
                            @if !s(r, "summary").is_empty() { p.lede-rest { (hl_markup(s(r, "summary"))) } }
                        }
                        (tiles(Some(&m), r))
                    }
                    (top_bets(&cats, &art))
                    div.hero-grid {
                        div {
                            h3.glance-h { "Key facts" }
                            @if has("tldr") {
                                ul.tldr { @for t in texts(&r["tldr"]) { li { (hl_markup(&t)) } } }
                            } @else {
                                ul.tldr { @for n in arr(&r["numbers"]) { li { b { (s(n, "label")) ":" } " " (hl_markup(&format!("{}. {}", s(n, "value"), s(n, "note")))) } } }
                            }
                        }
                        (glance(&cats, &[], chinese_tags_block(Some(&m))))
                    }
                }
            } @else {
                section.hero id="answer" {
                    p.eyebrow { "For your game in China" }
                    p.lede { "The China research hasn't run yet." }
                    p.lede-rest { "It runs once a week, right after the weekly review: which kinds of games to bring to Chinese players, what they reward and refund, the culture, what works in both China and the West, breakouts, channels, events and pricing. Start it now with the button above (about 10–20 minutes on your Claude subscription)." }
                }
            }
            @if r.is_some() {
                (changes("Since the last China research", &changed, cmp.as_ref(), prev.map(|p| format!("/china?week={}", s(p, "week"))).as_deref(), "China research"))
            }
            @if !cats.is_empty() {
                section.panel.board id="board" {
                    h2 { "Categories to look at for Chinese players" }
                    p.muted.small { "Each kind of game is scored for a solo Western indie selling to Chinese players on Steam, best bet first. Prices are in yuan. Game names link to SteamDB." }
                    @if !m.by_category.is_empty() {
                        p.muted.small.cm-note {
                            span.kind.kind-data { "Measured" }
                            (format!(" The “China” line on a card is Valve's own number, not the researcher's: the median share of reviews written in Simplified Chinese for measured games carrying the category's Steam tags (shown with {}+ games).", MIN_GAMES))
                        }
                    }
                    (category_board(&cats, sources, &art, &china_lines, &HashMap::new(), &[], false))
                }
            }
            section.panel id="measured" {
                div.lp-head { h2 { "Measured on Steam" } span.kind.kind-data { "Data" } }
                @if m.games > 0 {
                    p.muted.small { (format!("Valve's own numbers, not research: for {} weekly top sellers and popular new indie releases with {}+ reviews, seen in {} daily snapshot{} over the last {} days, how many of their reviews are written in Simplified Chinese.", m.games, MIN_REVIEWS, m.snapshots, if m.snapshots == 1 { "" } else { "s" }, m.window_days)) }
                    div.tiles.cn-tiles {
                        @if let Some(t) = &m.top_share { div.tile { span.tile-label { "Top sellers" } span.tile-value.num { (pct(t.share)) } span.tile-sub { (format!("median share of reviews in Chinese · {} games", t.n)) } } }
                        @if let Some(t) = &m.new_share { div.tile { span.tile-label { "New indie releases" } span.tile-value.num { (pct(t.share)) } span.tile-sub { (format!("median share of reviews in Chinese · {} games", t.n)) } } }
                        @if let Some((yes, of)) = m.support_top {
                            div.tile {
                                span.tile-label { "Top sellers in Chinese" }
                                span.tile-value.num { (pct(yes as f64 / of as f64)) }
                                span.tile-sub { (format!("{} of {} support Simplified Chinese{}", yes, of, m.support_new.map(|(y, o)| format!(" · new indie: {} of {}", y, o)).unwrap_or_default())) }
                            }
                        }
                    }
                    div.grid-2.lp-two.cn-two {
                        div {
                            h3.glance-h { "Where Chinese players review most, by tag" }
                            @if !m.by_tag.is_empty() { (tag_share_bars(&m.by_tag)) } @else { p.muted { "Needs a few more games per tag." } }
                        }
                        div {
                            h3.glance-h { "New releases with Simplified Chinese" }
                            @if let Some((w, wo)) = m.pace { (pace_compare(w, wo)) } @else { p.muted { "Needs a few new releases with and without Simplified Chinese." } }
                            @if !m.wanted.is_empty() {
                                h3.glance-h.cn-sub { "Big Chinese audiences, no Chinese yet" }
                                p.muted.small { "Games with many Chinese reviews but no Simplified Chinese support: players buy them anyway, and usually ask for it." }
                                ul.cn-wanted { @for g in &m.wanted { li { a href=(steamdb_app(g.appid)) target="_blank" rel="noreferrer" { (g.name) } span.num { (pct(g.share)) } } } }
                            }
                        }
                    }
                    @if !m.top_games.is_empty() {
                        h3.glance-h.cn-sub { "Most reviewed in Chinese" }
                        div.cn-table-wrap {
                            table.cn-table {
                                thead { tr { th { "Game" } th { "Reviews in Chinese" } th { "Chinese" } th { "Price US" } th { "Price China" } } }
                                tbody {
                                    @for g in &m.top_games {
                                        tr {
                                            td { a href=(steamdb_app(g.appid)) target="_blank" rel="noreferrer" { (g.name) } span.muted.small.cn-hide-sm { " " (if g.top { "top seller" } else { "new indie" }) } }
                                            td {
                                                span.cn-mini.cn-hide-sm aria-hidden="true" { span style=(format!("width:{}%", js_num(g.share * 100.0))) {} }
                                                span.num { (pct(g.share)) }
                                                span.muted.small.num.cn-hide-sm { " of " (fmt_int(g.total as i64)) }
                                            }
                                            td { @match g.supported { None => span.muted { "?" }, Some(true) => "Yes", Some(false) => span.muted { "No" } } }
                                            td.num { (g.price.clone().filter(|p| !p.is_empty()).unwrap_or_else(|| "–".into())) }
                                            td.num { (g.price_cn.clone().filter(|p| !p.is_empty()).unwrap_or_else(|| "–".into())) }
                                        }
                                    }
                                }
                            }
                        }
                    }
                } @else {
                    p.muted { "The Chinese numbers come with each daily report from now on (Simplified Chinese reviews, language support and Chinese store prices for the games in the store lists). They'll show here after the next one." }
                }
            }
            (ai_panel(Some(&ai), true))
            @if let Some(r) = r.filter(|_| has("blend")) {
                section.panel id="blend" {
                    h2 { "What works in China and the West" }
                    p.muted.small { "How well each kind of game does with each audience. Strong in both is where one game grows furthest." }
                    div.cn-table-wrap {
                        table.cn-table.cn-blend {
                            thead { tr { th { "Kind of game" } th { "China" } th { "West" } th { "Why" } } }
                            tbody {
                                @let mut blend = arr(&r["blend"]);
                                @let _ = blend.sort_by_key(|b| -(level_rank(s(b, "china")) + level_rank(s(b, "west"))));
                                @for b in &blend {
                                    @let (cl, cc) = level(s(b, "china"));
                                    @let (wl, wc) = level(s(b, "west"));
                                    tr class=[(s(b, "china") == "strong" && s(b, "west") == "strong").then_some("both")] {
                                        td { b { (s(b, "genre")) } }
                                        td { span class=(format!("vpill {}", cc)) { (cl) } }
                                        td { span class=(format!("vpill {}", wc)) { (wl) } }
                                        td.muted { (s(b, "note")) }
                                    }
                                }
                            }
                        }
                    }
                    @if !arr(&r["mix"]).is_empty() {
                        h3.glance-h.cn-sub { "Growing with both audiences" }
                        ol.recs { @for (i, x) in arr(&r["mix"]).iter().enumerate() { li { span.rec-n.num aria-hidden="true" { (i + 1) } span { b { (s(x, "title")) "." } " " (hl_markup(s(x, "detail"))) } } } }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("breakouts")) {
                section.panel id="breakouts" {
                    h2 { "Breakouts with Chinese players" }
                    p.muted.small { "Games Chinese players took to recently, Western indies first; bigger games are shown only as context." }
                    div.cards {
                        @let mut bs = arr(&r["breakouts"]);
                        @let _ = bs.sort_by_key(|b| tier_rank(s(b, "tier")));
                        @for b in &bs {
                            @let appid = b["appid"].as_i64().filter(|a| *a != 0);
                            article.card {
                                header { h3 { (s(b, "name")) } span class=(format!("tag tier-{}", s(b, "tier"))) { (tier(s(b, "tier"))) } }
                                @if !s(b, "price").is_empty() { p.price.num { (s(b, "price")) } }
                                p { (hl_markup(s(b, "note"))) }
                                p.card-links {
                                    a href=(appid.map(steamdb_app).unwrap_or_else(|| format!("https://steamdb.info/search/?a=app&q={}", uri_encode(s(b, "name"))))) target="_blank" rel="noreferrer" { "SteamDB" }
                                    @if let Some(a) = appid { a href=(format!("https://store.steampowered.com/app/{}/", a)) target="_blank" rel="noreferrer" { "Store" } }
                                }
                            }
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("likes")) {
                section.panel.section id="rewards" {
                    h2 { "What Chinese players reward" }
                    ul.findings {
                        @for l in arr(&r["likes"]) {
                            li {
                                (kind_span(s(l, "kind")))
                                span {
                                    b { (s(l, "title")) "." } " " (hl_markup(s(l, "detail")))
                                    @if !texts(&l["examples"]).is_empty() { span.muted { " e.g. " (texts(&l["examples"]).join(", ")) "." } }
                                    (cite(&l["sources"], sources))
                                }
                            }
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("refunds")) {
                section.panel.section id="refunds" {
                    h2 { "What gets refunded or reviewed badly" }
                    ul.findings {
                        @for x in arr(&r["refunds"]) {
                            li {
                                (kind_span(s(x, "kind")))
                                span {
                                    b { (s(x, "trigger")) "." } " " (hl_markup(s(x, "detail")))
                                    (cite(&x["sources"], sources))
                                    @if !s(x, "avoid").is_empty() { span.cn-avoid { b { "Avoid it:" } " " (s(x, "avoid")) } }
                                }
                            }
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("vibe")) {
                section.panel.section id="culture" {
                    h2 { "The player culture" }
                    ul.findings {
                        @for v in arr(&r["vibe"]) {
                            li { (kind_span(s(v, "kind"))) span { b { (s(v, "title")) "." } " " (hl_markup(s(v, "detail"))) (cite(&v["sources"], sources)) } }
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("recommendations") || has("niches") || has("avoid")) {
                div.grid-2 id="next" {
                    @if has("recommendations") {
                        section.panel.next-steps {
                            h2 { "Your next steps for China" }
                            ol.recs { @for (i, x) in texts(&r["recommendations"]).iter().enumerate() { li { span.rec-n.num aria-hidden="true" { (i + 1) } span { (hl_markup(x)) } } } }
                        }
                    }
                    @if has("niches") || has("avoid") {
                        section.panel {
                            h2 { "Underserved for Chinese players" }
                            ul.niches { @for n in arr(&r["niches"]) { li { b { (s(n, "name")) } span { (hl_markup(s(n, "why"))) } } } }
                            @if has("avoid") {
                                h3.avoid-h { "Avoid for China" }
                                ul.avoid { @for a in texts(&r["avoid"]) { li { (a) } } }
                            }
                        }
                    }
                }
            }
            @if let Some(r) = r {
                div.grid-2 id="market" {
                    section.panel {
                        h2 { "Market context: key numbers" }
                        dl.metrics {
                            @for n in arr(&r["numbers"]) {
                                div.metric {
                                    dt { (s(n, "label")) " " (kind_span(s(n, "kind"))) }
                                    dd.metric-value { (hl_markup(s(n, "value"))) (cite(&n["sources"], sources)) }
                                    dd.metric-imp { (s(n, "note")) }
                                }
                            }
                        }
                    }
                    section.panel id="events" {
                        h2 { "Coming up for Chinese players" }
                        @match events_strip(&r["events"], None, 16, None).filter(|_| upcoming) {
                            Some(strip) => (strip),
                            None => @if !upcoming { p.muted { "No dated events in the next weeks in this research." } },
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|r| has("channels") || !s(&r["pricing"], "advice").is_empty() || has("localization")) {
                div.grid-2 id="channels" {
                    @if has("channels") {
                        section.panel {
                            h2 { "Where to reach them" }
                            ul.niches { @for c in arr(&r["channels"]) { li { b { (s(c, "name")) } span { (s(c, "what")) " " span.muted { "How: " (s(c, "how")) } } } } }
                        }
                    }
                    section.panel id="pricing" {
                        h2 { "Pricing and Simplified Chinese" }
                        @if !s(&r["pricing"], "advice").is_empty() {
                            p { (kind_span(s(&r["pricing"], "kind"))) " " (hl_markup(s(&r["pricing"], "advice"))) (cite(&r["pricing"]["sources"], sources)) }
                        }
                        @if has("localization") {
                            h3.glance-h.cn-sub { "Localization checklist" }
                            ul.cn-check { @for l in texts(&r["localization"]) { li { (l) } } }
                        }
                    }
                }
            }
            @if r.is_some() && source_count > 0 {
                section.panel id="sources" {
                    h2 { "Sources" }
                    p.muted.small { "Includes Chinese-language sources. Revenue and unit figures are third-party estimates." }
                    ol.sources {
                        @for (i, src) in arr(sources).iter().enumerate() {
                            li id=(format!("src-{}", i + 1)) class=[is_steamdb(s(src, "url")).then_some("sdb")] {
                                a href=(s(src, "url")) target="_blank" rel="noreferrer" { (s(src, "title")) }
                                span.host { (host_of(s(src, "url"))) }
                            }
                        }
                    }
                }
            }
            @if let Some(r) = r.filter(|_| has("caveats")) {
                footer.caveats { h2 { "Caveats" } ul { @for c in texts(&r["caveats"]) { li { (c) } } } }
            }
        }
    };
    page("China · Steam Trend Desk", &["launch", "weekly", "china"], main)
}
