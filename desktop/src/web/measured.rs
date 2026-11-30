//! Valve review pace for Steam tags from saved snapshots (port of lib/measured.ts loadPool, measureTags,
//! signalFor and getComparables) and its displays (components/MeasuredStrip.tsx, MeasuredComparables.tsx).
//! Saved reports only.

use maud::{html, Markup};
use std::collections::HashMap;
use std::sync::Arc;

use super::dates::{self, short_day, DAY_MS};
use super::history::{build_vocab, has_any, match_tags, named_tags, Vocab, MIN_AGE_DAYS, MIN_APPS};
use super::reports::{App, Report, Store, Verdict};
use super::text::{fmt_int, js_num, js_round, key, median, to_fixed};
use super::trends_page::steamdb_app;

pub const WINDOW_DAYS: i64 = 90;

pub struct Pool {
    pub snapshots: usize,
    pub paced: Vec<(App, f64)>,
    pub pool_pace: f64,
    pub sellers: Vec<App>,
    pub upcoming: Vec<App>,
    pub vocab: Vocab,
}

/// Everything measured from the snapshots in the window up to `as_of` (lib/measured.ts loadPool).
pub fn load_pool(store: &Store, as_of: i64) -> Pool {
    let from = as_of - WINDOW_DAYS * DAY_MS;
    let reports: Vec<Arc<Report>> = store
        .list_all()
        .into_iter()
        .filter(|s| dates::parse_iso(&s.generated_at).map(|t| t <= as_of && t >= from).unwrap_or(false))
        .filter_map(|s| store.get(&s.id))
        .filter(|r| r.market.is_some())
        .collect();
    // Insertion order matters for ties later, so keep first-seen order.
    let mut latest: Vec<i64> = vec![];
    let mut latest_map: HashMap<i64, (i64, App)> = HashMap::new();
    let mut sellers_order: Vec<i64> = vec![];
    let mut sellers: HashMap<i64, App> = HashMap::new();
    let mut up_order: Vec<i64> = vec![];
    let mut upcoming: HashMap<i64, (i64, App, usize)> = HashMap::new();
    for r in &reports {
        let (Some(m), Some(at)) = (r.market.as_ref(), r.market_at()) else { continue };
        for app in &m.new_indie {
            match latest_map.get(&app.appid) {
                Some(p) if at <= p.0 => {}
                Some(_) => {
                    latest_map.insert(app.appid, (at, app.clone()));
                }
                None => {
                    latest.push(app.appid);
                    latest_map.insert(app.appid, (at, app.clone()));
                }
            }
        }
        for app in &m.top_sellers {
            if !sellers.contains_key(&app.appid) {
                sellers_order.push(app.appid);
            }
            sellers.insert(app.appid, app.clone());
        }
        if at >= as_of - 14 * DAY_MS {
            for (rank, app) in m.upcoming_indie.iter().enumerate() {
                match upcoming.get(&app.appid) {
                    Some(p) if at <= p.0 => {}
                    Some(p) => {
                        let r = rank.min(p.2);
                        upcoming.insert(app.appid, (at, app.clone(), r));
                    }
                    None => {
                        up_order.push(app.appid);
                        upcoming.insert(app.appid, (at, app.clone(), rank));
                    }
                }
            }
        }
    }
    let paced: Vec<(App, f64)> = latest
        .iter()
        .map(|id| &latest_map[id])
        .filter(|(_, app)| app.released.is_some() && app.reviews.is_some())
        .map(|(at, app)| {
            let rel = app.released.as_deref().and_then(dates::parse_iso).unwrap_or(0);
            (app.clone(), app.reviews.unwrap_or(0.0) / MIN_AGE_DAYS.max((*at - rel) as f64 / DAY_MS as f64))
        })
        .collect();
    let sellers: Vec<App> = sellers_order.iter().map(|id| sellers[id].clone()).collect();
    let vocab = build_vocab(paced.iter().map(|p| &p.0).chain(sellers.iter()));
    let mut ups: Vec<&(i64, App, usize)> = up_order.iter().map(|id| &upcoming[id]).filter(|u| u.1.coming_soon && !latest_map.contains_key(&u.1.appid)).collect();
    ups.sort_by_key(|u| u.2);
    Pool {
        snapshots: reports.len(),
        pool_pace: median(&paced.iter().map(|p| p.1).collect::<Vec<_>>()),
        paced,
        sellers,
        upcoming: ups.into_iter().map(|u| u.1.clone()).collect(),
        vocab,
    }
}

pub struct TagMeasure {
    pub tags: Vec<String>,
    /// "report" (named) or "name" (matched).
    pub tag_source: &'static str,
    pub n: usize,
    pub median_pace: f64,
    pub ratio: f64,
    pub median_positive: Option<f64>,
    pub median_price: Option<f64>,
    pub top_sellers: usize,
    /// The fastest few, for examples: (appid, name, pace, reviews).
    pub fastest: Vec<(i64, String, f64, f64)>,
    pub signal: Option<&'static str>,
}

fn price_of(p: &Option<String>) -> Option<f64> {
    let p = p.as_deref()?;
    if p.to_lowercase().contains("free") {
        return Some(0.0);
    }
    let n: String = p.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect();
    n.parse::<f64>().ok().filter(|x| x.is_finite() && *x > 0.0)
}

pub fn measure_tags(pool: &Pool, tags: &[String], tag_source: &'static str) -> TagMeasure {
    let has = has_any(tags);
    let group: Vec<&(App, f64)> = pool.paced.iter().filter(|p| has(&p.0)).collect();
    let median_pace = median(&group.iter().map(|g| g.1).collect::<Vec<_>>());
    let positives: Vec<f64> = group.iter().filter_map(|g| g.0.positive_pct).collect();
    let prices: Vec<f64> = group.iter().filter_map(|g| price_of(&g.0.price)).filter(|x| *x > 0.0).collect();
    TagMeasure {
        tags: tags.to_vec(),
        tag_source,
        n: group.len(),
        median_pace,
        ratio: if pool.pool_pace > 0.0 && !group.is_empty() { median_pace / pool.pool_pace } else { 0.0 },
        median_positive: if positives.is_empty() { None } else { Some(js_round(median(&positives))) },
        median_price: if prices.is_empty() { None } else { Some(median(&prices)) },
        top_sellers: pool.sellers.iter().filter(|a| has(a)).count(),
        fastest: {
            let mut g = group.clone();
            g.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            g.iter().take(3).map(|x| (x.0.appid, x.0.name.clone(), x.1, x.0.reviews.unwrap_or(0.0))).collect()
        },
        signal: None,
    }
}

fn signal_of(v: Verdict, ratio: f64) -> &'static str {
    if v.positive() && ratio < 0.8 {
        "cooler"
    } else if !v.positive() && ratio > 1.25 {
        "hotter"
    } else {
        "in-line"
    }
}

/// lib/measured.ts getMeasured: each category on the board against the snapshots up to `as_of` (None for a
/// category with no matched tag, or before there's a pool to compare with).
pub struct Measured {
    pub snapshots: usize,
    pub apps: usize,
    pub by_category: HashMap<String, Option<TagMeasure>>,
}

pub fn get_measured(store: &Store, categories: &[(String, Verdict, Option<Vec<String>>)], as_of: i64) -> Measured {
    let pool = load_pool(store, as_of);
    let mut by_category = HashMap::new();
    for (name, verdict, steam_tags) in categories {
        let named = named_tags(steam_tags, &pool.vocab);
        let (tags, source) = if named.is_empty() { (match_tags(name, &pool.vocab, 3), "name") } else { (named, "report") };
        if tags.is_empty() || pool.paced.len() < MIN_APPS {
            by_category.insert(name.clone(), None);
            continue;
        }
        let mut m = measure_tags(&pool, &tags, source);
        m.signal = signal_for(m.n, m.ratio, *verdict, pool.paced.len());
        by_category.insert(name.clone(), Some(m));
    }
    Measured { snapshots: pool.snapshots, apps: pool.paced.len(), by_category }
}

pub fn signal_for(n: usize, ratio: f64, verdict: Verdict, pool_apps: usize) -> Option<&'static str> {
    if n >= MIN_APPS {
        Some(signal_of(verdict, ratio))
    } else if n == 0 && pool_apps >= 4 * MIN_APPS {
        Some(signal_of(verdict, 0.0))
    } else {
        None
    }
}

pub struct Comparable {
    pub appid: i64,
    pub name: String,
    pub price: Option<String>,
    pub released: Option<String>,
    pub reviews: f64,
    pub positive_pct: Option<f64>,
    pub pace: f64,
    pub shared: Vec<String>,
}

pub struct Comparables {
    pub tags: Vec<String>,
    pub from_check: bool,
    pub measure: TagMeasure,
    pub apps: usize,
    pub snapshots: usize,
    pub closest: Vec<Comparable>,
    pub upcoming: Vec<(i64, String, Vec<String>)>,
}

/// lib/measured.ts getComparables: real games near an idea (steamTags, else genre, else the pitch).
pub fn comparables(pool: &Pool, steam_tags: &Option<Vec<String>>, genre: Option<&str>, pitch: &str) -> Option<Comparables> {
    if pool.paced.len() < MIN_APPS {
        return None;
    }
    let named: Vec<String> = named_tags(steam_tags, &pool.vocab).into_iter().take(4).collect();
    let from_genre = genre.map(|g| match_tags(g, &pool.vocab, 4)).unwrap_or_default();
    let tags = if !named.is_empty() { named.clone() } else if !from_genre.is_empty() { from_genre } else { match_tags(pitch, &pool.vocab, 3) };
    if tags.is_empty() {
        return None;
    }
    let wanted: Vec<(String, String)> = tags.iter().map(|t| (key(t), t.clone())).collect();
    let shared_of = |app: &App| -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for t in &app.tags {
            if let Some((_, w)) = wanted.iter().find(|(k, _)| *k == key(t)) {
                if !out.contains(w) {
                    out.push(w.clone());
                }
            }
        }
        out
    };
    let mut close: Vec<(&(App, f64), Vec<String>)> = pool.paced.iter().map(|p| (p, shared_of(&p.0))).filter(|x| !x.1.is_empty()).collect();
    close.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(b.0 .1.partial_cmp(&a.0 .1).unwrap_or(std::cmp::Ordering::Equal)));
    let closest = close
        .into_iter()
        .take(6)
        .map(|(p, shared)| Comparable { appid: p.0.appid, name: p.0.name.clone(), price: p.0.price.clone(), released: p.0.released.clone(), reviews: p.0.reviews.unwrap_or(0.0), positive_pct: p.0.positive_pct, pace: p.1, shared })
        .collect();
    let upcoming = pool.upcoming.iter().map(|a| (a.appid, a.name.clone(), shared_of(a))).filter(|u| !u.2.is_empty()).take(6).collect();
    Some(Comparables { measure: measure_tags(pool, &tags, "report"), from_check: !named.is_empty(), tags, apps: pool.paced.len(), snapshots: pool.snapshots, closest, upcoming })
}

pub fn fmt_pace(x: f64) -> String {
    if x >= 10.0 {
        fmt_int(js_round(x) as i64)
    } else {
        to_fixed(x, 1)
    }
}

fn meter_pos(ratio: f64) -> f64 {
    (50.0 + (ratio.max(0.01).log2() / 2.0) * 50.0).clamp(0.0, 100.0)
}

/// components/MeasuredStrip.tsx.
pub fn measured_strip(m: &TagMeasure, pool_label: &str) -> Markup {
    let thin = m.n < MIN_APPS;
    html! {
        div class=(format!("cat-measured{}", m.signal.map(|s| format!(" sig-{}", s)).unwrap_or_default())) {
            div.cm-head {
                span.kind.kind-data { "Measured" }
                span.cm-tags title=(if m.tag_source == "report" { "Steam tags named in the report" } else { "Steam tags matched from the category name" }) { (m.tags.join(" · ")) }
            }
            @if m.n == 0 {
                p.cm-line { "None of Steam's popular new indie releases in the window carry these tags." }
                @if m.signal == Some("cooler") { p.cm-flag { "▼ The data runs cooler than this verdict." } }
            } @else {
                div.cm-meter role="img" aria-label=(format!("Median review pace {} times the new-indie median", to_fixed(m.ratio, 1))) {
                    span.cm-mid aria-hidden="true" {}
                    span.cm-dot style=(format!("left:{}%", js_num(meter_pos(m.ratio)))) aria-hidden="true" {}
                }
                div.cm-scale aria-hidden="true" { span { "¼×" } span { (pool_label) } span { "4×" } }
                p.cm-line {
                    b.num { (fmt_pace(m.median_pace)) } " reviews/day median · " b.num { (to_fixed(m.ratio, 1)) "×" } (format!(" the pool · {} release{}", m.n, if m.n == 1 { "" } else { "s" }))
                    @if let Some(p) = m.median_positive { (format!(" · {}% positive", js_num(p))) }
                    @if let Some(p) = m.median_price { (format!(" · ${} median", to_fixed(p, 2))) }
                    @if m.top_sellers > 0 { (format!(" · {} in weekly top sellers", m.top_sellers)) }
                }
                @if thin { p.cm-flag.thin { (format!("Thin sample: fewer than {} releases so far.", MIN_APPS)) } }
                @else if m.signal == Some("cooler") { p.cm-flag { "▼ The data runs cooler than this verdict." } }
                @else if m.signal == Some("hotter") { p.cm-flag { "▲ The data runs hotter than this verdict." } }
            }
        }
    }
}

/// components/MeasuredComparables.tsx.
pub fn measured_comparables(c: &Comparables, verdict: Verdict) -> Markup {
    let signal = signal_for(c.measure.n, c.measure.ratio, verdict, c.apps);
    let mut m = clone_measure(&c.measure);
    m.signal = signal;
    html! {
        section.idea-measured aria-label="Measured comparables" {
            h3.glance-h { "Closest new indie releases on Steam" }
            p.muted.small {
                (format!("Valve's own numbers from {} saved snapshot{} (last {} days, {} popular new indie releases), matched on {} {}.", c.snapshots, if c.snapshots == 1 { "" } else { "s" }, WINDOW_DAYS, c.apps, c.tags.join(", "), if c.from_check { "(tags from this check)" } else { "(tags read from your genre or pitch)" }))
            }
            (measured_strip(&m, "new-indie median"))
            @if !c.closest.is_empty() {
                ul.cmp-list {
                    @for x in &c.closest {
                        li {
                            div.cmp-name {
                                a href=(steamdb_app(x.appid)) target="_blank" rel="noreferrer" title="Open on SteamDB" { (x.name) }
                                span.cmp-tags { (x.shared.join(" · ")) }
                            }
                            div.cmp-nums {
                                span { b.num { (fmt_pace(x.pace)) } "/day" }
                                span { b.num { (fmt_int(x.reviews as i64)) } " reviews" }
                                @if let Some(p) = x.positive_pct { span { (js_num(p)) "% positive" } }
                                @if let Some(p) = x.price.as_deref().filter(|p| !p.is_empty()) { span.num { (p) } }
                                @if let Some(r) = x.released.as_deref().filter(|r| !r.is_empty()) { span { "out " (short_day(r)) } }
                            }
                        }
                    }
                }
            }
            @if !c.upcoming.is_empty() {
                p.cm-line.cmp-upcoming {
                    b { "Coming up:" } (format!(" {} of Steam's most-wishlisted upcoming indie games share these tags: ", c.upcoming.len()))
                    @for (i, u) in c.upcoming.iter().enumerate() {
                        span { @if i > 0 { ", " } a href=(steamdb_app(u.0)) target="_blank" rel="noreferrer" { (u.1) } }
                    }
                    "."
                }
            }
        }
    }
}

fn clone_measure(m: &TagMeasure) -> TagMeasure {
    TagMeasure { tags: m.tags.clone(), tag_source: m.tag_source, n: m.n, median_pace: m.median_pace, ratio: m.ratio, median_positive: m.median_positive, median_price: m.median_price, top_sellers: m.top_sellers, fastest: m.fastest.clone(), signal: m.signal }
}

