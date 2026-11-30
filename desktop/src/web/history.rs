//! Day-by-day history from saved reports (port of lib/trends.ts getTrendHistory) and the track record of
//! the report's calls (port of lib/track-record.ts), with the tag helpers they share (lib/measured.ts).
//! Saved reports only: no network, no Claude.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use super::dates::{self, DAY_MS};
use super::reports::{day_of, find_cat, App, Category, Report, Store, Verdict};
use super::text::{js_round, key, lower_trim, median, similar};

// ---- lib/measured.ts helpers ----

pub const MIN_APPS: usize = 5;
pub const MIN_AGE_DAYS: f64 = 7.0;
/// lib/measured.ts SKIP_TAGS (lower case).
pub fn skip_tag(t: &str) -> bool {
    matches!(t.to_lowercase().as_str(), "indie" | "singleplayer" | "early access" | "free to play")
}

const COMMON_TAGS: &[&str] = &[
    "Roguelike", "Roguelite", "Action Roguelike", "Roguelike Deckbuilder", "Deckbuilding", "Card Battler", "Co-op", "Online Co-Op",
    "Survival", "Crafting", "Open World Survival Craft", "Base Building", "Automation", "Farming Sim", "Life Sim", "Cozy",
    "Management", "Simulation", "City Builder", "Colony Sim", "Tower Defense", "Horror", "Psychological Horror", "Puzzle",
    "2D Platformer", "Platformer", "Point & Click", "Idler", "Clicker", "Metroidvania", "Souls-like", "Visual Novel",
    "Bullet Hell", "Party Game", "Racing", "Cooking", "Fishing", "Adventure", "Strategy", "RPG", "Shooter", "FPS",
];

/// Tag vocabulary by key; insertion order kept (matchTags walks it in order).
pub struct Vocab {
    keys: Vec<String>,
    map: HashMap<String, String>,
}

impl Vocab {
    fn set(&mut self, k: String, t: String) {
        if !self.map.contains_key(&k) {
            self.keys.push(k.clone());
        }
        self.map.insert(k, t);
    }
}

pub fn build_vocab<'a>(apps: impl Iterator<Item = &'a App>) -> Vocab {
    let mut v = Vocab { keys: vec![], map: HashMap::new() };
    for t in COMMON_TAGS {
        v.set(key(t), t.to_string());
    }
    for a in apps {
        for t in &a.tags {
            if !skip_tag(t) {
                v.set(key(t), t.clone());
            }
        }
    }
    v
}

pub fn named_tags(tags: &Option<Vec<String>>, vocab: &Vocab) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for t in tags.iter().flatten() {
        if skip_tag(t) {
            continue;
        }
        let x = vocab.map.get(&key(t)).cloned().unwrap_or_else(|| t.clone());
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

pub fn match_tags(text: &str, vocab: &Vocab, max: usize) -> Vec<String> {
    let plain = format!(" {} ", key(text));
    let aliased = plain.replace(" deckbuilders ", " deckbuilding ").replace(" deckbuilder ", " deckbuilding ").replace(" point and click ", " point & click ");
    let found: Vec<String> = vocab
        .keys
        .iter()
        .filter(|k| !k.is_empty() && (plain.contains(&format!(" {} ", k)) || aliased.contains(&format!(" {} ", k))))
        .map(|k| vocab.map[k].clone())
        .collect();
    let mut specific: Vec<String> = found.iter().filter(|t| !found.iter().any(|o| o != *t && format!(" {} ", key(o)).contains(&format!(" {} ", key(t))))).cloned().collect();
    specific.sort_by(|a, b| key(b).len().cmp(&key(a).len()));
    specific.truncate(max);
    specific
}

pub fn tags_for(name: &str, steam_tags: &Option<Vec<String>>, vocab: &Vocab) -> Vec<String> {
    let named = named_tags(steam_tags, vocab);
    if !named.is_empty() {
        named
    } else {
        match_tags(name, vocab, 3)
    }
}

pub fn has_any(tags: &[String]) -> impl Fn(&App) -> bool {
    let wanted: HashSet<String> = tags.iter().map(|t| key(t)).collect();
    move |a: &App| a.tags.iter().any(|t| wanted.contains(&key(t)))
}

// ---- One report per day ----

pub struct Days {
    pub days: Vec<String>,
    pub reports: Vec<Option<Arc<Report>>>,
    pub ids: Vec<String>,
    pub total_days: usize,
}

/// The last report of each Pacific day (seed included, as the site does), the latest `limit` days.
pub fn load_days(store: &Store, limit: Option<usize>) -> Days {
    let mut by_day: BTreeMap<String, String> = BTreeMap::new();
    for s in store.list_all() {
        by_day.entry(day_of(&s.generated_at)).or_insert(s.id);
    }
    let all: Vec<String> = by_day.keys().cloned().collect();
    let days: Vec<String> = match limit {
        Some(n) if all.len() > n => all[all.len() - n..].to_vec(),
        _ => all.clone(),
    };
    let ids: Vec<String> = days.iter().map(|d| by_day[d].clone()).collect();
    Days { reports: ids.iter().map(|id| store.get(id)).collect(), days, ids, total_days: all.len() }
}

// ---- lib/trends.ts ----

#[derive(Clone, Copy, PartialEq)]
pub enum Range {
    D14,
    D30,
    D90,
    All,
}

impl Range {
    pub const ALL: [Range; 4] = [Range::D14, Range::D30, Range::D90, Range::All];
    pub fn parse(v: Option<&str>) -> Range {
        match v {
            Some("all") => Range::All,
            Some("14") => Range::D14,
            Some("90") => Range::D90,
            _ => Range::D30,
        }
    }
    pub fn id(self) -> &'static str {
        match self {
            Range::D14 => "14",
            Range::D30 => "30",
            Range::D90 => "90",
            Range::All => "all",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Range::D14 => "14 days",
            Range::D30 => "30 days",
            Range::D90 => "90 days",
            Range::All => "All",
        }
    }
    fn limit(self) -> Option<usize> {
        match self {
            Range::D14 => Some(14),
            Range::D30 => Some(30),
            Range::D90 => Some(90),
            Range::All => None,
        }
    }
}

pub struct Since {
    pub value: String,
    pub since: String,
}

pub struct CategoryHistory {
    pub name: String,
    pub cells: Vec<Option<Verdict>>,
    pub changes: usize,
    pub net: i32,
    pub streak: usize,
    pub days_at: HashMap<Verdict, usize>,
    pub latest: Option<Category>,
    pub latest_day: Option<String>,
    pub prices: Vec<Since>,
    pub scopes: Vec<Since>,
    pub flip_ifs: Vec<Option<String>>,
}

#[derive(Clone, Copy, PartialEq)]
pub enum EventKind {
    Move,
    Added,
    Dropped,
}

pub struct TrendEvent {
    pub day: String,
    pub name: String,
    pub kind: EventKind,
    pub from: Option<Verdict>,
    pub to: Option<Verdict>,
    pub up: bool,
    pub expected: Option<String>,
}

pub struct TagRow {
    pub tag: String,
    pub shares: Vec<Option<i64>>,
}

pub struct TrendHistory {
    pub days: Vec<String>,
    pub total_days: usize,
    pub ids: Vec<String>,
    pub mix: Vec<HashMap<Verdict, usize>>,
    pub categories: Vec<CategoryHistory>,
    pub events: Vec<TrendEvent>,
    pub tag_rows: Vec<TagRow>,
    pub market_days: usize,
    /// Every followed category in the order it was found (the CSV's order).
    pub verdict_rows: Vec<(String, Vec<Option<Verdict>>)>,
}

fn tracked_names(reports: &[Option<Arc<Report>>]) -> Vec<String> {
    let mut names: Vec<String> = vec![];
    for r in reports.iter().rev() {
        for c in r.iter().flat_map(|r| r.categories.iter()) {
            if !names.iter().any(|x| lower_trim(x) == lower_trim(&c.name) || similar(x, &c.name)) {
                names.push(c.name.clone());
            }
        }
    }
    names
}

/// Tag shares among each day's popular new indie releases (lib/trends.ts tagRowsOf; skips only "Indie").
pub fn tag_rows(reports: &[Option<Arc<Report>>], top: usize) -> (Vec<TagRow>, usize) {
    let share_maps: Vec<Option<Vec<(String, i64)>>> = reports
        .iter()
        .map(|r| {
            let apps = r.as_ref().and_then(|r| r.market.as_ref()).map(|m| &m.new_indie)?;
            if apps.is_empty() {
                return None;
            }
            // Insertion order matters for ties when sorting (a stable sort over first-seen order).
            let mut counts: Vec<(String, i64)> = vec![];
            for a in apps {
                for t in &a.tags {
                    if t == "Indie" {
                        continue;
                    }
                    match counts.iter_mut().find(|(k, _)| k == t) {
                        Some(e) => e.1 += 1,
                        None => counts.push((t.clone(), 1)),
                    }
                }
            }
            Some(counts.into_iter().map(|(t, n)| (t, js_round(n as f64 / apps.len() as f64 * 100.0) as i64)).collect())
        })
        .collect();
    let last = share_maps.iter().rev().find_map(|m| m.as_ref());
    let mut top_tags: Vec<(String, i64)> = last.cloned().unwrap_or_default();
    top_tags.sort_by(|a, b| b.1.cmp(&a.1));
    let rows = top_tags
        .into_iter()
        .take(top)
        .map(|(tag, _)| TagRow { shares: share_maps.iter().map(|m| m.as_ref().map(|m| m.iter().find(|(t, _)| *t == tag).map(|x| x.1).unwrap_or(0))).collect(), tag })
        .collect();
    (rows, share_maps.iter().filter(|m| m.is_some()).count())
}

fn distinct_over_time(days: &[String], values: Vec<Option<String>>) -> Vec<Since> {
    let mut out: Vec<Since> = vec![];
    for (i, v) in values.into_iter().enumerate() {
        let Some(t) = v.map(|x| x.trim().to_string()).filter(|x| !x.is_empty()) else { continue };
        if out.last().map(|l| l.value != t).unwrap_or(true) {
            out.push(Since { value: t, since: days[i].clone() });
        }
    }
    out
}

pub fn trend_history(store: &Store, range: Range) -> TrendHistory {
    let Days { days, reports, ids, total_days } = load_days(store, range.limit());
    let names = tracked_names(&reports);

    let mut categories: Vec<CategoryHistory> = names
        .iter()
        .map(|name| {
            let found: Vec<Option<Category>> = reports.iter().map(|r| r.as_ref().and_then(|r| find_cat(&r.categories, name)).cloned()).collect();
            let cells: Vec<Option<Verdict>> = found.iter().map(|c| c.as_ref().map(|c| c.verdict)).collect();
            let present: Vec<(Verdict, usize)> = cells.iter().enumerate().filter_map(|(i, v)| v.map(|v| (v, i))).collect();
            let changes = present.windows(2).filter(|w| w[0].0 != w[1].0).count();
            let mut days_at: HashMap<Verdict, usize> = Verdict::ALL.iter().map(|v| (*v, 0)).collect();
            for (v, _) in &present {
                *days_at.get_mut(v).unwrap() += 1;
            }
            let mut streak = 0;
            if let Some(Some(last)) = cells.last() {
                for c in cells.iter().rev() {
                    if *c == Some(*last) {
                        streak += 1;
                    } else {
                        break;
                    }
                }
            }
            let last_idx = present.last().map(|p| p.1);
            CategoryHistory {
                name: name.clone(),
                changes,
                net: if present.len() > 1 { present[0].0.rank() - present[present.len() - 1].0.rank() } else { 0 },
                streak,
                days_at,
                latest: last_idx.and_then(|i| found[i].clone()),
                latest_day: last_idx.map(|i| days[i].clone()),
                prices: distinct_over_time(&days, found.iter().map(|c| c.as_ref().and_then(|c| c.price.clone())).collect()),
                scopes: distinct_over_time(&days, found.iter().map(|c| c.as_ref().and_then(|c| c.scope.clone())).collect()),
                flip_ifs: found.iter().map(|c| c.as_ref().and_then(|c| c.flip_if.clone())).collect(),
                cells,
            }
        })
        .collect();

    let mut events: Vec<TrendEvent> = vec![];
    for c in &categories {
        let mut prev: Option<Verdict> = None;
        let mut prev_flip: Option<String> = None;
        for (i, v) in c.cells.iter().enumerate() {
            if let (Some(v), Some(p)) = (v, prev) {
                if *v != p {
                    events.push(TrendEvent { day: days[i].clone(), name: c.name.clone(), kind: EventKind::Move, from: Some(p), to: Some(*v), up: v.rank() < p.rank(), expected: prev_flip.clone().filter(|x| !x.is_empty()) });
                }
            }
            if v.is_some() {
                prev_flip = c.flip_ifs[i].clone();
            }
            if v.is_some() && prev.is_none() && i > 0 {
                events.push(TrendEvent { day: days[i].clone(), name: c.name.clone(), kind: EventKind::Added, from: None, to: *v, up: false, expected: None });
            }
            if v.is_none() && prev.is_some() {
                events.push(TrendEvent { day: days[i].clone(), name: c.name.clone(), kind: EventKind::Dropped, from: prev, to: None, up: false, expected: None });
            }
            prev = *v;
        }
    }
    // Newest day first, then by name (localeCompare; ASCII-insensitive order is close enough for names).
    events.sort_by(|a, b| b.day.cmp(&a.day).then_with(|| locale_cmp(&a.name, &b.name)));

    let mix = reports
        .iter()
        .map(|r| {
            let mut m: HashMap<Verdict, usize> = Verdict::ALL.iter().map(|v| (*v, 0)).collect();
            for c in r.iter().flat_map(|r| r.categories.iter()) {
                *m.get_mut(&c.verdict).unwrap() += 1;
            }
            m
        })
        .collect();

    let verdict_rows = categories.iter().map(|c| (c.name.clone(), c.cells.clone())).collect();
    // Today's board first, then the ones that dropped off (stable).
    let (mut now, gone): (Vec<_>, Vec<_>) = categories.drain(..).partition(|c| c.cells.last().map(|v| v.is_some()).unwrap_or(false));
    now.extend(gone);
    let (tag_rows, market_days) = tag_rows(&reports, 12);
    TrendHistory { days, total_days, ids, mix, categories: now, events, tag_rows, market_days, verdict_rows }
}

/// String.prototype.localeCompare for plain names: case-insensitive first, then lower case before upper.
pub fn locale_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| b.cmp(a))
}

// ---- lib/track-record.ts ----

pub const HORIZON_DAYS: i64 = 30;
const MIN_POOL: usize = 4 * MIN_APPS;

pub struct CallResult {
    pub name: String,
    pub verdict: Verdict,
    pub day: String,
    pub n: usize,
    pub pool: usize,
    pub ratio: f64,
    pub held: bool,
}

pub struct VerdictRecord {
    pub calls: usize,
    pub held: usize,
    pub median_ratio: f64,
}

pub struct TrackRecord {
    pub horizon_days: i64,
    pub results: Vec<CallResult>,
    pub by_verdict: HashMap<Verdict, VerdictRecord>,
    pub held: usize,
    pub pending: usize,
    pub unjudged: usize,
    pub next_due: Option<String>,
}

pub fn track_record(store: &Store, as_of: i64) -> TrackRecord {
    let mut by_day: BTreeMap<String, String> = BTreeMap::new();
    for s in store.list_all() {
        if dates::parse_iso(&s.generated_at).map(|t| t <= as_of).unwrap_or(false) {
            by_day.entry(day_of(&s.generated_at)).or_insert(s.id);
        }
    }
    let reports: Vec<Arc<Report>> = by_day.values().filter_map(|id| store.get(id)).collect();

    let mut sightings: Vec<(i64, &App)> = vec![];
    for r in &reports {
        let (Some(m), Some(at)) = (r.market.as_ref(), r.market_at()) else { continue };
        for a in &m.new_indie {
            sightings.push((at, a));
        }
    }
    let last_snapshot = sightings.iter().map(|s| s.0).max().unwrap_or(0);
    let vocab = build_vocab(sightings.iter().map(|s| s.1));

    struct Call {
        name: String,
        verdict: Verdict,
        at: i64,
        day: String,
        steam_tags: Option<Vec<String>>,
    }
    let mut calls: Vec<Call> = vec![];
    // Insertion-ordered map of followed names (key → last name and verdict).
    let mut last: Vec<(String, String, Verdict)> = vec![];
    for r in &reports {
        for c in &r.categories {
            let k = last.iter().find(|(k, n, _)| *k == lower_trim(&c.name) || similar(n, &c.name)).map(|x| x.0.clone()).unwrap_or_else(|| lower_trim(&c.name));
            let prev = last.iter().find(|x| x.0 == k).map(|x| x.2);
            if prev != Some(c.verdict) {
                calls.push(Call { name: c.name.clone(), verdict: c.verdict, at: dates::parse_iso(&r.generated_at).unwrap_or(0), day: day_of(&r.generated_at), steam_tags: c.steam_tags.clone() });
            }
            match last.iter_mut().find(|x| x.0 == k) {
                Some(e) => {
                    e.1 = c.name.clone();
                    e.2 = c.verdict;
                }
                None => last.push((k, c.name.clone(), c.verdict)),
            }
        }
    }

    let mut results: Vec<CallResult> = vec![];
    let (mut pending, mut unjudged) = (0, 0);
    let mut next_due: Option<i64> = None;
    for call in &calls {
        let end = call.at + HORIZON_DAYS * DAY_MS;
        if end > last_snapshot {
            pending += 1;
            next_due = Some(next_due.map_or(end, |n| n.min(end)));
            continue;
        }
        let mut latest: HashMap<i64, (i64, &App)> = HashMap::new();
        for &(at, app) in &sightings {
            if at < call.at || at > end || app.reviews.is_none() {
                continue;
            }
            let Some(rel) = app.released.as_deref().and_then(dates::parse_iso) else { continue };
            if rel < call.at - DAY_MS {
                continue;
            }
            match latest.get(&app.appid) {
                Some(p) if at <= p.0 => {}
                _ => {
                    latest.insert(app.appid, (at, app));
                }
            }
        }
        let paced: Vec<(&App, f64)> = latest
            .values()
            .map(|(at, app)| {
                let rel = dates::parse_iso(app.released.as_deref().unwrap_or("")).unwrap_or(0);
                (*app, app.reviews.unwrap_or(0.0) / MIN_AGE_DAYS.max((*at - rel) as f64 / DAY_MS as f64))
            })
            .collect();
        let tags = tags_for(&call.name, &call.steam_tags, &vocab);
        let has = has_any(&tags);
        let group: Vec<f64> = paced.iter().filter(|p| has(p.0)).map(|p| p.1).collect();
        let pool_pace = median(&paced.iter().map(|p| p.1).collect::<Vec<_>>());
        let judgeable = !tags.is_empty() && paced.len() >= MIN_POOL && pool_pace > 0.0 && (group.len() >= 3 || group.is_empty());
        if !judgeable {
            unjudged += 1;
            continue;
        }
        let ratio = if group.is_empty() { 0.0 } else { median(&group) / pool_pace };
        results.push(CallResult {
            name: call.name.clone(),
            verdict: call.verdict,
            day: call.day.clone(),
            n: group.len(),
            pool: paced.len(),
            ratio,
            held: if call.verdict.positive() { ratio >= 1.0 } else { ratio < 1.0 },
        });
    }
    let by_verdict = Verdict::ALL
        .iter()
        .map(|v| {
            let rs: Vec<&CallResult> = results.iter().filter(|r| r.verdict == *v).collect();
            (*v, VerdictRecord { calls: rs.len(), held: rs.iter().filter(|r| r.held).count(), median_ratio: median(&rs.iter().map(|r| r.ratio).collect::<Vec<_>>()) })
        })
        .collect();
    // Newest first; equal days keep their order (a stable sort, as in the site).
    results.sort_by(|a, b| b.day.cmp(&a.day));
    TrackRecord {
        horizon_days: HORIZON_DAYS,
        held: results.iter().filter(|r| r.held).count(),
        results,
        by_verdict,
        pending,
        unjudged,
        next_due: next_due.map(dates::pacific_day),
    }
}
