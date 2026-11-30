//! The app's own API, everything that doesn't need Claude Code (ports of the no-Claude parts of
//! app/api/*/route.ts): following things (/api/watchlist), 👍/👎 on game ideas (PATCH /api/ideas), naming
//! an idea check (PATCH /api/idea), ticking launch-plan steps (PATCH /api/launch) and the raw report
//! (/api/report). While the research server isn't running, the status polls the pages make
//! (/api/research/status, /api/idea?id=, /api/launch?id=, /api/weekly?week=, /api/china, /api/ideas?id=)
//! are answered here from the saved files: with no server, nothing can be running.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::dates::{iso, now_ms};
use super::reports::Store;
use super::text::query_get;

/// One writer at a time for the small JSON files this changes.
static WRITE: Mutex<()> = Mutex::new(());

pub struct Reply {
    pub status: u16,
    pub body: Value,
}

fn ok(body: Value) -> Reply {
    Reply { status: 200, body }
}
fn err(status: u16, message: &str) -> Reply {
    Reply { status, body: json!({ "error": message }) }
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(std::fs::read_to_string(path).ok()?.trim_start_matches('\u{feff}')).ok()
}
fn write_json(path: &Path, v: &Value, pretty: bool) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let text = if pretty { serde_json::to_string_pretty(v) } else { serde_json::to_string(v) }.unwrap_or_default();
    // Written next to it, then moved into place, so a reader never sees half a file.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}
fn data(root: &Path, parts: &[&str]) -> PathBuf {
    let mut p = root.join(".data");
    for x in parts {
        p.push(x);
    }
    p
}

/// lib/idea.ts and lib/launch.ts cleanName: whitespace collapsed, 80 characters; empty → none.
fn clean_name(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    let t: String = s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
    (!t.is_empty()).then_some(t)
}

// ---- /api/watchlist (lib/watchlist.ts) ----

const WATCH_TYPES: [&str; 3] = ["category", "tag", "game"];

pub fn watchlist(root: &Path, method: &str, body: &Value) -> Reply {
    let file = data(root, &["watchlist.json"]);
    let _g = WRITE.lock().unwrap();
    let mut items: Vec<Value> = read_json(&file).and_then(|v| v.as_array().cloned()).unwrap_or_default();
    if method == "GET" {
        return ok(json!({ "items": items }));
    }
    let Some(kind) = WATCH_TYPES.iter().find(|t| body["type"].as_str() == Some(t)).copied() else { return err(400, "Missing type, label or appid") };
    let label = body["label"].as_str().unwrap_or("").trim().to_string();
    let appid = body["appid"].as_f64().filter(|f| f.fract() == 0.0 && *f > 0.0).map(|f| f as i64);
    if label.is_empty() || (kind == "game" && appid.is_none()) {
        return err(400, "Missing type, label or appid");
    }
    let key = match (kind, appid) {
        ("game", Some(a)) => a.to_string(),
        _ => label.to_lowercase(),
    };
    if method == "POST" {
        if !items.iter().any(|i| i["type"] == kind && i["key"] == key.as_str()) {
            let mut item = json!({ "type": kind, "key": key, "label": label.chars().take(120).collect::<String>() });
            if let Some(a) = appid {
                item["appid"] = json!(a);
            }
            item["addedAt"] = json!(iso(now_ms()));
            items.push(item);
            let keep = items.len().saturating_sub(60);
            if write_json(&file, &Value::Array(items[keep..].to_vec()), true).is_err() {
                return err(500, "Couldn't save");
            }
        }
    } else {
        items.retain(|i| !(i["type"] == kind && i["key"] == key.as_str()));
        if write_json(&file, &Value::Array(items.clone()), true).is_err() {
            return err(500, "Couldn't save");
        }
    }
    ok(json!({ "items": items }))
}

// ---- PATCH /api/ideas: 👍/👎 and a reason (lib/pitch.ts setFeedback) ----

pub fn pitch_feedback(root: &Path, body: &Value) -> Reply {
    let reaction = match &body["reaction"] {
        Value::String(r) if r == "up" || r == "down" => Some(r.clone()),
        Value::Null if body.get("reaction").is_some() => None,
        _ => return err(400, "Bad request"),
    };
    let (Some(id), Some(index)) = (body["id"].as_str(), body["index"].as_f64()) else { return err(400, "Bad request") };
    let _g = WRITE.lock().unwrap();
    let Some(mut p) = super::ideas_page::get_pitch(root, id) else { return err(404, "Not found") };
    let n = p["result"]["ideas"].as_array().map(|a| a.len()).unwrap_or(0);
    if p["state"] != "done" || index.fract() != 0.0 || index < 0.0 || index as usize >= n {
        return err(404, "Not found");
    }
    let mut feedback: Map<String, Value> = p["feedback"].as_object().cloned().unwrap_or_default();
    let k = (index as usize).to_string();
    match reaction {
        Some(r) => {
            let why: String = body["why"].as_str().map(|w| w.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()).unwrap_or_default();
            let mut f = json!({ "reaction": r });
            if !why.is_empty() {
                f["why"] = json!(why);
            }
            f["at"] = json!(iso(now_ms()));
            feedback.insert(k, f);
        }
        None => {
            feedback.remove(&k);
        }
    }
    p["feedback"] = Value::Object(feedback.clone());
    if write_json(&data(root, &["pitches", &format!("{}.json", id)]), &p, false).is_err() {
        return err(500, "Couldn't save");
    }
    ok(json!({ "ok": true, "feedback": feedback }))
}

// ---- PATCH /api/idea: name a check (lib/idea.ts renameIdea) ----

pub fn rename_idea(root: &Path, body: &Value) -> Reply {
    let Some(id) = body["id"].as_str() else { return err(400, "Missing id") };
    let _g = WRITE.lock().unwrap();
    if !id.ends_with("_idea") || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return err(404, "Not found");
    }
    let file = data(root, &["ideas", &format!("{}.json", id)]);
    let Some(mut c) = read_json(&file).filter(|v| v.is_object()) else { return err(404, "Not found") };
    let name = clean_name(&body["name"]);
    match &name {
        Some(n) => c["name"] = json!(n),
        None => {
            c.as_object_mut().map(|o| o.remove("name"));
        }
    }
    if write_json(&file, &c, false).is_err() {
        return err(500, "Couldn't save");
    }
    ok(json!({ "id": id, "name": name }))
}

// ---- PATCH /api/launch: tick a step or rename (lib/launch.ts setDone, renamePlan) ----

pub fn patch_plan(root: &Path, body: &Value) -> Reply {
    let Some(id) = body["id"].as_str() else { return err(400, "Missing id") };
    let _g = WRITE.lock().unwrap();
    if !id.ends_with("_plan") || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return err(404, "Not found");
    }
    let file = data(root, &["plans", &format!("{}.json", id)]);
    let Some(mut p) = read_json(&file).filter(|v| v.is_object()) else { return err(404, "Not found") };
    if let Some(item) = body["itemId"].as_str() {
        let valid = (1..=40).contains(&item.len()) && item.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if !p["result"].is_object() || !valid {
            return err(404, "Not found");
        }
        let mut done: Vec<Value> = p["done"].as_array().cloned().unwrap_or_default();
        if body["done"] == true {
            if !done.iter().any(|d| d.as_str() == Some(item)) {
                done.push(json!(item));
            }
        } else {
            done.retain(|d| d.as_str() != Some(item));
        }
        p["done"] = Value::Array(done);
    } else {
        match clean_name(&body["name"]) {
            Some(n) => p["name"] = json!(n),
            None => {
                p.as_object_mut().map(|o| o.remove("name"));
            }
        }
    }
    if write_json(&file, &p, false).is_err() {
        return err(500, "Couldn't save");
    }
    ok(json!({ "id": id, "done": p["done"].as_array().cloned().unwrap_or_default(), "name": p.get("name").cloned().unwrap_or(Value::Null) }))
}

// ---- GET /api/report ----

pub fn report(store: &Store, query: &str) -> Reply {
    let r = match query_get(query, "id") {
        Some(id) => store.raw(&id),
        None => store.latest_raw(),
    };
    match r {
        Some(r) => ok((*r).clone()),
        None => err(404, "Not found"),
    }
}

// ---- Status polls while the research server is stopped ----

/// GET /api/research/status (lib/runner.ts currentStatus + lib/schedule.ts), with nothing running.
pub fn research_status(store: &Store, light: bool, state: &super::parts::DeskState) -> Reply {
    let mut st = super::schedule::status(store);
    if st["state"] == "running" {
        st["state"] = json!("failed");
        st["error"] = json!("The last run stopped without finishing (the server was probably closed mid-run).");
    }
    let sch = super::schedule::get_schedule(store);
    st["weekly"] = json!(false);
    st["nextReportAt"] = sch.next_at.map(|t| json!(iso(t))).unwrap_or(Value::Null);
    st["nextReportInMinutes"] = json!(sch.in_minutes);
    st["reportDue"] = json!(sch.due);
    if !light {
        st["claude"] = state.claude_json();
        st["passcodeRequired"] = json!(state.passcode);
    }
    ok(st)
}

/// A research file "running" with no server to run it was cut off.
fn dead(mut v: Value, message: &str) -> Value {
    if v["state"] == "running" {
        v["state"] = json!("failed");
        v["error"] = json!(message);
    }
    v
}

pub fn idle_get(store: &Store, path: &str, query: &str) -> Option<Reply> {
    let root = store.root();
    Some(match path {
        "/api/idea" => match query_get(query, "id") {
            Some(id) => match super::idea_page::get_idea(root, &id) {
                Some(c) => ok(dead(c, "The check stopped without finishing (the app was probably closed mid-check).")),
                None => err(404, "Not found"),
            },
            None => ok(json!({ "checks": super::idea_page::list_ideas(root).into_iter().map(|c| dead(c, "The check stopped without finishing (the app was probably closed mid-check).")).collect::<Vec<_>>() })),
        },
        "/api/launch" => match query_get(query, "id") {
            Some(id) => match super::launch_page::get_plan(root, &id) {
                Some(p) => ok(dead(p, "The plan stopped without finishing (the app was probably closed while it ran).")),
                None => err(404, "Not found"),
            },
            None => ok(json!({ "plans": super::launch_page::list_plans(root).into_iter().map(|p| dead(p, "The plan stopped without finishing (the app was probably closed while it ran).")).collect::<Vec<_>>() })),
        },
        "/api/weekly" if query_get(query, "run").as_deref() != Some("1") => {
            let week = query_get(query, "week").unwrap_or_default();
            if !super::period::is_week_id(&week) {
                return Some(err(400, "Bad week"));
            }
            let review = super::weekly_page::get_review(root, &week).map(|r| dead(r, "Stopped without finishing (the app was probably closed while it ran).")).unwrap_or(Value::Null);
            ok(json!({ "review": review, "busy": false }))
        }
        "/api/china" => {
            let r = super::china_data::get_china(root, &super::period::this_week()).map(|r| dead(r, "Stopped without finishing (the app was probably closed while it ran).")).unwrap_or(Value::Null);
            ok(json!({ "research": r, "busy": false }))
        }
        "/api/ideas" => {
            let id = query_get(query, "id").unwrap_or_default();
            if super::ideas_page::parse_pitch_id(&id).is_none() {
                return Some(err(400, "Bad id"));
            }
            let p = super::ideas_page::get_pitch(root, &id).map(|p| dead(p, "Stopped without finishing (the app was probably closed while it ran).")).unwrap_or(Value::Null);
            ok(json!({ "pitch": p, "busy": false }))
        }
        _ => return None,
    })
}
