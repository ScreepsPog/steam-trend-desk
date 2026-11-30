//! Saved reports (.data/reports/<id>.json, plus data/seed-report.json), read the way lib/storage.ts reads
//! them: newest first by id, scrubbed of blocked-page sentences (lib/scrub.ts). Only the parts the Rust
//! pages use are kept in memory, and each report is parsed once (saved reports never change).

use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use super::dates;
use super::text::scrub_text;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Verdict {
    Build,
    Consider,
    Careful,
    Avoid,
}

impl Verdict {
    pub const ALL: [Verdict; 4] = [Verdict::Build, Verdict::Consider, Verdict::Careful, Verdict::Avoid];
    pub fn parse(s: &str) -> Option<Verdict> {
        match s {
            "build" => Some(Verdict::Build),
            "consider" => Some(Verdict::Consider),
            "careful" => Some(Verdict::Careful),
            "avoid" => Some(Verdict::Avoid),
            _ => None,
        }
    }
    pub fn id(self) -> &'static str {
        match self {
            Verdict::Build => "build",
            Verdict::Consider => "consider",
            Verdict::Careful => "careful",
            Verdict::Avoid => "avoid",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Verdict::Build => "Build",
            Verdict::Consider => "Consider",
            Verdict::Careful => "Careful",
            Verdict::Avoid => "Avoid",
        }
    }
    /// lib/trends.ts RANK: 0 = best bet.
    pub fn rank(self) -> i32 {
        match self {
            Verdict::Build => 0,
            Verdict::Consider => 1,
            Verdict::Careful => 2,
            Verdict::Avoid => 3,
        }
    }
    pub fn positive(self) -> bool {
        matches!(self, Verdict::Build | Verdict::Consider)
    }
}

#[derive(Clone, Debug, Default)]
pub struct Example {
    pub name: String,
    pub appid: Option<i64>,
}

#[derive(Clone, Debug)]
pub struct Category {
    pub name: String,
    pub verdict: Verdict,
    pub pitch: String,
    pub odds: Option<String>,
    pub price: Option<String>,
    pub scope: Option<String>,
    pub examples: Vec<Example>,
    pub winning_hook: Option<String>,
    pub risks: Option<String>,
    pub engine_fit: Option<String>,
    pub confidence: Option<String>,
    pub flip_if: Option<String>,
    pub steam_tags: Option<Vec<String>>,
}

/// Chinese-language data from Valve's store APIs (MarketApp.zh).
#[derive(Clone, Debug, Default)]
pub struct Zh {
    pub supported: Option<bool>,
    pub reviews: Option<f64>,
    pub total: Option<f64>,
    pub positive: Option<f64>,
    pub price_cn: Option<String>,
}

/// The store page's AI Generated Content Disclosure (MarketApp.ai, lib/ai.ts).
#[derive(Clone, Debug, Default)]
pub struct Ai {
    pub disclosed: bool,
    pub uses: Vec<String>,
    pub level: String,
    pub text: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct App {
    pub appid: i64,
    pub name: String,
    pub price: Option<String>,
    pub released: Option<String>,
    pub coming_soon: bool,
    pub reviews: Option<f64>,
    pub positive_pct: Option<f64>,
    pub tags: Vec<String>,
    pub zh: Option<Zh>,
    pub ai: Option<Ai>,
}

#[derive(Clone, Debug, Default)]
pub struct Market {
    pub fetched_at: String,
    pub top_sellers: Vec<App>,
    pub new_indie: Vec<App>,
    pub upcoming_indie: Vec<App>,
}

#[derive(Clone, Debug)]
pub struct Report {
    pub id: String,
    pub generated_at: String,
    pub origin: String,
    pub categories: Vec<Category>,
    pub market: Option<Market>,
}

impl Report {
    /// When its Steam lists were read (else when it was written), in ms.
    pub fn market_at(&self) -> Option<i64> {
        let m = self.market.as_ref()?;
        dates::parse_iso(if m.fetched_at.is_empty() { &self.generated_at } else { &m.fetched_at })
    }
}

#[derive(Clone, Debug)]
pub struct Summary {
    pub id: String,
    pub generated_at: String,
    pub origin: String,
}

// ---- Reading tolerant JSON ----

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(String::from)
}
/// A prose field, scrubbed; empty counts as missing (the pages hide empty fields).
fn prose(v: &Value, k: &str) -> Option<String> {
    s(v, k).map(|t| scrub_text(&t))
}
fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}
fn strings(v: &Value, k: &str) -> Option<Vec<String>> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
}

fn app_of(v: &Value) -> Option<App> {
    Some(App {
        appid: v.get("appid").and_then(Value::as_i64)?,
        name: s(v, "name").unwrap_or_default(),
        price: s(v, "price"),
        released: s(v, "released"),
        coming_soon: v.get("comingSoon").and_then(Value::as_bool).unwrap_or(false),
        reviews: num(v, "reviews"),
        positive_pct: num(v, "positivePct"),
        tags: strings(v, "tags").unwrap_or_default(),
        zh: v.get("zh").filter(|z| z.is_object()).map(|z| Zh {
            supported: z.get("supported").and_then(Value::as_bool),
            reviews: num(z, "reviews"),
            total: num(z, "total"),
            positive: num(z, "positive"),
            price_cn: s(z, "priceCN"),
        }),
        ai: v.get("ai").filter(|a| a.is_object()).map(|a| Ai {
            disclosed: a.get("disclosed").and_then(Value::as_bool).unwrap_or(false),
            uses: strings(a, "uses").unwrap_or_default(),
            level: s(a, "level").unwrap_or_default(),
            text: s(a, "text"),
        }),
    })
}

fn apps(v: &Value, k: &str) -> Vec<App> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(app_of).collect()).unwrap_or_default()
}

fn category_of(v: &Value) -> Option<Category> {
    Some(Category {
        name: s(v, "name")?,
        verdict: Verdict::parse(v.get("verdict")?.as_str()?)?,
        pitch: prose(v, "pitch").unwrap_or_default(),
        odds: prose(v, "odds"),
        price: prose(v, "price"),
        scope: prose(v, "scope"),
        examples: v
            .get("examples")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|e| Some(Example { name: s(e, "name")?, appid: e.get("appid").and_then(Value::as_i64) })).collect())
            .unwrap_or_default(),
        winning_hook: prose(v, "winningHook"),
        risks: prose(v, "risks"),
        engine_fit: prose(v, "engineFit"),
        confidence: prose(v, "confidence"),
        flip_if: prose(v, "flipIf"),
        steam_tags: strings(v, "steamTags").map(|t| t.into_iter().map(|x| scrub_text(&x)).filter(|x| !x.is_empty()).collect()),
    })
}

fn report_of(v: &Value) -> Option<Report> {
    Some(Report {
        id: s(v, "id")?,
        generated_at: s(v, "generatedAt")?,
        origin: s(v, "origin").unwrap_or_default(),
        categories: v.get("categories").and_then(Value::as_array).map(|a| a.iter().filter_map(category_of).collect()).unwrap_or_default(),
        market: v.get("marketSnapshot").filter(|m| m.is_object()).map(|m| Market {
            fetched_at: s(m, "fetchedAt").unwrap_or_default(),
            top_sellers: apps(m, "topSellers"),
            new_indie: apps(m, "newIndie"),
            upcoming_indie: apps(m, "upcomingIndie"),
        }),
    })
}

// ---- The store ----

pub struct Store {
    root: PathBuf,
    cache: Mutex<HashMap<String, Arc<Report>>>,
    seed: OnceLock<Option<Arc<Report>>>,
    /// Whole reports for the report page (scrubbed), the latest few.
    raw_cache: Mutex<Vec<(String, Arc<Value>)>>,
    seed_raw: OnceLock<Option<Arc<Value>>>,
}

impl Store {
    pub fn new(root: &Path) -> Store {
        Store { root: root.to_path_buf(), cache: Mutex::new(HashMap::new()), seed: OnceLock::new(), raw_cache: Mutex::new(vec![]), seed_raw: OnceLock::new() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn seed(&self) -> Option<Arc<Report>> {
        self.seed
            .get_or_init(|| {
                let text = std::fs::read_to_string(self.root.join("data").join("seed-report.json")).ok()?;
                report_of(&serde_json::from_str(&text).ok()?).map(Arc::new)
            })
            .clone()
    }

    /// Report ids on disk, sorted oldest first.
    fn ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = std::fs::read_dir(self.root.join(".data").join("reports"))
            .map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().and_then(|n| n.strip_suffix(".json")).map(String::from)).collect())
            .unwrap_or_default();
        ids.sort();
        ids
    }

    /// The newest readable report, else the seed (lib/storage.ts getLatestReport).
    pub fn latest(&self) -> Option<Arc<Report>> {
        for id in self.ids().into_iter().rev() {
            if let Some(r) = self.get(&id) {
                return Some(r);
            }
        }
        self.seed()
    }

    /// Every saved report, newest first, plus the seed (lib/storage.ts listAllReports).
    pub fn list_all(&self) -> Vec<Summary> {
        let mut out: Vec<Summary> = self.ids().into_iter().rev().filter_map(|id| summary_from_id(&id)).collect();
        if let Some(seed) = self.seed() {
            out.push(Summary { id: seed.id.clone(), generated_at: seed.generated_at.clone(), origin: seed.origin.clone() });
        }
        out
    }

    /// A whole report as saved, prose scrubbed (lib/storage.ts getReport), for the report page.
    pub fn raw(&self, id: &str) -> Option<Arc<Value>> {
        let seed = self
            .seed_raw
            .get_or_init(|| {
                let text = std::fs::read_to_string(self.root.join("data").join("seed-report.json")).ok()?;
                Some(Arc::new(super::text::scrub_value(&serde_json::from_str(&text).ok()?)))
            })
            .clone();
        if let Some(seed) = seed {
            if seed["id"].as_str() == Some(id) {
                return Some(seed);
            }
        }
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            return None;
        }
        if let Some((_, v)) = self.raw_cache.lock().unwrap().iter().find(|(k, _)| k == id) {
            return Some(v.clone());
        }
        let text = std::fs::read_to_string(self.root.join(".data").join("reports").join(format!("{}.json", id))).ok()?;
        let v: Value = serde_json::from_str(&text).ok()?;
        if !v.is_object() {
            return None;
        }
        let v = Arc::new(super::text::scrub_value(&v));
        let mut cache = self.raw_cache.lock().unwrap();
        cache.insert(0, (id.to_string(), v.clone()));
        cache.truncate(6);
        Some(v)
    }

    /// The newest readable whole report, else the seed (lib/storage.ts getLatestReport).
    pub fn latest_raw(&self) -> Option<Arc<Value>> {
        for id in self.ids().into_iter().rev() {
            if let Some(r) = self.raw(&id) {
                return Some(r);
            }
        }
        let seed = self.seed()?;
        self.raw(&seed.id)
    }

    /// The newest `n` saved reports plus the seed (lib/storage.ts listReports: the history picker).
    pub fn list_recent(&self, n: usize) -> Vec<Summary> {
        let ids = self.ids();
        let mut out: Vec<Summary> = ids.into_iter().rev().take(n).filter_map(|id| summary_from_id(&id)).collect();
        if let Some(seed) = self.seed() {
            out.push(Summary { id: seed.id.clone(), generated_at: seed.generated_at.clone(), origin: seed.origin.clone() });
        }
        out
    }

    pub fn get(&self, id: &str) -> Option<Arc<Report>> {
        if let Some(seed) = self.seed() {
            if seed.id == id {
                return Some(seed);
            }
        }
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            return None;
        }
        if let Some(r) = self.cache.lock().unwrap().get(id) {
            return Some(r.clone());
        }
        let text = std::fs::read_to_string(self.root.join(".data").join("reports").join(format!("{}.json", id))).ok()?;
        let report = Arc::new(report_of(&serde_json::from_str(&text).ok()?)?);
        self.cache.lock().unwrap().insert(id.to_string(), report.clone());
        Some(report)
    }
}

/// "2026-10-14T13-00-05-123Z_scheduled" → its time and origin, without opening the file.
fn summary_from_id(id: &str) -> Option<Summary> {
    let (stamp, origin) = id.split_once('_')?;
    if !matches!(origin, "seed" | "manual" | "scheduled") {
        return None;
    }
    let b = stamp.as_bytes();
    if b.len() != 24 || b[10] != b'T' || b[23] != b'Z' {
        return None;
    }
    let digits = |r: std::ops::Range<usize>| stamp.get(r.clone()).filter(|x| x.bytes().all(|c| c.is_ascii_digit())).map(|_| ());
    digits(0..4)?;
    digits(11..13)?;
    digits(14..16)?;
    digits(17..19)?;
    digits(20..23)?;
    let generated_at = format!("{}T{}:{}:{}.{}Z", &stamp[..10], &stamp[11..13], &stamp[14..16], &stamp[17..19], &stamp[20..23]);
    Some(Summary { id: id.to_string(), generated_at, origin: origin.to_string() })
}

/// The Pacific day of an ISO time.
pub fn day_of(iso: &str) -> String {
    dates::pacific_day(dates::parse_iso(iso).unwrap_or(0))
}

/// lib/trends.ts findCat: the same name, else a similar one.
pub fn find_cat<'a>(cats: &'a [Category], name: &str) -> Option<&'a Category> {
    let n = super::text::lower_trim(name);
    cats.iter().find(|c| super::text::lower_trim(&c.name) == n).or_else(|| cats.iter().find(|c| super::text::similar(&c.name, name)))
}
