//! When the next automatic report is due (port of lib/schedule.ts getSchedule): 24 hours after the last
//! report started, a cancelled run counting like a report, and a failed run retried after an hour. The
//! desktop app's report schedule and the report page both read it here, so neither needs Node.js running.

use serde_json::Value;

use super::dates::{self, local_parts, now_ms};
use super::reports::Store;

pub const REPORT_EVERY_HOURS: i64 = 24;
pub const RETRY_MINUTES: i64 = 60;

pub struct Schedule {
    /// When the next automatic report is due, in ms (None: there's no report yet, so it's due now).
    pub next_at: Option<i64>,
    pub in_minutes: i64,
    pub due: bool,
}

/// .data/status.json (lib/storage.ts getStatus): the report run in progress or the last one.
pub fn status(store: &Store) -> Value {
    std::fs::read_to_string(store.root().join(".data").join("status.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).filter(|v| v.is_object()).unwrap_or_else(|| serde_json::json!({ "state": "idle" }))
}

fn last_report_start(store: &Store) -> Option<i64> {
    let latest = store.list_all().into_iter().find(|r| r.origin != "seed")?;
    let started = std::fs::read_to_string(store.root().join(".data").join("reports").join(format!("{}.json", latest.id)))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["startedAt"].as_str().map(String::from));
    // Reports saved before startedAt existed: their finish time.
    dates::parse_iso(started.as_deref().unwrap_or(&latest.generated_at))
}

pub fn get_schedule(store: &Store) -> Schedule {
    let now = now_ms();
    let st = status(store);
    let time = |k: &str| st[k].as_str().and_then(dates::parse_iso).unwrap_or(0);
    let mut base = last_report_start(store).unwrap_or(0);
    if st["cancelled"] == true {
        base = base.max(time("startedAt"));
    }
    let mut at = if base != 0 { base + REPORT_EVERY_HOURS * 3_600_000 } else { 0 };
    if st["state"] == "failed" {
        at = at.max(time("finishedAt") + RETRY_MINUTES * 60_000);
    }
    if at == 0 {
        return Schedule { next_at: None, in_minutes: 0, due: true };
    }
    Schedule { next_at: Some(at), in_minutes: ((at - now) as f64 / 60_000.0).ceil().max(0.0) as i64, due: now >= at }
}

const WEEKDAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/// "Next report tomorrow 6:04 AM" on the PC's own clock (app/page.tsx nextReportLabel).
pub fn next_report_label(s: &Schedule) -> String {
    let Some(at) = s.next_at.filter(|_| !s.due) else { return "Next report: due now, starts a few minutes after the app opens".into() };
    let (y, m, d, h, mi, dow) = local_parts(at);
    let key = |p: (i64, i64, i64, i64, i64, i64)| (p.0, p.1, p.2);
    let now = now_ms();
    let day = if key(local_parts(now)) == (y, m, d) {
        "today".to_string()
    } else if key(local_parts(now + dates::DAY_MS)) == (y, m, d) {
        "tomorrow".to_string()
    } else {
        WEEKDAYS[dow as usize].to_string()
    };
    format!("Next report {} {}:{:02} {}", day, if h % 12 == 0 { 12 } else { h % 12 }, mi, if h < 12 { "AM" } else { "PM" })
}
