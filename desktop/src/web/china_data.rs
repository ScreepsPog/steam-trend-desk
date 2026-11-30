//! Measured numbers for the China page, from saved snapshots only (ports of lib/china.ts getChinaMeasured
//! and lib/ai.ts getAiMeasured), plus reading the weekly China research files (.data/china/).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use super::dates::{self, DAY_MS};
use super::history::{build_vocab, has_any, skip_tag, tags_for, MIN_AGE_DAYS};
use super::period::is_week_id;
use super::reports::{App, Report, Store};
use super::text::{js_round, key, median};

pub const MIN_REVIEWS: f64 = 20.0;
pub const MIN_GAMES: usize = 3;
const CHINA_WINDOW_DAYS: i64 = 30;
const AI_WINDOW_DAYS: i64 = 90;
pub const MIN_AI_GAMES: usize = 3;
const CHINA_STALE_MS: i64 = 28 * 60_000;

// ---- Research files ----

pub fn get_china(root: &Path, week: &str) -> Option<Value> {
    if !is_week_id(week) {
        return None;
    }
    let mut r: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".data").join("china").join(format!("{}_china.json", week))).ok()?).ok()?;
    if r["state"] == "running" && r["createdAt"].as_str().and_then(dates::parse_iso).map(|t| dates::now_ms() - t > CHINA_STALE_MS).unwrap_or(false) {
        r["state"] = json!("failed");
        r["error"] = json!("Stopped without finishing (the app was probably closed while it ran).");
    }
    // Research saved before the report-style fields existed reads as having none.
    if r["result"].is_object() {
        for k in ["tldr", "categories", "breakouts", "recommendations", "niches", "avoid", "caveats"] {
            if !r["result"][k].is_array() {
                r["result"][k] = json!([]);
            }
        }
    }
    Some(r)
}

/// Newest first.
pub fn list_china(root: &Path) -> Vec<Value> {
    let mut files: Vec<String> = std::fs::read_dir(root.join(".data").join("china")).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with("_china.json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.iter().filter_map(|f| get_china(root, &f[..10.min(f.len())])).collect()
}

// ---- Latest sighting of each game in the window ----

#[derive(Clone)]
struct Seen {
    at: i64,
    app: App,
    top: bool,
}

/// Each game's latest sighting (top sellers and new indie lists) that has the data `want` asks for.
fn sightings(store: &Store, as_of: i64, window_days: i64, want: impl Fn(&App) -> bool) -> (Vec<Seen>, usize) {
    let from = as_of - window_days * DAY_MS;
    let reports: Vec<Arc<Report>> = store
        .list_all()
        .into_iter()
        .filter(|s| dates::parse_iso(&s.generated_at).map(|t| t <= as_of && t >= from).unwrap_or(false))
        .filter_map(|s| store.get(&s.id))
        .filter(|r| r.market.is_some())
        .collect();
    let mut order: Vec<i64> = vec![];
    let mut latest: HashMap<i64, Seen> = HashMap::new();
    let mut snapshots = 0;
    for r in &reports {
        let (Some(m), Some(at)) = (r.market.as_ref(), r.market_at()) else { continue };
        let mut any = false;
        for (top, apps) in [(true, &m.top_sellers), (false, &m.new_indie)] {
            for app in apps {
                if !want(app) {
                    continue;
                }
                any = true;
                match latest.get_mut(&app.appid) {
                    None => {
                        order.push(app.appid);
                        latest.insert(app.appid, Seen { at, app: app.clone(), top });
                    }
                    Some(prev) => {
                        // A game ever seen among the top sellers counts as one; the latest sighting wins.
                        let which = prev.top || top;
                        if at >= prev.at {
                            *prev = Seen { at, app: app.clone(), top: which };
                        } else {
                            prev.top = which;
                        }
                    }
                }
            }
        }
        if any {
            snapshots += 1;
        }
    }
    (order.iter().map(|id| latest[id].clone()).collect(), snapshots)
}

fn pace_of(s: &Seen) -> f64 {
    let rel = s.app.released.as_deref().and_then(dates::parse_iso).unwrap_or(0);
    s.app.reviews.unwrap_or(0.0) / MIN_AGE_DAYS.max((s.at - rel) as f64 / DAY_MS as f64)
}

// ---- lib/china.ts getChinaMeasured ----

#[derive(Clone)]
pub struct ZhGame {
    pub appid: i64,
    pub name: String,
    pub share: f64,
    pub total: f64,
    pub supported: Option<bool>,
    pub price: Option<String>,
    pub price_cn: Option<String>,
    pub top: bool,
}

pub struct ZhShare {
    pub share: f64,
    pub n: usize,
}

pub struct ChinaMeasured {
    pub snapshots: usize,
    pub window_days: i64,
    pub games: usize,
    pub top_share: Option<ZhShare>,
    pub new_share: Option<ZhShare>,
    pub support_top: Option<(usize, usize)>,
    pub support_new: Option<(usize, usize)>,
    pub pace: Option<((f64, usize), (f64, usize))>,
    pub by_tag: Vec<(String, f64, usize)>,
    pub top_games: Vec<ZhGame>,
    pub wanted: Vec<ZhGame>,
    pub by_category: HashMap<String, ZhShare>,
}

fn share_of(a: &App) -> Option<f64> {
    let z = a.zh.as_ref()?;
    let total = z.total.filter(|t| *t != 0.0)?;
    Some((z.reviews.unwrap_or(0.0) / total).min(1.0))
}

/// `categories`: (name, steamTags) of the board being shown.
pub fn china_measured(store: &Store, as_of: i64, categories: &[(String, Option<Vec<String>>)]) -> ChinaMeasured {
    let (seen, snapshots) = sightings(store, as_of, CHINA_WINDOW_DAYS, |a| a.zh.is_some());
    let measured: Vec<&Seen> = seen.iter().filter(|s| s.app.zh.as_ref().and_then(|z| z.total).unwrap_or(0.0) >= MIN_REVIEWS && share_of(&s.app).is_some()).collect();
    let games: Vec<ZhGame> = measured
        .iter()
        .map(|s| {
            let z = s.app.zh.as_ref().unwrap();
            ZhGame { appid: s.app.appid, name: s.app.name.clone(), share: share_of(&s.app).unwrap(), total: z.total.unwrap_or(0.0), supported: z.supported, price: s.app.price.clone(), price_cn: z.price_cn.clone(), top: s.top }
        })
        .collect();
    let share = |xs: Vec<&ZhGame>| -> Option<ZhShare> { if xs.is_empty() { None } else { Some(ZhShare { share: median(&xs.iter().map(|g| g.share).collect::<Vec<_>>()), n: xs.len() }) } };
    let support = |top: bool| {
        let known: Vec<&Seen> = seen.iter().filter(|s| s.top == top && s.app.zh.as_ref().and_then(|z| z.supported).is_some()).collect();
        if known.is_empty() { None } else { Some((known.iter().filter(|s| s.app.zh.as_ref().and_then(|z| z.supported) == Some(true)).count(), known.len())) }
    };
    let fresh: Vec<&Seen> = seen.iter().filter(|s| !s.top && s.app.released.is_some() && s.app.zh.as_ref().and_then(|z| z.supported).is_some()).collect();
    let with_zh: Vec<f64> = fresh.iter().filter(|s| s.app.zh.as_ref().and_then(|z| z.supported) == Some(true)).map(|s| pace_of(s)).collect();
    let without: Vec<f64> = fresh.iter().filter(|s| s.app.zh.as_ref().and_then(|z| z.supported) == Some(false)).map(|s| pace_of(s)).collect();

    let mut tag_order: Vec<String> = vec![];
    let mut tag_map: HashMap<String, (String, Vec<f64>)> = HashMap::new();
    for s in &measured {
        let mut uniq: Vec<&String> = vec![];
        for t in &s.app.tags {
            if !uniq.contains(&t) {
                uniq.push(t);
            }
        }
        for t in uniq {
            if skip_tag(t) {
                continue;
            }
            let k = key(t);
            if !tag_map.contains_key(&k) {
                tag_order.push(k.clone());
                tag_map.insert(k.clone(), (t.clone(), vec![]));
            }
            tag_map.get_mut(&k).unwrap().1.push(share_of(&s.app).unwrap());
        }
    }
    let mut by_tag: Vec<(String, f64, usize)> = tag_order.iter().map(|k| &tag_map[k]).filter(|e| e.1.len() >= MIN_GAMES).map(|e| (e.0.clone(), median(&e.1), e.1.len())).collect();
    by_tag.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(b.2.cmp(&a.2)));

    let vocab = build_vocab(seen.iter().map(|s| &s.app));
    let by_app: HashMap<i64, &App> = seen.iter().map(|s| (s.app.appid, &s.app)).collect();
    let mut by_category = HashMap::new();
    for (name, steam_tags) in categories {
        let tags = tags_for(name, steam_tags, &vocab);
        if tags.is_empty() {
            continue;
        }
        let has = has_any(&tags);
        if let Some(s) = share(games.iter().filter(|g| has(by_app[&g.appid])).collect()) {
            if s.n >= MIN_GAMES {
                by_category.insert(name.clone(), s);
            }
        }
    }
    let mut top_games: Vec<ZhGame> = games.iter().filter(|g| g.total >= 100.0).cloned().collect();
    top_games.sort_by(|a, b| b.share.partial_cmp(&a.share).unwrap_or(std::cmp::Ordering::Equal));
    top_games.truncate(10);
    let mut wanted: Vec<ZhGame> = games.iter().filter(|g| g.supported == Some(false) && g.share >= 0.15).cloned().collect();
    wanted.sort_by(|a, b| b.share.partial_cmp(&a.share).unwrap_or(std::cmp::Ordering::Equal));
    wanted.truncate(6);
    ChinaMeasured {
        snapshots,
        window_days: CHINA_WINDOW_DAYS,
        games: games.len(),
        top_share: share(games.iter().filter(|g| g.top).collect()),
        new_share: share(games.iter().filter(|g| !g.top).collect()),
        support_top: support(true),
        support_new: support(false),
        pace: if with_zh.len() >= MIN_GAMES && without.len() >= MIN_GAMES { Some(((median(&with_zh), with_zh.len()), (median(&without), without.len()))) } else { None },
        by_tag,
        top_games,
        wanted,
        by_category,
    }
}

// ---- lib/ai.ts getAiMeasured ----

pub const AI_USES: [(&str, &str); 9] = [
    ("translation", "Translation"),
    ("code", "Code"),
    ("writing", "Writing & dialogue"),
    ("art", "Art & images"),
    ("models", "3D models & animation"),
    ("voice", "Voice"),
    ("audio", "Music & sound"),
    ("marketing", "Store page & marketing"),
    ("live", "Generated during play"),
];

pub const AI_LEVELS: [(&str, &str, &str); 6] = [
    ("none", "No AI disclosed", "No AI disclosure on the store page"),
    ("light", "Tools only", "Translation, code or marketing only"),
    ("assets", "Some assets", "Some art, sound, voice or text made with AI"),
    ("heavy", "Heavy", "Many kinds of assets, or most of the game's content"),
    ("live", "Live AI", "Content generated by AI while you play"),
    ("unclear", "Disclosed, unclear use", "A disclosure the app couldn't sort"),
];

pub fn ai_use_label(u: &str) -> &'static str {
    AI_USES.iter().find(|x| x.0 == u).map(|x| x.1).unwrap_or("")
}
pub fn ai_level(l: &str) -> (&'static str, &'static str) {
    AI_LEVELS.iter().find(|x| x.0 == l).map(|x| (x.1, x.2)).unwrap_or(("", ""))
}
fn level_index(l: &str) -> i64 {
    AI_LEVELS.iter().position(|x| x.0 == l).map(|i| i as i64).unwrap_or(-1)
}

#[derive(Default)]
pub struct AiGroup {
    pub n: usize,
    pub paced: usize,
    pub median_pace: Option<f64>,
    pub median_positive: Option<f64>,
    pub zh_share: Option<f64>,
    pub zh_positive: Option<f64>,
    pub zh_n: usize,
}

pub struct AiGame {
    pub appid: i64,
    pub name: String,
    pub level: String,
    pub uses: Vec<String>,
    pub text: Option<String>,
    pub reviews: Option<f64>,
    pub positive_pct: Option<f64>,
    pub zh_share: Option<f64>,
}

pub struct AiMeasured {
    pub window_days: i64,
    pub known: usize,
    pub disclosed: usize,
    pub share_top: Option<(usize, usize)>,
    pub share_new: Option<(usize, usize)>,
    pub with_ai: AiGroup,
    pub without_ai: AiGroup,
    pub by_level: Vec<(String, AiGroup)>,
    pub by_use: Vec<(String, AiGroup)>,
    pub games: Vec<AiGame>,
}

fn zh_share(a: &App) -> Option<f64> {
    let z = a.zh.as_ref()?;
    let total = z.total.filter(|t| *t >= 20.0)?;
    Some((z.reviews.unwrap_or(0.0) / total).min(1.0))
}
fn zh_positive(a: &App) -> Option<f64> {
    let z = a.zh.as_ref()?;
    let r = z.reviews.filter(|r| *r >= 10.0)?;
    Some(z.positive? / r * 100.0)
}

fn group(xs: &[&Seen]) -> AiGroup {
    let paces: Vec<f64> = xs.iter().filter(|s| !s.top && s.app.released.is_some() && s.app.reviews.is_some()).map(|s| pace_of(s)).collect();
    let pos: Vec<f64> = xs.iter().filter_map(|s| s.app.positive_pct).collect();
    let zs: Vec<f64> = xs.iter().filter_map(|s| zh_share(&s.app)).collect();
    let zp: Vec<f64> = xs.iter().filter_map(|s| zh_positive(&s.app)).collect();
    AiGroup {
        n: xs.len(),
        paced: paces.len(),
        median_pace: (!paces.is_empty()).then(|| median(&paces)),
        median_positive: (!pos.is_empty()).then(|| js_round(median(&pos))),
        zh_share: (!zs.is_empty()).then(|| median(&zs)),
        zh_positive: (!zp.is_empty()).then(|| js_round(median(&zp))),
        zh_n: zs.len(),
    }
}

pub fn ai_measured(store: &Store, as_of: i64) -> AiMeasured {
    let (seen, _) = sightings(store, as_of, AI_WINDOW_DAYS, |a| a.ai.is_some());
    let ai: Vec<&Seen> = seen.iter().filter(|s| s.app.ai.as_ref().map(|a| a.disclosed).unwrap_or(false)).collect();
    let no_ai: Vec<&Seen> = seen.iter().filter(|s| !s.app.ai.as_ref().map(|a| a.disclosed).unwrap_or(false)).collect();
    let share = |top: bool| {
        let xs: Vec<&Seen> = seen.iter().filter(|s| s.top == top).collect();
        if xs.is_empty() { None } else { Some((xs.iter().filter(|s| s.app.ai.as_ref().map(|a| a.disclosed).unwrap_or(false)).count(), xs.len())) }
    };
    let by_level = AI_LEVELS
        .iter()
        .map(|(l, _, _)| (l.to_string(), group(&seen.iter().filter(|s| s.app.ai.as_ref().map(|a| a.level == *l).unwrap_or(false)).collect::<Vec<_>>())))
        .filter(|x| x.1.n > 0)
        .collect();
    let mut by_use: Vec<(String, AiGroup)> = AI_USES
        .iter()
        .map(|(u, _)| (u.to_string(), group(&ai.iter().copied().filter(|s| s.app.ai.as_ref().map(|a| a.uses.iter().any(|x| x == u)).unwrap_or(false)).collect::<Vec<_>>())))
        .filter(|x| x.1.n > 0)
        .collect();
    by_use.sort_by(|a, b| b.1.n.cmp(&a.1.n));
    let mut games: Vec<AiGame> = ai
        .iter()
        .map(|s| {
            let a = s.app.ai.as_ref().unwrap();
            AiGame { appid: s.app.appid, name: s.app.name.clone(), level: a.level.clone(), uses: a.uses.clone(), text: a.text.clone(), reviews: s.app.reviews, positive_pct: s.app.positive_pct, zh_share: zh_share(&s.app) }
        })
        .collect();
    games.sort_by(|a, b| level_index(&b.level).cmp(&level_index(&a.level)).then(b.reviews.unwrap_or(0.0).partial_cmp(&a.reviews.unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal)));
    games.truncate(12);
    AiMeasured {
        window_days: AI_WINDOW_DAYS,
        known: seen.len(),
        disclosed: ai.len(),
        share_top: share(true),
        share_new: share(false),
        with_ai: group(&ai),
        without_ai: group(&no_ai),
        by_level,
        by_use,
        games,
    }
}
