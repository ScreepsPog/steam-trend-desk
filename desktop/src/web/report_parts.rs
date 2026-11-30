//! The daily report's components, shared by the report page and the China page: ports of
//! components/CategoryBoard.tsx, Glance.tsx (TopBets, the board at a glance, GlanceTiles), Changes.tsx
//! (with lib/compare.ts compareReports and its Steam-list changes), SectionNav.tsx, CopySummary.tsx,
//! Cite.tsx and AiPanel.tsx (the React versions, removed in 4.0). Categories are read straight from the research JSON. ui/desk.js makes the board's filter
//! and fold-outs, the section bar and the copy button work.

use maud::{html, Markup};
use serde_json::Value;
use std::collections::HashMap;

use super::art::Art;
use super::china_data::{ai_level, ai_use_label, AiGroup, AiMeasured, MIN_AI_GAMES};
use super::dates::{fmt_date, relative};
use super::measured::{fmt_pace, measured_strip, TagMeasure};
use super::parts::{host_of, watch_star};
use super::reports::Verdict;
use super::text::{fmt_compact, fmt_int, js_num, js_round, median, similar, to_fixed, uri_encode};
use super::trends_page::{hl_markup, pill, steamdb_app};

pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
pub fn arr(v: &Value) -> Vec<&Value> {
    v.as_array().map(|a| a.iter().collect()).unwrap_or_default()
}
fn verdict(c: &Value) -> Option<Verdict> {
    Verdict::parse(s(c, "verdict"))
}

pub fn is_steamdb(url: &str) -> bool {
    let h = host_of(url);
    h == "steamdb.info" || h.ends_with(".steamdb.info")
}

/// components/Cite.tsx: [3][12] links to sources; SteamDB ones highlighted.
pub fn cite(ids: &Value, sources: &Value) -> Markup {
    let ids: Vec<i64> = ids.as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
    html! {
        @if !ids.is_empty() {
            span.cites {
                @for i in &ids {
                    @let src = &sources[*i as usize];
                    @if src.is_object() {
                        a href=(s(src, "url")) target="_blank" rel="noreferrer" title=(s(src, "title")) class=(if is_steamdb(s(src, "url")) { "cite sdb" } else { "cite" }) { (i + 1) }
                    }
                }
            }
        }
    }
}

const VERDICTS: [(Verdict, &str); 4] = [
    (Verdict::Build, "Strong bet for a small team now"),
    (Verdict::Consider, "Good with the right scope"),
    (Verdict::Careful, "Demand, but crowded or risky"),
    (Verdict::Avoid, "Poor odds without a standout hook"),
];

fn sdb_link(name: &str, appid: Option<i64>) -> String {
    match appid.filter(|a| *a != 0) {
        Some(a) => format!("https://steamdb.info/app/{}/charts/", a),
        None => format!("https://steamdb.info/search/?a=app&q={}", uri_encode(name)),
    }
}

fn examples(c: &Value) -> Vec<(String, Option<i64>, String)> {
    arr(&c["examples"]).iter().map(|e| (s(e, "name").to_string(), e["appid"].as_i64(), s(e, "note").to_string())).collect()
}

/// components/CategoryBoard.tsx (filter "all", nothing unfolded: the state it first draws in).
/// `measured`/`watched` are the daily board's (Valve review pace per category, followed names); the China
/// board passes none and `watchable` false.
pub fn category_board(categories: &[Value], sources: &Value, art: &HashMap<i64, Art>, china: &HashMap<String, (f64, usize)>, measured: &HashMap<String, Option<TagMeasure>>, watched: &[String], watchable: bool) -> Markup {
    let count = |v: Verdict| categories.iter().filter(|c| verdict(c) == Some(v)).count();
    html! {
        div data-board="" {
            div.chips role="tablist" aria-label="Filter categories by verdict" {
                button role="tab" aria-selected="true" class="chip on" data-filter="all" { "All " span { (categories.len()) } }
                @for (v, blurb) in VERDICTS {
                    button role="tab" aria-selected="false" title=(blurb) class=(format!("chip v-{}", v.id())) data-filter=(v.id()) disabled[count(v) == 0] { (v.label()) " " span { (count(v)) } }
                }
            }
            div.cats {
                @for c in categories.iter().filter(|c| verdict(c).is_some()) {
                    @let v = verdict(c).unwrap();
                    @let name = s(c, "name");
                    @let ex = examples(c);
                    article class=(format!("cat v-{}", v.id())) data-verdict=(v.id()) {
                        (cat_art(&ex, art))
                        header {
                            span.cat-badges {
                                span class=(format!("vbadge v-{}", v.id())) { (v.label()) }
                                @if let Some((cls, label)) = match s(c, "confidence") { "high" => Some(("high", "High confidence")), "medium" => Some(("medium", "Medium confidence")), "low" => Some(("low", "Low confidence")), _ => None } {
                                    span class=(format!("conf c-{}", cls)) title="How well the evidence supports this verdict" { (label) }
                                }
                            }
                            span.cat-head-end {
                                @if let Some((t, label)) = match s(c, "trend") { "rising" => Some(("rising", "▲ Rising")), "steady" => Some(("steady", "■ Steady")), "cooling" => Some(("cooling", "▼ Cooling")), _ => None } {
                                    span class=(format!("trend t-{}", t)) { (label) }
                                }
                                @if watchable { (watch_star("category", name, None, watched.iter().any(|w| *w == name.trim().to_lowercase()))) }
                            }
                        }
                        h3 { (name) }
                        p.cat-pitch { (hl_markup(s(c, "pitch"))) (cite(&c["sources"], sources)) }
                        dl.cat-stats {
                            @if !s(c, "odds").is_empty() { div.wide { dt { "Odds / demand" } dd { (hl_markup(s(c, "odds"))) } } }
                            @if !s(c, "price").is_empty() { div { dt { "Price" } dd.num { (s(c, "price")) } } }
                            @if !s(c, "scope").is_empty() { div { dt { "Scope" } dd { (s(c, "scope")) } } }
                        }
                        @let m = measured.get(name).and_then(|m| m.as_ref());
                        @if let Some(m) = m { (measured_strip(m, "new-indie median")) }
                        @if let Some((share, n)) = china.get(name) {
                            p.cat-china title=(format!("Median share of reviews written in Simplified Chinese, across {} measured games with these tags", n)) {
                                a href="/china#measured" {
                                    "China: " span.cn-mini aria-hidden="true" { span style=(format!("width:{}%", js_num(share * 100.0))) {} }
                                    b.num { (js_num(js_round(share * 100.0))) "%" } (format!(" of reviews in Chinese · {} games", n))
                                }
                            }
                        }
                        @let flip = s(c, "flipIf");
                        @if !s(c, "winningHook").is_empty() || !s(c, "risks").is_empty() || !s(c, "engineFit").is_empty() || !flip.is_empty() || !ex.is_empty() || m.map(|m| !m.fastest.is_empty()).unwrap_or(false) {
                            button.cat-toggle type="button" aria-expanded="false" data-more=(if flip.is_empty() { "Hook, risks and examples ▾" } else { "Hook, risks and what would change it ▾" }) {
                                (if flip.is_empty() { "Hook, risks and examples ▾" } else { "Hook, risks and what would change it ▾" })
                            }
                        }
                        div.cat-more {
                            @if !s(c, "winningHook").is_empty() { p.cat-line { b { "Winning hook" } " " (s(c, "winningHook")) } }
                            @if !s(c, "risks").is_empty() { p.cat-line { b { "Risks" } " " (s(c, "risks")) } }
                            @if !s(c, "engineFit").is_empty() { p.cat-line { b { "Engine fit" } " " (s(c, "engineFit")) } }
                            @if !flip.is_empty() { p.cat-line.cat-flip { b { "Would change if" } " " (flip) } }
                            @if let Some(m) = m.filter(|m| !m.fastest.is_empty()) {
                                p.cat-line {
                                    b { "Fastest new releases" } " "
                                    @for (i, (appid, fname, pace, reviews)) in m.fastest.iter().enumerate() {
                                        span {
                                            @if i > 0 { " · " }
                                            a.cm-app href=(sdb_link(fname, Some(*appid))) target="_blank" rel="noreferrer" title=(format!("{} reviews · open on SteamDB", fmt_int(*reviews as i64))) { (fname) }
                                            " " span.num { (fmt_pace(*pace)) "/day" }
                                        }
                                    }
                                }
                            }
                            @if !ex.is_empty() {
                                ul.cat-ex {
                                    @for (n, id, note) in &ex {
                                        li { a href=(sdb_link(n, *id)) target="_blank" rel="noreferrer" title="Open on SteamDB" { (n) } @if !note.is_empty() { span { " · " (note) } } }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

fn cat_art(ex: &[(String, Option<i64>, String)], art: &HashMap<i64, Art>) -> Markup {
    let shown: Vec<_> = ex.iter().filter(|e| e.1.and_then(|a| art.get(&a)).and_then(|a| a.capsule.as_ref()).is_some()).take(3).collect();
    html! {
        @if !shown.is_empty() {
            div.cat-art style=(format!("--n:{}", shown.len())) {
                @for e in &shown {
                    a href=(sdb_link(&e.0, e.1)) target="_blank" rel="noreferrer" class="topbet-shot" title=(format!("{} on SteamDB", e.0)) {
                        img src=(art[&e.1.unwrap()].capsule.as_deref().unwrap_or("")) alt=(e.0) loading="lazy";
                        span.topbet-shot-name { (e.0) }
                    }
                }
            }
        }
    }
}

/// lib/summary.ts topBets: up to 3 Build categories, else the first 3 Consider ones.
pub fn top_bets_of(cats: &[Value]) -> (Vec<&Value>, bool) {
    let build: Vec<&Value> = cats.iter().filter(|c| verdict(c) == Some(Verdict::Build)).take(3).collect();
    if !build.is_empty() {
        (build, true)
    } else {
        (cats.iter().filter(|c| verdict(c) == Some(Verdict::Consider)).take(3).collect(), false)
    }
}

/// components/Glance.tsx TopBets.
pub fn top_bets(cats: &[Value], art: &HashMap<i64, Art>) -> Markup {
    let (bets, all_build) = top_bets_of(cats);
    html! {
        @if !bets.is_empty() {
            div.topbets {
                h3.glance-h { (if all_build { "Best bets right now" } else { "Closest to a safe bet right now" }) }
                ol.topbets-list {
                    @for (i, c) in bets.iter().enumerate() {
                        @let v = verdict(c).unwrap();
                        @let ex = examples(c);
                        @let shown: Vec<_> = ex.iter().filter(|e| e.1.and_then(|a| art.get(&a)).and_then(|a| a.capsule.as_ref()).is_some()).take(3).collect();
                        li class=(format!("topbet v-{}", v.id())) {
                            a.topbet-link href="#board" {
                                @if shown.is_empty() { span.topbet-art.empty aria-hidden="true" {} } @else {
                                    span.topbet-art style=(format!("--n:{}", shown.len())) {
                                        @for e in &shown { span.topbet-shot title=(e.0) { img src=(art[&e.1.unwrap()].capsule.as_deref().unwrap_or("")) alt=(e.0) loading="lazy"; span.topbet-shot-name { (e.0) } } }
                                    }
                                }
                                span.topbet-rank.num { (i + 1) }
                                span.topbet-head {
                                    (pill(v))
                                    @if let Some(icon) = match s(c, "trend") { "rising" => Some("▲"), "steady" => Some("■"), "cooling" => Some("▼"), _ => None } {
                                        span class=(format!("trend t-{}", s(c, "trend"))) { (icon) " " (s(c, "trend")) }
                                    }
                                }
                                span.topbet-name { (s(c, "name")) }
                                @if !s(c, "price").is_empty() { span.topbet-price.num { (s(c, "price")) } }
                                @if !s(c, "winningHook").is_empty() { span.topbet-hook { (hl_markup(s(c, "winningHook"))) } }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// components/Glance.tsx Glance: the board at a glance, the tags new indie hits share (`new_indie`: the
/// report's marketSnapshot.newIndie; none for the China research), then `extra`.
pub fn glance(cats: &[Value], new_indie: &[Value], extra: Option<Markup>) -> Markup {
    let total = cats.iter().filter(|c| verdict(c).is_some()).count();
    let counts: Vec<(Verdict, usize)> = Verdict::ALL.iter().map(|v| (*v, cats.iter().filter(|c| verdict(c) == Some(*v)).count())).collect();
    // Tag → games, in first-seen order (a stable sort keeps ties in that order, as in JavaScript).
    let mut tag_games: Vec<(String, Vec<String>)> = vec![];
    for h in new_indie {
        for t in arr(&h["tags"]).iter().filter_map(|t| t.as_str()) {
            if t == "Indie" {
                continue;
            }
            match tag_games.iter_mut().find(|(k, _)| k == t) {
                Some(e) => e.1.push(s(h, "name").to_string()),
                None => tag_games.push((t.to_string(), vec![s(h, "name").to_string()])),
            }
        }
    }
    tag_games.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    tag_games.truncate(6);
    let max_tag = tag_games.first().map(|t| t.1.len()).unwrap_or(1).max(1);
    html! {
        @if total > 0 || !tag_games.is_empty() || extra.is_some() {
            div.glance {
                @if total > 0 {
                    div.glance-block {
                        h3.glance-h { "The board at a glance" }
                        div.vmeter role="img" aria-label=(counts.iter().map(|(v, n)| format!("{} {}", n, v.label())).collect::<Vec<_>>().join(", ")) {
                            @for (v, n) in counts.iter().filter(|c| c.1 > 0) {
                                span class=(format!("vseg v-{}", v.id())) style=(format!("flex-grow:{}", n)) title=(format!("{}: {} of {} categories", v.label(), n, total)) {}
                            }
                        }
                        ul.vlegend {
                            @for (v, n) in &counts {
                                li class=(format!("v-{}{}", v.id(), if *n > 0 { "" } else { " zero" })) { i aria-hidden="true" {} " " (v.label()) " " b.num { (n) } }
                            }
                        }
                    }
                }
                @if !tag_games.is_empty() {
                    div.glance-block {
                        h3.glance-h { "What new indie hits have in common" }
                        p.glance-sub { (format!("Tags on {} popular indie releases from the last 90 days (Steam store)", new_indie.len())) }
                        ul.tagbars {
                            @for (tag, games) in &tag_games {
                                li title=(games.join(", ")) {
                                    span.tagbar-name { (tag) }
                                    span.tagbar-track { span style=(format!("width:{}%", js_num(games.len() as f64 / max_tag as f64 * 100.0))) {} }
                                    span.tagbar-val.num { (games.len()) }
                                }
                            }
                        }
                    }
                }
                @if let Some(x) = extra { (x) }
            }
        }
    }
}

fn price_value(p: &str) -> f64 {
    let m: String = p.chars().skip_while(|c| !(c.is_ascii_digit() || *c == '.' || *c == ',')).take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',').collect();
    m.replace(',', "").parse::<f64>().unwrap_or(f64::NAN)
}

/// components/Glance.tsx GlanceTiles: hit rate, best genre odds, what new indie hits sell at, momentum.
pub fn glance_tiles(report: &Value) -> Markup {
    let cats = arr(&report["categories"]);
    let rates = &report["genreRates"];
    let average = rates["average"].as_f64().unwrap_or(0.0);
    let mut rows = arr(&rates["rows"]);
    rows.sort_by(|a, b| b["rate"].as_f64().unwrap_or(0.0).partial_cmp(&a["rate"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    let hits = arr(&report["marketSnapshot"]["newIndie"]);
    let prices: Vec<f64> = hits.iter().map(|h| h["price"].as_str().map(price_value).unwrap_or(f64::NAN)).filter(|n| *n > 0.0).collect();
    let reviews: Vec<f64> = hits.iter().map(|h| h["reviews"].as_f64().unwrap_or(0.0)).filter(|n| *n > 0.0).collect();
    let mut tiles: Vec<(String, String, String, Option<String>)> = vec![];
    let basis = rates["basis"].as_str().map(String::from);
    if average > 0.0 {
        tiles.push(("Steam-wide hit rate".into(), format!("{}%", js_num(average)), "of releases clear the success bar".into(), basis.clone()));
    }
    if let Some(best) = rows.first() {
        tiles.push(("Best genre odds".into(), format!("{}%", js_num(best["rate"].as_f64().unwrap_or(0.0))), s(best, "genre").to_string(), basis.clone()));
    }
    if !prices.is_empty() {
        let med = median(&prices);
        tiles.push((
            "New indie hits sell at".into(),
            format!("${}", to_fixed(med, if med % 1.0 != 0.0 { 2 } else { 0 })),
            format!("median of {} paid hits{}", prices.len(), if reviews.is_empty() { String::new() } else { format!(", {} reviews typical", fmt_compact(median(&reviews))) }),
            Some("Popular indie releases from the last 90 days, from Steam's store at the time of this report".into()),
        ));
    }
    let count = |t: &str| cats.iter().filter(|c| s(c, "trend") == t).count();
    let (rising, steady, cooling) = (count("rising"), count("steady"), count("cooling"));
    if rising + steady + cooling > 0 {
        tiles.push(("Category momentum".into(), format!("{} rising", rising), format!("{} steady · {} cooling", steady, cooling), None));
    }
    html! {
        @if !tiles.is_empty() {
            div.tiles {
                @for (label, value, sub, title) in &tiles {
                    div.tile title=[title.as_deref()] { span.tile-label { (label) } span.tile-value.num { (value) } span.tile-sub { (sub) } }
                }
            }
        }
    }
}

// ---- lib/compare.ts compareReports (categories only: research has no Steam lists) ----

pub struct Comparison {
    pub prev_at: String,
    pub moves: Vec<(String, Verdict, Verdict)>,
    pub added: Vec<(String, Verdict)>,
    pub dropped: Vec<String>,
    pub renamed: bool,
}

fn norm_name(s: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in s.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

pub fn compare(cur: &[Value], prev: &[Value], prev_at: &str) -> Comparison {
    let cur: Vec<&Value> = cur.iter().filter(|c| verdict(c).is_some()).collect();
    let prev: Vec<&Value> = prev.iter().filter(|c| verdict(c).is_some()).collect();
    let mut pairs: Vec<(usize, usize)> = vec![];
    let mut used = vec![false; prev.len()];
    for exact_only in [true, false] {
        for (ci, c) in cur.iter().enumerate() {
            if pairs.iter().any(|p| p.0 == ci) {
                continue;
            }
            let found = prev.iter().enumerate().find(|(pi, p)| !used[*pi] && if exact_only { norm_name(s(p, "name")) == norm_name(s(c, "name")) } else { similar(s(p, "name"), s(c, "name")) });
            if let Some((pi, _)) = found {
                pairs.push((ci, pi));
                used[pi] = true;
            }
        }
    }
    let mut moves = vec![];
    for (ci, pi) in &pairs {
        let (cv, pv) = (verdict(cur[*ci]).unwrap(), verdict(prev[*pi]).unwrap());
        if cv != pv {
            moves.push((s(cur[*ci], "name").to_string(), pv, cv));
        }
    }
    Comparison {
        prev_at: prev_at.to_string(),
        moves,
        added: cur.iter().enumerate().filter(|(i, _)| !pairs.iter().any(|p| p.0 == *i)).map(|(_, c)| (s(c, "name").to_string(), verdict(c).unwrap())).collect(),
        dropped: prev.iter().enumerate().filter(|(i, _)| !used[*i]).map(|(_, p)| s(p, "name").to_string()).collect(),
        renamed: !cur.is_empty() && !prev.is_empty() && (pairs.len() as f64) < (cur.len().min(prev.len()) as f64) / 2.0,
    }
}

/// lib/compare.ts marketChanges: what moved on Steam's lists between two daily reports (None when either
/// predates the saved Steam lists).
pub struct MarketChanges {
    pub entered_top: Vec<Value>,
    pub new_indie_hits: Vec<Value>,
    /// (app, reviews before, reviews now)
    pub review_jumps: Vec<(Value, f64, f64)>,
}

pub fn market_changes(cur: &Value, prev: &Value) -> Option<MarketChanges> {
    let (a, b) = (&prev["marketSnapshot"], &cur["marketSnapshot"]);
    let list = |m: &Value, k: &str| arr(&m[k]).into_iter().cloned().collect::<Vec<Value>>();
    let (a_top, b_top) = (list(a, "topSellers"), list(b, "topSellers"));
    if !a.is_object() || !b.is_object() || a_top.is_empty() || b_top.is_empty() {
        return None;
    }
    let ids = |apps: &[Value]| apps.iter().filter_map(|x| x["appid"].as_i64()).collect::<std::collections::HashSet<i64>>();
    let prev_top = ids(&a_top);
    let prev_indie = ids(&list(a, "newIndie"));
    let mut before: HashMap<i64, f64> = HashMap::new();
    for x in a_top.iter().chain(list(a, "newIndie").iter()).chain(list(a, "upcomingIndie").iter()) {
        if let (Some(id), Some(r)) = (x["appid"].as_i64(), x["reviews"].as_f64().filter(|r| *r != 0.0)) {
            before.insert(id, r);
        }
    }
    let mut seen = std::collections::HashSet::new();
    let mut jumps: Vec<(Value, f64, f64)> = vec![];
    for x in list(b, "newIndie").iter().chain(b_top.iter()) {
        let Some(id) = x["appid"].as_i64() else { continue };
        let (Some(from), Some(to)) = (before.get(&id).copied(), x["reviews"].as_f64().filter(|r| *r != 0.0)) else { continue };
        if seen.contains(&id) || to <= from {
            continue;
        }
        seen.insert(id);
        jumps.push((x.clone(), from, to));
    }
    jumps.sort_by(|p, q| (q.2 - q.1).partial_cmp(&(p.2 - p.1)).unwrap_or(std::cmp::Ordering::Equal));
    jumps.truncate(6);
    Some(MarketChanges {
        entered_top: b_top.iter().filter(|x| !x["appid"].as_i64().map(|i| prev_top.contains(&i)).unwrap_or(false)).cloned().collect(),
        new_indie_hits: list(b, "newIndie").into_iter().filter(|x| !x["appid"].as_i64().map(|i| prev_indie.contains(&i)).unwrap_or(false)).collect(),
        review_jumps: jumps,
    })
}

fn app_list(apps: &[Value]) -> Markup {
    let max = 6;
    html! {
        span.applist {
            @for (i, a) in apps.iter().take(max).enumerate() {
                span { @if i > 0 { ", " } a href=(steamdb_app(a["appid"].as_i64().unwrap_or(0))) target="_blank" rel="noreferrer" { (s(a, "name")) } }
            }
            @if apps.len() > max { span.muted { (format!(" and {} more", apps.len() - max)) } }
        }
    }
}

/// components/Changes.tsx. `market`: None hides the "On Steam" part (showMarket={false}); Some(None) is a
/// daily report without the saved Steam lists to compare.
pub fn changes(title: &str, notes: &[String], cmp: Option<&Comparison>, prev_href: Option<&str>, prev_noun: &str) -> Markup {
    changes_with(title, notes, cmp, prev_href, prev_noun, None)
}

pub fn changes_with(title: &str, notes: &[String], cmp: Option<&Comparison>, prev_href: Option<&str>, prev_noun: &str, market: Option<Option<&MarketChanges>>) -> Markup {
    html! {
        @if !notes.is_empty() || cmp.is_some() {
            section.changed id="changes" {
                h2 { (title) }
                @if let Some(c) = cmp {
                    p.muted.small { (format!("Compared with the {} from {} ({}). ", prev_noun, fmt_date(&c.prev_at), relative(&c.prev_at))) a href=(prev_href.unwrap_or("/")) { "Open it" } }
                }
                div.changed-grid {
                    @if !notes.is_empty() {
                        div { h3.changed-h { "What the research noticed" } ul { @for n in notes { li { (hl_markup(n)) } } } }
                    }
                    @if let Some(c) = cmp {
                        div {
                            h3.changed-h { "On the category board" }
                            @if c.moves.is_empty() && c.added.is_empty() && c.dropped.is_empty() { p.muted.small { "No verdicts changed, and the same categories are on the board." } }
                            @if c.renamed {
                                p.muted.small { "Most categories were named differently this time, so verdicts can't be matched one to one. Read the lists below as “this run’s board” and “last run’s board”." }
                            }
                            @if !c.moves.is_empty() {
                                ul.moves {
                                    @for (name, from, to) in &c.moves {
                                        @let up = to.rank() < from.rank();
                                        li {
                                            span class=(format!("move-dir {}", if up { "up" } else { "down" })) aria-label=(if up { "better bet" } else { "weaker bet" }) { (if up { "▲" } else { "▼" }) }
                                            span.move-name { (name) }
                                            span.move-pills { (pill(*from)) " " span aria-hidden="true" { "→" } " " (pill(*to)) }
                                        }
                                    }
                                }
                            }
                            @if !c.added.is_empty() {
                                p.small {
                                    b { (if c.renamed { "This run's board:" } else { "New on the board:" }) } " "
                                    @for (i, (name, v)) in c.added.iter().enumerate() { span { @if i > 0 { ", " } (name) " " (pill(*v)) } }
                                }
                            }
                            @if !c.dropped.is_empty() {
                                p.small.muted { b { (if c.renamed { "Last run's board:" } else { "No longer on the board:" }) } " " (c.dropped.join(", ")) }
                            }
                            @if let Some(m) = market {
                                h3.changed-h { "On Steam" }
                                @match m {
                                    None => { p.muted.small { "Steam list changes show up once two reports in a row have the saved Steam data (from the next report on)." } }
                                    Some(m) => {
                                        @if m.entered_top.is_empty() && m.new_indie_hits.is_empty() && m.review_jumps.is_empty() { p.muted.small { "The weekly top sellers and new indie hits are the same as last time." } }
                                        @if !m.entered_top.is_empty() { p.small { b { "Entered the weekly top sellers:" } " " (app_list(&m.entered_top)) } }
                                        @if !m.new_indie_hits.is_empty() { p.small { b { "New among popular indie releases:" } " " (app_list(&m.new_indie_hits)) } }
                                        @if !m.review_jumps.is_empty() {
                                            @let max_jump = m.review_jumps.iter().map(|j| j.2 - j.1).fold(f64::MIN, f64::max);
                                            p.small { b { "Biggest review gains" } " " span.muted { "(a rough sales signal)" } }
                                            ul.jumps {
                                                @for (app, from, to) in &m.review_jumps {
                                                    li title=(format!("{} → {} reviews", fmt_int(*from as i64), fmt_int(*to as i64))) {
                                                        a href=(steamdb_app(app["appid"].as_i64().unwrap_or(0))) target="_blank" rel="noreferrer" { (s(app, "name")) }
                                                        span.jump-track { span style=(format!("width:{}%", js_num((to - from) / max_jump * 100.0))) {} }
                                                        span.num { "+" (fmt_compact(to - from)) }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// components/SectionNav.tsx (ui/desk.js marks the section in view).
pub fn section_nav(items: &[(&str, &str)]) -> Markup {
    html! {
        nav.secnav aria-label="Report sections" data-secnav="" {
            @for (i, (id, label)) in items.iter().enumerate() {
                @if i == 0 { a.on href=(format!("#{}", id)) aria-current="location" { (label) } } @else { a href=(format!("#{}", id)) { (label) } }
            }
        }
    }
}

/// components/CopySummary.tsx (ui/desk.js copies `text`).
pub fn copy_summary(text: &str) -> Markup {
    html! { button.copy-btn type="button" title="Headline, top 3 bets and what changed, as plain text" data-copy=(text) { span aria-live="polite" { "Copy summary" } } }
}

/// lib/summary.ts reportSummary.
pub fn report_summary(headline: &str, cats: &[Value], changed: &[String], day: &str) -> String {
    let mut lines = vec![format!("Steam Trend Desk, {}", day), String::new(), headline.trim().to_string()];
    let (bets, all_build) = top_bets_of(cats);
    if !bets.is_empty() {
        lines.push(String::new());
        lines.push(if all_build { "Best bets:" } else { "Closest to a safe bet:" }.into());
        for (i, c) in bets.iter().enumerate() {
            let facts: Vec<&str> = [s(c, "price"), s(c, "scope")].into_iter().filter(|x| !x.is_empty()).collect();
            lines.push(format!("{}. {} ({}): {}{}", i + 1, s(c, "name"), verdict(c).unwrap().label(), s(c, "pitch").trim(), if facts.is_empty() { String::new() } else { format!(" [{}]", facts.join(", ")) }));
        }
    }
    let changed: Vec<&str> = changed.iter().map(|x| x.trim()).filter(|x| !x.is_empty()).collect();
    if !changed.is_empty() {
        lines.push(String::new());
        lines.push("What changed:".into());
        for c in changed {
            lines.push(format!("- {}", c));
        }
    }
    lines.join("\n")
}

// ---- components/AiPanel.tsx ----

fn pct(x: f64) -> String {
    format!("{}%", js_num(js_round(x * 100.0)))
}

pub fn ai_panel(m: Option<&AiMeasured>, china: bool) -> Markup {
    let value = |g: &AiGroup| if china { g.zh_share } else { g.median_pace };
    let enough = |g: &AiGroup| (if china { g.zh_n } else { g.paced }) >= MIN_AI_GAMES;
    let show = |g: &AiGroup| -> String {
        if china { g.zh_share.map(pct).unwrap_or_else(|| "–".into()) } else { g.median_pace.map(|p| format!("{}/day", fmt_pace(p))).unwrap_or_else(|| "–".into()) }
    };
    let second = |g: &AiGroup| -> String {
        if china { g.zh_positive.map(|p| format!("{}% positive in Chinese", js_num(p))).unwrap_or_default() } else { g.median_positive.map(|p| format!("{}% positive", js_num(p))).unwrap_or_default() }
    };
    html! {
        section.panel id="ai" {
            div.ai-head {
                h2 { (if china { "AI games with Chinese players" } else { "AI on Steam: how disclosed games do" }) }
                span.kind.kind-data { "Data" }
            }
            @match m.filter(|m| m.known >= 2 * MIN_AI_GAMES) {
                None => {
                    p.muted { "Steam has no AI tag; developers fill in an " b { "AI Generated Content Disclosure" } " on the store page. The app reads it for every game in the daily store lists from now on (a few dozen a day, then only new ones), so these numbers fill in over the next few reports." }
                }
                Some(m) => {
                    @let rows = &m.by_level;
                    @let max = rows.iter().filter(|r| enough(&r.1)).map(|r| value(&r.1).unwrap_or(0.0)).fold(0.0001, f64::max);
                    @let ratio = if enough(&m.with_ai) && enough(&m.without_ai) && value(&m.without_ai).map(|x| x != 0.0).unwrap_or(false) { Some(value(&m.with_ai).unwrap_or(0.0) / value(&m.without_ai).unwrap()) } else { None };
                    p.muted.small {
                        "Steam has no AI tag: this reads the " b { "AI Generated Content Disclosure" } (format!(" on the store pages of {} weekly top sellers and popular new indie releases (last {} days) and sorts each developer's own words into what AI was used for and how heavily. ", m.known, m.window_days))
                        (if china { "Measured with Chinese players: the share of reviews written in Simplified Chinese, and how many of those are positive." } else { "Review pace is reviews per day since release (new indie releases)." })
                    }
                    div.tiles.ai-tiles {
                        @if let Some((yes, of)) = m.share_top { div.tile { span.tile-label { "Top sellers with AI" } span.tile-value.num { (pct(yes as f64 / of as f64)) } span.tile-sub { (format!("{} of {} disclose AI use", yes, of)) } } }
                        @if let Some((yes, of)) = m.share_new { div.tile { span.tile-label { "New indie releases with AI" } span.tile-value.num { (pct(yes as f64 / of as f64)) } span.tile-sub { (format!("{} of {} disclose AI use", yes, of)) } } }
                        @if let Some(r) = ratio {
                            div.tile {
                                span.tile-label { (if china { "Chinese share, AI vs not" } else { "Review pace, AI vs not" }) }
                                span.tile-value.num { (to_fixed(r, 1)) "×" }
                                span.tile-sub { (format!("{} with AI vs {} without", show(&m.with_ai), show(&m.without_ai))) }
                            }
                        }
                        @let (a, b) = if china { (m.with_ai.zh_positive, m.without_ai.zh_positive) } else { (m.with_ai.median_positive, m.without_ai.median_positive) };
                        @if let (Some(a), Some(b)) = (a, b) {
                            div.tile {
                                span.tile-label { (if china { "Chinese reviews positive" } else { "Reviews positive" }) }
                                span.tile-value.num { (js_num(a)) "% " span.ai-vs { "vs " (js_num(b)) "%" } }
                                span.tile-sub { "median, with AI vs without" }
                            }
                        }
                    }
                    div.grid-2.ai-two {
                        div {
                            h3.glance-h { "By how much AI is used" }
                            div.ai-levels {
                                @for (level, g) in rows {
                                    @let (label, blurb) = ai_level(level);
                                    div.ai-level-row title=(format!("{}: {} games · {}{}", label, g.n, show(g), if second(g).is_empty() { String::new() } else { format!(" · {}", second(g)) })) {
                                        span.ai-level-name { span class=(format!("ai-pill ai-l-{}", level)) { (label) } span.muted.small { (blurb) } }
                                        span.cn-bar-track { @if enough(g) { span class=(if level == "none" { "cn-bar ai-base" } else { "cn-bar" }) style=(format!("width:{}%", js_num((value(g).unwrap_or(0.0) / max) * 100.0))) {} } }
                                        span.ai-level-val.num { @if enough(g) { (show(g)) } @else { span.muted { "few games" } } span.muted { (format!(" · {}", g.n)) } }
                                    }
                                }
                            }
                            p.ai-key { span { (format!("{} · number of games. Shown with {}+ games.", if china { "Median share of reviews in Simplified Chinese" } else { "Median reviews per day since release, new indie releases" }, MIN_AI_GAMES)) } }
                        }
                        div {
                            h3.glance-h { "What AI is used for" }
                            @if !m.by_use.is_empty() {
                                div.ai-uses {
                                    @for (u, g) in &m.by_use {
                                        div.cn-bar-row title=(format!("{}: {} of {} disclosed games{}", ai_use_label(u), g.n, m.disclosed, if second(g).is_empty() { String::new() } else { format!(" · {}", second(g)) })) {
                                            span.cn-bar-label { (ai_use_label(u)) }
                                            span.cn-bar-track { span.cn-bar style=(format!("width:{}%", js_num((g.n as f64 / m.disclosed.max(1) as f64) * 100.0))) {} }
                                            span.cn-bar-val.num { (g.n) span.muted { " · " (if enough(g) { show(g) } else { "few".into() }) } }
                                        }
                                    }
                                }
                            } @else {
                                p.muted { "No disclosures yet." }
                            }
                            p.ai-key { span { (format!("Disclosed games naming each use (a game can name several) · {}.", if china { "their median Chinese share" } else { "their median review pace" })) } }
                        }
                    }
                    @if !m.games.is_empty() {
                        details.ai-games {
                            summary { (format!("The {} disclosed game{}, heaviest use first, with what the developers wrote", m.games.len(), if m.games.len() == 1 { "" } else { "s" })) }
                            ul {
                                @for g in &m.games {
                                    li {
                                        div.ai-game-head {
                                            a href=(steamdb_app(g.appid)) target="_blank" rel="noreferrer" { (g.name) }
                                            span class=(format!("ai-pill ai-l-{}", g.level)) { (ai_level(&g.level).0) }
                                            @for u in &g.uses { span.tag { (ai_use_label(u)) } }
                                            span.muted.small.num {
                                                (g.reviews.filter(|r| *r != 0.0).map(|r| format!("{} reviews", fmt_int(r as i64))).unwrap_or_default())
                                                (g.positive_pct.map(|p| format!(" · {}% positive", js_num(p))).unwrap_or_default())
                                                (if china { g.zh_share.map(|z| format!(" · {} in Chinese", pct(z))).unwrap_or_default() } else { String::new() })
                                            }
                                        }
                                        @if let Some(t) = g.text.as_deref().filter(|t| !t.is_empty()) { p.ai-quote { "“" (t) "”" } }
                                    }
                                }
                            }
                        }
                    }
                    p.fine.muted { "Sorted from each developer's own words by keywords, so it's a reading of the disclosure, not a check of the game. Small samples: compare groups loosely." }
                }
            }
        }
    }
}
