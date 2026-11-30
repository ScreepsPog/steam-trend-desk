//! Two consecutive periods compared from saved daily reports (port of lib/weekly.ts comparePeriods and
//! lib/monthly.ts): the board day by day, review pace by tag, breakouts, top sellers in and out,
//! wishlist-chart moves, tag shares and the period's biggest games. Saved reports only.

use std::collections::{BTreeMap, HashMap};
use std::hash::Hash;
use std::sync::Arc;

use super::dates::{self, DAY_MS};
use super::history::{skip_tag, track_record, MIN_AGE_DAYS};
use super::reports::{day_of, find_cat, App, Report, Store, Verdict};
use super::text::{key, lower_trim, median, similar};

/// A map that remembers insertion order, like a JavaScript Map (re-setting a key keeps its place).
struct OMap<K, V> {
    order: Vec<K>,
    map: HashMap<K, V>,
}
impl<K: Clone + Eq + Hash, V> OMap<K, V> {
    fn new() -> Self {
        OMap { order: vec![], map: HashMap::new() }
    }
    fn set(&mut self, k: K, v: V) {
        if !self.map.contains_key(&k) {
            self.order.push(k.clone());
        }
        self.map.insert(k, v);
    }
    fn get(&self, k: &K) -> Option<&V> {
        self.map.get(k)
    }
    fn get_mut(&mut self, k: &K) -> Option<&mut V> {
        self.map.get_mut(k)
    }
    fn has(&self, k: &K) -> bool {
        self.map.contains_key(k)
    }
    fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.order.iter().map(move |k| (k, &self.map[k]))
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Dir {
    Up,
    Down,
    Same,
    New,
    Gone,
}

pub struct BoardRow {
    pub name: String,
    pub before: Option<Verdict>,
    pub after: Option<Verdict>,
    pub cells: Vec<Option<Verdict>>,
    pub steady: bool,
    pub dir: Dir,
}

pub struct TagMove {
    pub tag: String,
    pub pace_now: f64,
    pub pace_prev: f64,
    pub change: f64,
    pub n_now: usize,
    pub n_prev: usize,
}

pub struct Breakout {
    pub appid: i64,
    pub name: String,
    pub gained: f64,
    pub per_day: f64,
    pub reviews: f64,
    pub tags: Vec<String>,
    pub is_new: bool,
}

pub struct RankMove {
    pub appid: i64,
    pub name: String,
    pub before: Option<usize>,
    pub after: Option<usize>,
}

pub struct ShareMove {
    pub tag: String,
    pub now: f64,
    pub prev: f64,
}

pub struct TopGame {
    pub appid: i64,
    pub name: String,
    pub days: usize,
    pub best: usize,
    pub price: Option<String>,
}

pub struct PeriodStats {
    pub calendar: Vec<String>,
    pub split: usize,
    pub days: Vec<String>,
    pub prev_days: Vec<String>,
    pub board: Vec<BoardRow>,
    pub momentum: Vec<TagMove>,
    pub breakouts: Vec<Breakout>,
    pub sellers_in: Vec<RankMove>,
    pub sellers_out: Vec<RankMove>,
    pub wishlist: Vec<RankMove>,
    pub shares: Vec<ShareMove>,
    pub record_held: usize,
    pub record_judged: usize,
    pub top_of_period: Vec<TopGame>,
}

/// The last report of each day in [from, to], seed excluded, oldest first.
fn daily_reports(store: &Store, from: &str, to: &str) -> Vec<(String, Arc<Report>)> {
    let mut by_day: BTreeMap<String, String> = BTreeMap::new();
    for s in store.list_all() {
        let d = day_of(&s.generated_at);
        if d.as_str() < from || d.as_str() > to || s.origin == "seed" {
            continue;
        }
        by_day.entry(d).or_insert(s.id);
    }
    by_day.into_iter().filter_map(|(d, id)| store.get(&id).map(|r| (d, r))).collect()
}

fn released_ms(a: &App) -> Option<i64> {
    a.released.as_deref().and_then(dates::parse_iso)
}

fn pace_of(a: &App, at: i64) -> f64 {
    a.reviews.unwrap_or(0.0) / MIN_AGE_DAYS.max((at - released_ms(a).unwrap_or(0)) as f64 / DAY_MS as f64)
}

#[derive(Clone)]
struct Seen {
    at: i64,
    app: App,
}

/// First and last sighting of every app on one of a report's store lists.
fn sightings(rows: &[(String, Arc<Report>)], top_sellers: bool) -> (OMap<i64, Seen>, OMap<i64, Seen>) {
    let (mut first, mut last) = (OMap::new(), OMap::new());
    for (_, r) in rows {
        let (Some(m), Some(at)) = (r.market.as_ref(), r.market_at()) else { continue };
        for app in if top_sellers { &m.top_sellers } else { &m.new_indie } {
            if !first.has(&app.appid) {
                first.set(app.appid, Seen { at, app: app.clone() });
            }
            last.set(app.appid, Seen { at, app: app.clone() });
        }
    }
    (first, last)
}

/// `from`–`to` compared with the period from `prev_from` up to the day before `from`.
pub fn compare_periods(store: &Store, from: &str, to: &str, prev_from: &str) -> PeriodStats {
    let all = daily_reports(store, prev_from, to);
    let cur: Vec<_> = all.iter().filter(|x| x.0.as_str() >= from).cloned().collect();
    let old: Vec<_> = all.iter().filter(|x| x.0.as_str() < from).cloned().collect();
    let last = cur.last().map(|x| x.1.clone());
    let last_prev = old.last().map(|x| x.1.clone());

    // ---- Board ----
    let mut names: Vec<String> = vec![];
    for r in [&last, &last_prev].into_iter().flatten() {
        for c in &r.categories {
            if !names.iter().any(|n| lower_trim(n) == lower_trim(&c.name) || similar(n, &c.name)) {
                names.push(c.name.clone());
            }
        }
    }
    let mut calendar = vec![];
    let mut d = prev_from.to_string();
    while d.as_str() <= to {
        calendar.push(d.clone());
        d = dates::add_days(&d, 1);
    }
    let split = calendar.iter().position(|x| x == from).unwrap_or(0);
    let by_day: HashMap<&str, &Arc<Report>> = all.iter().map(|(d, r)| (d.as_str(), r)).collect();
    let mut board: Vec<BoardRow> = names
        .iter()
        .map(|name| {
            let cells: Vec<Option<Verdict>> = calendar.iter().map(|d| by_day.get(d.as_str()).and_then(|r| find_cat(&r.categories, name)).map(|c| c.verdict)).collect();
            let before = last_prev.as_ref().and_then(|r| find_cat(&r.categories, name)).map(|c| c.verdict);
            let after = last.as_ref().and_then(|r| find_cat(&r.categories, name)).map(|c| c.verdict);
            let this: Vec<Verdict> = cells[split..].iter().flatten().copied().collect();
            let dir = match (before, after) {
                (None, Some(_)) => Dir::New,
                (Some(_), None) => Dir::Gone,
                (Some(b), Some(a)) if a.rank() < b.rank() => Dir::Up,
                (Some(b), Some(a)) if a.rank() > b.rank() => Dir::Down,
                _ => Dir::Same,
            };
            BoardRow { name: name.clone(), before, after, steady: this.len() > 1 && this.iter().all(|c| *c == this[0]), cells, dir }
        })
        .collect();
    board.sort_by_key(|b| b.after.map(|a| a.rank()).unwrap_or(9));

    // ---- Store-list sightings ----
    let (_, now_new_last) = sightings(&cur, false);
    let (now_new_first, _) = sightings(&cur, false);
    let (_, prev_new_last) = sightings(&old, false);
    let (now_top_first, now_top_last) = sightings(&cur, true);
    let (_, prev_top_last) = sightings(&old, true);

    // ---- Momentum: median review pace per tag ----
    let pace_by_tag = |seen: &OMap<i64, Seen>| {
        let mut m: OMap<String, (String, Vec<f64>)> = OMap::new();
        for (_, s) in seen.iter() {
            if s.app.released.is_none() || s.app.reviews.is_none() {
                continue;
            }
            let p = pace_of(&s.app, s.at);
            for t in &s.app.tags {
                if skip_tag(t) {
                    continue;
                }
                let k = key(t);
                if !m.has(&k) {
                    m.set(k.clone(), (t.clone(), vec![]));
                }
                m.get_mut(&k).unwrap().1.push(p);
            }
        }
        m
    };
    let p_now = pace_by_tag(&now_new_last);
    let p_prev = pace_by_tag(&prev_new_last);
    let mut momentum = vec![];
    for (k, (tag, paces)) in p_now.iter() {
        let Some((_, prev)) = p_prev.get(k) else { continue };
        if paces.len() < 3 || prev.len() < 3 {
            continue;
        }
        let (pace_now, pace_prev) = (median(paces), median(prev));
        if pace_prev <= 0.0 {
            continue;
        }
        momentum.push(TagMove { tag: tag.clone(), pace_now, pace_prev, change: pace_now / pace_prev - 1.0, n_now: paces.len(), n_prev: prev.len() });
    }
    momentum.sort_by(|a, b| b.change.partial_cmp(&a.change).unwrap_or(std::cmp::Ordering::Equal));

    // ---- Breakouts: reviews gained during the period ----
    let mut baselines: OMap<i64, Seen> = OMap::new();
    for (k, v) in prev_new_last.iter().chain(prev_top_last.iter()) {
        baselines.set(*k, v.clone());
    }
    let mut last_now: OMap<i64, Seen> = OMap::new();
    for (k, v) in now_top_last.iter().chain(now_new_last.iter()) {
        last_now.set(*k, v.clone());
    }
    let mut first_now: OMap<i64, Seen> = OMap::new();
    for (k, v) in now_top_first.iter().chain(now_new_first.iter()) {
        first_now.set(*k, v.clone());
    }
    let mut breakouts = vec![];
    for (appid, end) in last_now.iter() {
        let Some(start) = baselines.get(appid).or_else(|| first_now.get(appid)) else { continue };
        let span = (end.at - start.at) as f64 / DAY_MS as f64;
        let gained = end.app.reviews.unwrap_or(0.0) - start.app.reviews.unwrap_or(0.0);
        if span < 1.0 || gained <= 0.0 {
            continue;
        }
        if !end.app.tags.iter().any(|t| t.to_lowercase() == "indie") && !now_new_last.has(appid) {
            continue;
        }
        breakouts.push(Breakout {
            appid: *appid,
            name: end.app.name.clone(),
            gained,
            per_day: gained / span,
            reviews: end.app.reviews.unwrap_or(0.0),
            tags: end.app.tags.iter().filter(|t| !skip_tag(t)).take(4).cloned().collect(),
            is_new: !baselines.has(appid),
        });
    }
    breakouts.sort_by(|a, b| b.per_day.partial_cmp(&a.per_day).unwrap_or(std::cmp::Ordering::Equal));
    breakouts.truncate(12);

    // ---- Top sellers in / out, wishlist moves ----
    let rank_list = |r: &Option<Arc<Report>>, top: bool| -> Vec<(i64, String, usize)> {
        r.as_ref()
            .and_then(|r| r.market.as_ref())
            .map(|m| if top { &m.top_sellers } else { &m.upcoming_indie })
            .map(|l| l.iter().enumerate().map(|(i, a)| (a.appid, a.name.clone(), i + 1)).collect())
            .unwrap_or_default()
    };
    let (top_now, top_prev) = (rank_list(&last, true), rank_list(&last_prev, true));
    let sellers_in = top_now.iter().filter(|a| !top_prev.iter().any(|b| b.0 == a.0)).map(|a| RankMove { appid: a.0, name: a.1.clone(), before: None, after: Some(a.2) }).collect();
    let sellers_out = top_prev.iter().filter(|a| !top_now.iter().any(|b| b.0 == a.0)).map(|a| RankMove { appid: a.0, name: a.1.clone(), before: Some(a.2), after: None }).collect();
    let (wl_now, wl_prev) = (rank_list(&last, false), rank_list(&last_prev, false));
    let mut wishlist: Vec<RankMove> = wl_now
        .iter()
        .map(|a| RankMove { appid: a.0, name: a.1.clone(), after: Some(a.2), before: wl_prev.iter().find(|b| b.0 == a.0).map(|b| b.2) })
        .chain(wl_prev.iter().filter(|b| !wl_now.iter().any(|a| a.0 == b.0)).map(|b| RankMove { appid: b.0, name: b.1.clone(), before: Some(b.2), after: None }))
        .collect();
    let move_size = |m: &RankMove| match (m.before, m.after) {
        (Some(b), Some(a)) => (b as i64 - a as i64).abs(),
        _ => 100,
    };
    wishlist.sort_by(|a, b| move_size(b).cmp(&move_size(a)).then(a.after.unwrap_or(99).cmp(&b.after.unwrap_or(99))));
    wishlist.truncate(10);

    // ---- Tag shares (average over the period's days) ----
    let avg_shares = |rows: &[(String, Arc<Report>)]| {
        let mut sum: OMap<String, (String, f64)> = OMap::new();
        let mut n = 0;
        for (_, r) in rows {
            let apps = r.market.as_ref().map(|m| &m.new_indie[..]).unwrap_or(&[]);
            if apps.is_empty() {
                continue;
            }
            n += 1;
            let mut counts: OMap<String, (String, f64)> = OMap::new();
            for a in apps {
                for t in &a.tags {
                    if skip_tag(t) {
                        continue;
                    }
                    let k = key(t);
                    let c = counts.get(&k).map(|x| x.1).unwrap_or(0.0) + 1.0;
                    counts.set(k, (t.clone(), c));
                }
            }
            for (k, (tag, c)) in counts.iter() {
                let total = sum.get(k).map(|x| x.1).unwrap_or(0.0) + c / apps.len() as f64 * 100.0;
                sum.set(k.clone(), (tag.clone(), total));
            }
        }
        let mut out: OMap<String, (String, f64)> = OMap::new();
        for (k, (tag, total)) in sum.iter() {
            out.set(k.clone(), (tag.clone(), if n > 0 { total / n as f64 } else { 0.0 }));
        }
        out
    };
    let (s_now, s_prev) = (avg_shares(&cur), avg_shares(&old));
    let mut keys: Vec<String> = vec![];
    for k in s_now.order.iter().chain(s_prev.order.iter()) {
        if !keys.contains(k) {
            keys.push(k.clone());
        }
    }
    let mut shares: Vec<ShareMove> = keys
        .iter()
        .map(|k| ShareMove {
            tag: s_now.get(k).or_else(|| s_prev.get(k)).map(|x| x.0.clone()).unwrap_or_default(),
            now: s_now.get(k).map(|x| x.1).unwrap_or(0.0),
            prev: s_prev.get(k).map(|x| x.1).unwrap_or(0.0),
        })
        .collect();
    shares.sort_by(|a, b| b.now.partial_cmp(&a.now).unwrap_or(std::cmp::Ordering::Equal));
    shares.truncate(12);

    // ---- The period's top sellers, by days on the list ----
    let mut on_list: OMap<i64, TopGame> = OMap::new();
    for (_, r) in &cur {
        for (i, a) in r.market.iter().flat_map(|m| m.top_sellers.iter()).enumerate() {
            if !on_list.has(&a.appid) {
                on_list.set(a.appid, TopGame { appid: a.appid, name: a.name.clone(), days: 0, best: 999, price: a.price.clone() });
            }
            let e = on_list.get_mut(&a.appid).unwrap();
            e.days += 1;
            e.best = e.best.min(i + 1);
        }
    }
    let mut top: Vec<TopGame> = on_list.order.iter().map(|k| on_list.map.remove(k)).flatten().collect::<Vec<_>>();
    top.sort_by(|a, b| b.days.cmp(&a.days).then(a.best.cmp(&b.best)));
    top.truncate(12);

    let record = track_record(store, dates::parse_iso(&format!("{}T23:59:59Z", to)).unwrap_or(0));

    PeriodStats {
        days: cur.iter().map(|x| x.0.clone()).collect(),
        prev_days: old.iter().map(|x| x.0.clone()).collect(),
        calendar,
        split,
        board,
        momentum,
        breakouts,
        sellers_in,
        sellers_out,
        wishlist,
        shares,
        record_held: record.held,
        record_judged: record.results.len(),
        top_of_period: top,
    }
}

// ---- lib/monthly.ts ----

/// Months with at least one daily report, newest first.
pub fn list_months(store: &Store) -> Vec<String> {
    let mut months: Vec<String> = store.list_all().into_iter().filter(|s| s.origin != "seed").map(|s| day_of(&s.generated_at)[..7].to_string()).collect();
    months.sort();
    months.dedup();
    months.reverse();
    months
}

pub fn this_month() -> String {
    dates::pacific_day(dates::now_ms())[..7].to_string()
}

pub fn get_month(store: &Store, month: &str) -> PeriodStats {
    compare_periods(store, &dates::month_start(month), &dates::month_end(month), &dates::month_start(&dates::prev_month(month)))
}

// ---- lib/weekly.ts (weeks run Monday to Sunday, Pacific) ----

pub fn this_week() -> String {
    dates::week_of(&dates::pacific_day(dates::now_ms()))
}

pub fn is_week_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && s.bytes().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) && dates::week_of(s) == s
}

/// Weeks with at least one daily report, newest first.
pub fn list_weeks(store: &Store) -> Vec<String> {
    let mut weeks: Vec<String> = store.list_all().into_iter().filter(|s| s.origin != "seed").map(|s| dates::week_of(&day_of(&s.generated_at))).collect();
    weeks.sort();
    weeks.dedup();
    weeks.reverse();
    weeks
}

pub fn get_week(store: &Store, week: &str) -> PeriodStats {
    compare_periods(store, week, &dates::add_days(week, 6), &dates::add_days(week, -7))
}
