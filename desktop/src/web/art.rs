//! Steam capsule and header art for app ids (port of lib/steam.ts getArt): asset paths from Valve's store
//! API (newer games use hashed file names, so URLs are never guessed). Kept a day in .data/steam-art.json,
//! so pages open without waiting on Steam.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use super::dates::{now_ms, DAY_MS};
use super::text::form_encode;

const API: &str = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/";
const ART_CDN: &str = "https://shared.fastly.steamstatic.com/store_item_assets/";

#[derive(Clone, Default)]
pub struct Art {
    pub capsule: Option<String>,
    pub header: Option<String>,
}

static LOCK: Mutex<()> = Mutex::new(());

fn agent() -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new().timeout(Duration::from_secs(8));
    // A proxy the PC is set up with (HTTPS_PROXY), as other tools would use.
    if let Some(p) = std::env::var("HTTPS_PROXY").or_else(|_| std::env::var("https_proxy")).ok().and_then(|u| ureq::Proxy::new(u).ok()) {
        b = b.proxy(p);
    }
    b.build()
}

/// Test copies only (debug builds): placeholder art, because Steam isn't reachable from the test machine.
#[cfg(debug_assertions)]
fn fake(appids: &[i64]) -> Option<HashMap<i64, Art>> {
    std::env::var("STD_FAKE_ART").ok()?;
    let svg = |w: u32, h: u32, c: &str| {
        format!("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}'><defs><linearGradient id='g'><stop offset='0' stop-color='%23{c}'/><stop offset='1' stop-color='%23101820'/></linearGradient></defs><rect width='100%' height='100%' fill='url(%23g)'/></svg>")
    };
    let cs = ["3a6ea5", "a55b3a", "3aa56e", "7a3aa5", "a5953a", "3a95a5"];
    Some(appids.iter().map(|id| (*id, Art { capsule: Some(svg(184, 69, cs[(*id % 6) as usize])), header: Some(svg(460, 215, cs[(*id % 6) as usize])) })).collect())
}
#[cfg(not(debug_assertions))]
fn fake(_: &[i64]) -> Option<HashMap<i64, Art>> {
    None
}

pub fn get_art(root: &Path, appids: &[i64]) -> HashMap<i64, Art> {
    let mut ids: Vec<i64> = vec![];
    for id in appids {
        if *id > 0 && !ids.contains(id) {
            ids.push(*id);
        }
    }
    if let Some(f) = fake(&ids) {
        return f;
    }
    let _guard = LOCK.lock().unwrap();
    let file = root.join(".data").join("steam-art.json");
    let mut cache: serde_json::Map<String, Value> = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let now = now_ms();
    let fresh = |v: &Value| v["at"].as_i64().map(|at| now - at < DAY_MS).unwrap_or(false);
    let missing: Vec<i64> = ids.iter().copied().filter(|id| !cache.get(&id.to_string()).map(fresh).unwrap_or(false)).collect();
    if !missing.is_empty() {
        let key = super::super::util::read_env(root, "STEAM_WEB_API_KEY").filter(|k| !k.is_empty());
        let agent = agent();
        let mut changed = false;
        for chunk in missing.chunks(50) {
            let input = json!({
                "ids": chunk.iter().map(|id| json!({ "appid": id })).collect::<Vec<_>>(),
                "context": { "language": "english", "country_code": "US" },
                "data_request": { "include_assets": true },
            });
            let mut url = format!("{}?input_json={}", API, form_encode(&input.to_string()));
            if let Some(k) = &key {
                url.push_str(&format!("&key={}", form_encode(k)));
            }
            let Ok(resp) = agent.get(&url).call() else { continue };
            let Some(body) = resp.into_string().ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
            // Remember every id asked about, with or without art, so a game without art isn't asked for again today.
            for id in chunk {
                cache.insert(id.to_string(), json!({ "at": now }));
            }
            for it in body["response"]["store_items"].as_array().into_iter().flatten() {
                let Some(id) = it["appid"].as_i64().or_else(|| it["id"].as_i64()) else { continue };
                let Some(fmt) = it["assets"]["asset_url_format"].as_str() else { continue };
                let file = |name: &Value| name.as_str().map(|n| format!("{}{}", ART_CDN, fmt.replace("${FILENAME}", n)));
                cache.insert(id.to_string(), json!({ "at": now, "capsule": file(&it["assets"]["small_capsule"]), "header": file(&it["assets"]["header"]) }));
            }
            changed = true;
        }
        if changed {
            let _ = std::fs::write(&file, Value::Object(cache.clone()).to_string());
        }
    }
    ids.iter()
        .filter_map(|id| {
            let v = cache.get(&id.to_string())?;
            let art = Art { capsule: v["capsule"].as_str().map(String::from), header: v["header"].as_str().map(String::from) };
            (art.capsule.is_some() || art.header.is_some()).then_some((*id, art))
        })
        .collect()
}
