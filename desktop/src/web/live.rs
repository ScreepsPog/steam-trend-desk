//! Live concurrent players from Valve's charts API (port of lib/steam.ts getLiveCharts), for the report's
//! "playing right now" chart. Kept 10 minutes in memory, like Next.js's fetch cache did.

use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::dates::now_ms;
use super::text::form_encode;

const API: &str = "https://api.steampowered.com";

/// The same shape as LiveCharts in lib/types.ts (and a report's chartSnapshot).
pub fn get_live_charts(root: &Path, limit: usize) -> Value {
    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap();
    if let Some((at, v)) = cache.as_ref() {
        if at.elapsed() < Duration::from_secs(600) {
            return trim(v, limit);
        }
    }
    let fetched_at = super::dates::iso(now_ms());
    let v = match fetch(root) {
        Ok(games) => json!({ "fetchedAt": fetched_at, "ok": true, "games": games }),
        // A failure isn't cached, so the next page load tries again.
        Err(e) => return json!({ "fetchedAt": fetched_at, "ok": false, "games": [], "error": e }),
    };
    *cache = Some((Instant::now(), v.clone()));
    trim(&v, limit)
}

fn trim(v: &Value, limit: usize) -> Value {
    let mut v = v.clone();
    if let Some(a) = v["games"].as_array_mut() {
        a.truncate(limit);
    }
    v
}

fn agent() -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new().timeout(Duration::from_secs(8));
    if let Some(p) = std::env::var("HTTPS_PROXY").or_else(|_| std::env::var("https_proxy")).ok().and_then(|u| ureq::Proxy::new(u).ok()) {
        b = b.proxy(p);
    }
    b.build()
}

fn with_input(root: &Path, url: &str, input: Value) -> String {
    let mut u = format!("{}?input_json={}", url, form_encode(&input.to_string()));
    if let Some(k) = crate::util::read_env(root, "STEAM_WEB_API_KEY").filter(|k| !k.is_empty()) {
        u.push_str(&format!("&key={}", form_encode(&k)));
    }
    u
}

fn fetch(root: &Path) -> Result<Vec<Value>, String> {
    let agent = agent();
    let url = with_input(root, &format!("{}/ISteamChartsService/GetGamesByConcurrentPlayers/v1/", API), json!({ "context": { "language": "english", "country_code": "US" }, "data_request": { "include_basic_info": true } }));
    let body: Value = agent.get(&url).call().map_err(|e| format!("Steam API {}", e))?.into_string().ok().and_then(|t| serde_json::from_str(&t).ok()).ok_or("Steam API sent something unreadable")?;
    let rows: Vec<&Value> = body["response"]["ranks"].as_array().map(|a| a.iter().filter(|r| r["appid"].as_i64().unwrap_or(0) != 0).take(25).collect()).unwrap_or_default();
    if rows.is_empty() {
        return Err("Steam API returned no ranks".into());
    }
    let missing: Vec<i64> = rows.iter().filter(|r| r["item"]["name"].as_str().is_none()).filter_map(|r| r["appid"].as_i64()).collect();
    let mut names = std::collections::HashMap::new();
    if !missing.is_empty() {
        let url = with_input(
            root,
            &format!("{}/IStoreBrowseService/GetItems/v1/", API),
            json!({ "ids": missing.iter().map(|id| json!({ "appid": id })).collect::<Vec<_>>(), "context": { "language": "english", "country_code": "US" }, "data_request": { "include_basic_info": true } }),
        );
        if let Ok(v) = agent.get(&url).call().map_err(|_| ()).and_then(|r| r.into_string().ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).ok_or(())) {
            for it in v["response"]["store_items"].as_array().into_iter().flatten() {
                if let (Some(id), Some(n)) = (it["appid"].as_i64().or_else(|| it["id"].as_i64()), it["name"].as_str()) {
                    names.insert(id, n.to_string());
                }
            }
        }
    }
    Ok(rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let id = r["appid"].as_i64().unwrap_or(0);
            let name = r["item"]["name"].as_str().map(String::from).or_else(|| names.get(&id).cloned()).unwrap_or_else(|| format!("App {}", id));
            json!({ "rank": r["rank"].as_i64().unwrap_or(i as i64 + 1), "appid": id, "name": name, "current": r["concurrent_in_game"], "peakToday": r["peak_in_game"] })
        })
        .collect())
}
