//! The report page, / (port of app/page.tsx with components/Trends.tsx, LiveChart.tsx, HistoryPicker.tsx
//! and UpdateButton.tsx; same markup and styles). The report itself is written by Next.js (lib/research.ts,
//! on the subscription); this page reads the saved reports and measures them itself.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::collections::HashMap;

use super::art::get_art;
use super::china_data::{ai_measured, china_measured, list_china};
use super::dates::{fmt_date, now_ms, pacific_short, parse_iso, relative, short_day};
use super::history::{load_days, tag_rows};
use super::ideas_page::{list_pitches, score_bar};
use super::layout::page;
use super::live::get_live_charts;
use super::measured::get_measured;
use super::parts::{desk_state, host_of, report_switch};
use super::report_parts::{ai_panel, arr, category_board, changes_with, cite, compare, copy_summary, glance, glance_tiles, is_steamdb, market_changes, report_summary, s, section_nav, top_bets};
use super::reports::{find_cat, Store, Verdict};
use super::schedule::{get_schedule, next_report_label};
use super::text::{fmt_compact, fmt_int, js_num, query_get, uri_encode};
use super::trends_page::{hl_markup, spark};
use super::weekly_page::get_review;

fn texts(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}
fn steamdb_app(id: i64) -> String {
    format!("https://steamdb.info/app/{}/", id)
}
fn steamdb_charts(id: i64) -> String {
    format!("https://steamdb.info/app/{}/charts/", id)
}
fn steamdb_search(name: &str) -> String {
    format!("https://steamdb.info/search/?a=app&q={}", uri_encode(name))
}
fn origin_label(o: &str) -> &'static str {
    match o {
        "seed" => "Initial report",
        "manual" => "Manual update",
        "scheduled" => "Daily update",
        _ => "",
    }
}
fn tier(t: &str) -> String {
    match t {
        "indie" => "Indie".into(),
        "aa" => "AA".into(),
        "aaa" => "AAA".into(),
        "f2p" => "Free-to-play".into(),
        x => x.into(),
    }
}
fn tier_rank(t: &str) -> i32 {
    match t {
        "indie" => 0,
        "aa" => 1,
        _ => 2,
    }
}

/// .data/update.json (lib/app-update.ts getAppUpdate).
fn app_update(root: &std::path::Path) -> Option<Value> {
    let text = std::fs::read_to_string(root.join(".data").join("update.json")).ok()?;
    let mut u: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    u["status"].as_str()?;
    let changes: Vec<Value> = match &u["changes"] {
        Value::Array(a) => a.iter().filter(|c| c.as_str().map(|c| !c.trim().is_empty()).unwrap_or(false)).take(12).cloned().collect(),
        Value::String(c) if !c.trim().is_empty() => vec![json!(c)],
        _ => vec![],
    };
    u["changes"] = json!(changes);
    Some(u)
}

/// lib/weekly-review.ts latestReview: the newest finished weekly review.
fn latest_review(root: &std::path::Path) -> Option<Value> {
    let mut files: Vec<String> = std::fs::read_dir(root.join(".data").join("weekly")).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with("_weekly.json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.iter().filter_map(|f| get_review(root, &f[..10.min(f.len())])).find(|r| r["state"] == "done")
}

const STEPS: [&str; 5] = ["Reading Steam's live charts", "Checking SteamDB charts, top sellers and wishlists", "Searching market trackers for new data", "Comparing against the last report", "Writing up today's findings"];

/// components/UpdateButton.tsx, the "New report" button (ui/desk.js `data-report-run` drives it).
fn update_button(status: &Value, claude_ok: bool, claude_message: &str, passcode: bool, latest_id: &str) -> Markup {
    let running = status["state"] == "running";
    let cfg = json!({ "running": running, "startedAt": status["startedAt"], "origin": status["origin"], "passcode": passcode, "claudeOk": claude_ok, "latestId": latest_id, "steps": STEPS });
    let note = if running {
        format!("{}{}. Runs take about 3–8 minutes; you can close this window.", if status["origin"] == "scheduled" { "Daily research started automatically. " } else { "" }, STEPS[0])
    } else if !claude_ok {
        "Claude Code needs to be signed in first (see the note below).".into()
    } else {
        "Researches a fresh report with Claude Code on your Claude subscription (3–8 minutes).".into()
    };
    html! {
        div.update data-report-run=(cfg.to_string()) {
            div.update-row {
                button.update-btn disabled[running || !claude_ok] aria-busy=(if running { "true" } else { "false" }) title=[(!claude_ok).then_some(claude_message)] {
                    @if running { span.spinner aria-hidden="true" {} " Researching… 0:00" } @else { span aria-hidden="true" { "+" } " New report" }
                }
                @if running { button.cancel-btn type="button" title="Stop this research now. Usage already spent isn't refunded." { "Cancel" } }
            }
            p.update-note role="status" aria-live="polite" { (note) }
        }
    }
}

/// components/HistoryPicker.tsx (ui/desk.js `data-history` opens the picked report).
fn history_picker(reports: &[super::reports::Summary], selected: &str, latest_id: &str) -> Markup {
    let label = |o: &str| match o {
        "seed" => "initial",
        "manual" => "manual",
        _ => "daily",
    };
    html! {
        label.history {
            span { "Report" }
            select data-history=(latest_id) {
                @for r in reports {
                    option value=(r.id) selected[r.id == selected] { (fmt_date(&r.generated_at)) " · " (label(&r.origin)) @if r.id == latest_id { " (latest)" } }
                }
            }
        }
    }
}

/// components/LiveChart.tsx.
fn live_chart(live: &Value, snapshot: &Value, art: &HashMap<i64, super::art::Art>) -> Markup {
    let data = if live["ok"] == true { live } else { snapshot };
    let games: Vec<&Value> = arr(&data["games"]).into_iter().take(15).collect();
    if !data.is_object() || games.is_empty() {
        return html! { p.muted { "Steam's chart API didn't respond. See " a href="https://steamdb.info/charts/" { "SteamDB charts" } "." } };
    }
    let num = |g: &Value, k: &str| g[k].as_f64().filter(|n| *n != 0.0);
    let max = games.iter().map(|g| num(g, "current").unwrap_or(0.0).max(num(g, "peakToday").unwrap_or(0.0))).fold(1.0, f64::max);
    let pct = |n: f64| format!("{}%", js_num(n / max * 100.0));
    html! {
        div.live {
            ul.chart-key aria-label="Chart key" {
                li { i.key-bar aria-hidden="true" {} " Playing now" }
                li { i.key-peak aria-hidden="true" {} " Today's peak" }
            }
            ol.live-list {
                @for g in &games {
                    @let id = g["appid"].as_i64().filter(|a| *a != 0);
                    @let img = id.and_then(|a| art.get(&a)).and_then(|a| a.capsule.clone());
                    @let name = s(g, "name");
                    li {
                        span.live-rank.num { (g["rank"].as_i64().unwrap_or(0)) }
                        @if let Some(src) = img { img.live-art src=(src) alt="" loading="lazy"; } @else { span.live-art.blank aria-hidden="true" {} }
                        div.live-body {
                            div.live-row {
                                a href=(id.map(steamdb_charts).unwrap_or_else(|| steamdb_search(name))) target="_blank" rel="noreferrer" title="Open on SteamDB" { (name) }
                                span.num.live-now { (g["current"].as_f64().map(fmt_compact).unwrap_or_else(|| "—".into())) }
                            }
                            div.bar title=(format!("{} playing now{}", g["current"].as_f64().map(|n| fmt_int(n as i64)).unwrap_or_else(|| "—".into()), num(g, "peakToday").map(|p| format!(" · {} peak today", fmt_int(p as i64))).unwrap_or_default())) {
                                @if let Some(p) = num(g, "peakToday") { b.bar-peak style=(format!("width:{}", pct(p))) {} }
                                span style=(format!("width:{}", pct(g["current"].as_f64().unwrap_or(0.0)))) {}
                                @if let Some(p) = num(g, "peakToday") { i style=(format!("left:{}", pct(p))) {} }
                            }
                        }
                    }
                }
            }
            p.fine {
                (if live["ok"] == true { "Live" } else { "Snapshot" }) " · Steam charts API · " (fmt_date(s(data, "fetchedAt"))) " · "
                a href="https://steamdb.info/charts/" target="_blank" rel="noreferrer" { "Full list on SteamDB" }
            }
        }
    }
}

/// components/Trends.tsx: the last 30 days of verdicts and tag shares.
fn trends_panel(store: &Store) -> Markup {
    let d = load_days(store, Some(30));
    let days = &d.days;
    let latest = d.reports.last().cloned().flatten();
    let verdict_rows: Vec<(String, Vec<Option<Verdict>>)> = latest
        .map(|l| l.categories.iter().map(|c| (c.name.clone(), d.reports.iter().map(|r| r.as_ref().and_then(|r| find_cat(&r.categories, &c.name)).map(|x| x.verdict)).collect())).collect())
        .unwrap_or_default();
    let (rows, market_days) = tag_rows(&d.reports, 8);
    html! {
        section.panel.trends id="trends" {
            div.trends-head { h2 { "Trends over time" } a.trends-more href="/trends" { "Open full trends →" } }
            p.muted.small { (format!("One report per day (the last one each day), for the last {} day{}. Built from saved reports, so it costs nothing to keep.", days.len().max(1), if days.len() == 1 { "" } else { "s" })) }
            @if days.len() < 2 {
                p.trends-wait { (format!("Trends fill in as daily reports build up. There is {} day of reports so far; check back after tomorrow's 6 AM run.", days.len())) }
            } @else {
                div.trends-grid {
                    div {
                        h3.glance-h { "Category verdicts, day by day" }
                        div.vtl style=(format!("--cols:{}", days.len())) {
                            span {}
                            span.vtl-days { span { (short_day(&days[0])) } span { (short_day(&days[days.len() - 1])) } }
                            @for (name, cells) in &verdict_rows {
                                div.vtl-row {
                                    span.vtl-name title=(name) { (name) }
                                    span.vtl-cells {
                                        @for (i, v) in cells.iter().enumerate() {
                                            span class=(v.map(|v| format!("vtl-cell v-{}", v.id())).unwrap_or_else(|| "vtl-cell none".into())) title=(format!("{}: {}", short_day(&days[i]), v.map(|v| v.label()).unwrap_or("not on the board"))) {}
                                        }
                                    }
                                }
                            }
                        }
                        ul.vlegend {
                            @for v in Verdict::ALL { li class=(format!("v-{}", v.id())) { i aria-hidden="true" {} " " (v.label()) } }
                            li.none-key { i aria-hidden="true" {} " Not on the board" }
                        }
                    }
                    div {
                        h3.glance-h { "Tags among popular new indie releases" }
                        @if market_days < 2 {
                            p.trends-wait { (format!("Tag trends start once two days have saved Steam data ({} so far).", market_days)) }
                        } @else {
                            ul.sparks {
                                @for r in &rows {
                                    @let known: Vec<i64> = r.shares.iter().filter_map(|v| *v).collect();
                                    @let now = known.last().copied().unwrap_or(0);
                                    @let delta = now - known.first().copied().unwrap_or(now);
                                    @let first = r.shares.iter().position(|v| v.is_some()).unwrap_or(0);
                                    li {
                                        span.spark-name { (r.tag) }
                                        (spark(r, days))
                                        span.num.spark-now { (now) "%" }
                                        span class=(format!("num spark-delta {}", if delta > 0 { "up" } else if delta < 0 { "down" } else { "" })) title=(format!("Change since {}", short_day(&days[first]))) {
                                            (if delta > 0 { format!("▲ {}", delta) } else if delta < 0 { format!("▼ {}", -delta) } else { "■ 0".into() })
                                        }
                                    }
                                }
                            }
                        }
                        p.muted.tiny { "Share of each day's popular indie releases from the last 90 days that carry the tag. Change is in percentage points." }
                    }
                }
            }
        }
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let Some(latest) = store.latest_raw() else { return super::layout::error_page("Steam Trend Desk") };
    let latest_id = s(&latest, "id").to_string();
    let history = store.list_recent(60);
    let report = query_get(query, "run").and_then(|id| store.raw(&id)).unwrap_or_else(|| latest.clone());
    let report_id = s(&report, "id").to_string();
    let is_latest = report_id == latest_id;
    let prev = history.iter().position(|h| h.id == report_id).and_then(|i| history.get(i + 1)).and_then(|p| store.raw(&p.id));
    let cats: Vec<Value> = report["categories"].as_array().cloned().unwrap_or_default();
    let cmp = prev.as_ref().map(|p| compare(&cats, p["categories"].as_array().map(|a| &a[..]).unwrap_or(&[]), s(p, "generatedAt")));
    let market = prev.as_ref().map(|p| market_changes(&report, p));
    let sources = &report["sources"];
    let source_list = arr(sources);
    let steamdb_count = source_list.iter().filter(|x| is_steamdb(s(x, "url"))).count();
    let rate_rows = arr(&report["genreRates"]["rows"]);
    let average = report["genreRates"]["average"].as_f64().unwrap_or(0.0);
    let max_rate = rate_rows.iter().map(|r| r["rate"].as_f64().unwrap_or(0.0)).fold(average.max(1.0), f64::max);
    let (lede, rest) = super::china_page::split_lede(s(&report, "headline"));
    let first_note = rate_rows.first().map(|r| s(r, "note")).unwrap_or("");
    let shared_note = (rate_rows.len() > 1 && !first_note.is_empty() && rate_rows.iter().all(|r| s(r, "note") == first_note)).then_some(first_note);

    let live = get_live_charts(root, 15);
    let chart = if is_latest && live["ok"] == true { live.clone() } else if report["chartSnapshot"].is_object() { report["chartSnapshot"].clone() } else { live.clone() };
    let art_ids: Vec<i64> = arr(&chart["games"]).iter().take(15).map(|g| g["appid"].as_i64().unwrap_or(0)).chain(cats.iter().flat_map(|c| arr(&c["examples"]).into_iter().map(|e| e["appid"].as_i64().unwrap_or(0)))).collect();
    let art = get_art(root, &art_ids);
    let state = desk_state();
    let update = app_update(root);
    let weekly = latest_review(root);
    let watched: Vec<String> = super::parts::watchlist(root).iter().filter(|w| w["type"] == "category").filter_map(|w| w["key"].as_str().map(String::from)).collect();
    let dailies: Vec<Value> = list_pitches(root).into_iter().filter(|p| s(p, "id").ends_with("_daily")).take(3).collect();
    let idea_today = dailies.iter().find(|p| p["state"] == "done" && !arr(&p["result"]["ideas"]).is_empty());
    let schedule = get_schedule(store);
    let fresh_update = update.as_ref().filter(|u| u["updatedAt"].as_str().and_then(parse_iso).map(|t| now_ms() - t < 24 * 3_600_000).unwrap_or(false));
    let as_of = parse_iso(s(&report, "generatedAt")).unwrap_or_else(now_ms);
    let parsed = store.get(&report_id);
    let parsed_cats: Vec<&super::reports::Category> = parsed.as_ref().map(|r| r.categories.iter().collect()).unwrap_or_default();
    let measured = if cats.is_empty() { None } else { Some(get_measured(store, &parsed_cats.iter().map(|c| (c.name.clone(), c.verdict, c.steam_tags.clone())).collect::<Vec<_>>(), as_of)) };
    let china = if cats.is_empty() { None } else { Some(china_measured(store, as_of, &parsed_cats.iter().map(|c| (c.name.clone(), c.steam_tags.clone())).collect::<Vec<_>>())) };
    let china_lines: HashMap<String, (f64, usize)> = china.as_ref().map(|m| m.by_category.iter().map(|(k, v)| (k.clone(), (v.share, v.n))).collect()).unwrap_or_default();
    let china_research = list_china(root).into_iter().find(|r| r["state"] == "done" && r["result"].is_object());
    let ai = ai_measured(store, as_of);
    let sections = arr(&report["sections"]);

    let mut nav: Vec<(String, &str)> = vec![("answer".into(), "Short answer"), ("changes".into(), "What changed")];
    if !cats.is_empty() {
        nav.push(("board".into(), "Categories"));
    }
    nav.push(("trends".into(), "Trends"));
    if !rate_rows.is_empty() {
        nav.push(("odds".into(), "Genre odds"));
    }
    nav.push(("ai".into(), "AI"));
    nav.push(("breakouts".into(), "Breakouts"));
    if let Some(first) = sections.first() {
        nav.push((format!("s-{}", s(first, "id")), "Deep dive"));
    }
    nav.push(("next".into(), "Next steps"));
    nav.push(("market".into(), "Market"));
    nav.push(("sources".into(), "Sources"));
    let nav_refs: Vec<(&str, &str)> = nav.iter().map(|(a, b)| (a.as_str(), *b)).collect();

    let mut breakouts = arr(&report["breakouts"]);
    breakouts.sort_by_key(|b| tier_rank(s(b, "tier")));
    let status = &state.status;
    let claude_message = state.claude_message.clone().unwrap_or_default();
    let changed = texts(&report["whatChanged"]);
    let generated_at = s(&report, "generatedAt").to_string();

    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Steam Trend Desk" } p.muted { "Which kinds of PC games an indie team should look at on Steam, updated daily." } }
                }
                div.controls {
                    (report_switch("daily"))
                    a.nav-link href="/idea" { "Check my idea →" }
                    a.nav-link href="/ideas" { "Game ideas" }
                    a.nav-link href="/china" { "China" }
                    a.nav-link href="/launch" { "Launch plan" }
                    (update_button(status, state.claude_ok, &claude_message, state.passcode, &latest_id))
                }
            }
            div.meta-bar {
                span.meta-status title=(fmt_date(&generated_at)) {
                    i class=(if is_latest { "meta-dot" } else { "meta-dot old" }) aria-hidden="true" {}
                    b { (origin_label(s(&report, "origin"))) } " " (relative(&generated_at))
                }
                (history_picker(&history, &report_id, &latest_id))
                span.meta-item title="Automatic reports come 24 hours after the last one started. Opening the app doesn't start one." { "↻ " (next_report_label(&schedule)) }
                span.meta-item { (source_list.len()) " sources · " (steamdb_count) " SteamDB" }
                span.meta-item { (copy_summary(&report_summary(s(&report, "headline"), &cats, &changed, &pacific_short_year(&generated_at)))) }
            }
            (section_nav(&nav_refs))
            @if !state.claude_ok {
                p.banner.warn { b { "Research is paused." } " " (claude_message) " Nothing is ever billed to an API key: the app only runs research through Claude Code signed in with your Claude subscription." }
            }
            @if let Some(w) = state.claude_warning.as_deref().filter(|_| state.claude_ok) { p.banner { b { "Renew soon." } " " (w) } }
            @if status["state"] == "failed" && !s(status, "error").is_empty() { p.banner.warn { b { "The last research run didn't finish." } " " (s(status, "error")) } }
            @if let Some(u) = fresh_update.filter(|u| !arr(&u["changes"]).is_empty()) {
                @let n = arr(&u["changes"]).len();
                details.banner.update-banner {
                    summary { b { "Updated" } " " (relative(s(u, "updatedAt"))) (format!(" with {} change{} from GitHub.", n, if n == 1 { "" } else { "s" })) " " span.link-like { "What's new" } }
                    ul { @for c in texts(&u["changes"]) { li { (c) } } }
                }
            }
            @if let Some(u) = update.as_ref().filter(|u| u["status"] == "failed") { p.banner.warn { b { "The last update didn't finish." } " " (s(u, "message")) } }
            @if !is_latest { p.banner { "You're viewing an older report. " a href="/" { "Go to the latest" } "." } }

            section.hero id="answer" {
                p.eyebrow { "For indie devs: the short answer" }
                div.hero-top {
                    div {
                        p.lede { (hl_markup(&lede)) }
                        @if !rest.is_empty() { p.lede-rest { (hl_markup(&rest)) } }
                    }
                    (glance_tiles(&report))
                }
                (top_bets(&cats, &art))
                div.hero-grid {
                    div { h3.glance-h { "Key facts" } ul.tldr { @for t in texts(&report["tldr"]) { li { (hl_markup(&t)) } } } }
                    (glance(&cats, &arr(&report["marketSnapshot"]["newIndie"]).into_iter().cloned().collect::<Vec<_>>(), None))
                }
            }

            @if let Some(p) = idea_today {
                @let idea = &p["result"]["ideas"][0];
                section.panel.gi-teaser id="idea" {
                    div {
                        p.eyebrow { "Idea of the day · " (short_day(s(p, "date"))) }
                        h2 { (s(idea, "title")) }
                        p.gi-hook { (s(idea, "hook")) }
                        a.small-note href=(format!("/ideas?id={}", s(p, "id"))) { "The twist, the loop and where it could go →" }
                    }
                    div.gi-teaser-scores {
                        (score_bar("Originality", idea["originality"]["score"].as_f64().unwrap_or(0.0), None))
                        (score_bar("Chance of success", idea["success"]["score"].as_f64().unwrap_or(0.0), None))
                    }
                }
            }

            @if let Some(w) = weekly.as_ref().filter(|w| !arr(&w["result"]["events"]).is_empty()) {
                section.panel id="upcoming" {
                    div.lp-head { h2 { "Coming up on Steam" } a.small-note href=(format!("/weekly?week={}#events", s(w, "week"))) { "From the weekly review" } }
                    @if let Some(strip) = super::parts::events_strip(&w["result"]["events"], None, 8, None) { (strip) }
                }
            }

            (changes_with("Since the last report", &changed, cmp.as_ref(), prev.as_ref().map(|p| format!("/?run={}", s(p, "id"))).as_deref(), "report", market.as_ref().map(|m| m.as_ref())))

            @if !cats.is_empty() {
                section.panel.board id="board" {
                    h2 { "Categories to look at" }
                    p.muted.small { "Each category is scored for a small indie team, best bet first. Game names link to SteamDB." }
                    @if let Some(m) = measured.as_ref().filter(|m| m.apps > 0) {
                        p.muted.small.cm-note {
                            span.kind.kind-data { "Measured" }
                            (format!(" Valve's own numbers, not the researcher's: reviews per day since release for {} popular new indie releases in {} saved snapshot{} (last {} days), against the median of that pool. The pool already leans toward hits, so compare tags with each other; agreement is only called with {}+ releases.", m.apps, m.snapshots, if m.snapshots == 1 { "" } else { "s" }, super::measured::WINDOW_DAYS, super::history::MIN_APPS))
                        }
                    }
                    (category_board(&cats, sources, &art, &china_lines, measured.as_ref().map(|m| &m.by_category).unwrap_or(&HashMap::new()), &watched, true))
                }
            }

            @if let Some(c) = &china_research {
                section.panel.cn-teaser id="china" {
                    div { p.eyebrow { "Chinese players on Steam" } p.headline { (s(&c["result"], "headline")) } }
                    a.small-note href="/china" { "What they reward, refund and play →" }
                }
            }

            (trends_panel(store))

            @if !rate_rows.is_empty() {
                section.panel id="odds" {
                    h2 { "Odds of success by genre" }
                    p.muted.small { (s(&report["genreRates"], "basis")) }
                    div.rates style=(format!("--avg:{}%", js_num(average / max_rate * 100.0))) {
                        ul.chart-key aria-label="Chart key" {
                            li { i.key-swatch.up aria-hidden="true" {} " Above Steam average" }
                            li { i.key-swatch.down aria-hidden="true" {} " Below" }
                            li { i.key-avg aria-hidden="true" {} " Steam average " b.num { (js_num(average)) "%" } }
                            @if let Some(n) = shared_note { li.key-note { "↺ " (n) } }
                        }
                        @for r in &rate_rows {
                            @let rate = r["rate"].as_f64().unwrap_or(0.0);
                            div class=(format!("rate {}", if rate >= average { "up" } else { "down" })) {
                                span.rate-name { (s(r, "genre")) }
                                span.rate-bar { span style=(format!("width:{}%", js_num((rate / max_rate * 100.0).max(0.6)))) {} }
                                span.rate-val.num { (js_num(rate)) "%" }
                                @if !s(r, "note").is_empty() && shared_note.is_none() { span.rate-note { (s(r, "note")) } }
                            }
                        }
                    }
                }
            }

            (ai_panel(Some(&ai), false))

            section.panel id="breakouts" {
                h2 { "Indie breakouts to learn from" }
                p.muted.small { "Small-team hits first; bigger games are shown only as context." }
                div.cards {
                    @for b in &breakouts {
                        @let id = b["appid"].as_i64().filter(|a| *a != 0);
                        article.card {
                            header { h3 { (s(b, "name")) } span class=(format!("tag tier-{}", s(b, "tier"))) { (tier(s(b, "tier"))) } }
                            @if !s(b, "price").is_empty() { p.price.num { (s(b, "price")) } }
                            p { (hl_markup(s(b, "note"))) }
                            p.card-links {
                                a href=(id.map(steamdb_app).unwrap_or_else(|| steamdb_search(s(b, "name")))) target="_blank" rel="noreferrer" { "SteamDB" }
                                @if let Some(id) = id { a href=(format!("https://store.steampowered.com/app/{}/", id)) target="_blank" rel="noreferrer" { "Store" } }
                            }
                        }
                    }
                }
            }

            @for sec in &sections {
                section.panel.section id=(format!("s-{}", s(sec, "id"))) {
                    h2 { (s(sec, "title")) }
                    p.section-sum { (hl_markup(s(sec, "summary"))) }
                    ul.findings {
                        @for f in arr(&sec["findings"]) {
                            li {
                                span class=(format!("kind kind-{}", s(f, "kind"))) { (if s(f, "kind") == "data" { "Data" } else { "Opinion" }) }
                                span { (hl_markup(s(f, "text"))) (cite(&f["sources"], sources)) }
                            }
                        }
                    }
                }
            }

            div.grid-2 id="next" {
                section.panel.next-steps {
                    h2 { "Your next steps" }
                    ol.recs { @for (i, r) in texts(&report["recommendations"]).iter().enumerate() { li { span.rec-n.num aria-hidden="true" { (i + 1) } span { (hl_markup(r)) } } } }
                }
                section.panel {
                    h2 { "Underserved niches" }
                    ul.niches { @for n in arr(&report["niches"]) { li { b { (s(n, "name")) } span { (hl_markup(s(n, "why"))) } } } }
                    @let avoid = texts(&report["avoid"]);
                    @if !avoid.is_empty() {
                        h3.avoid-h { "Avoid without a standout hook" }
                        ul.avoid { @for a in &avoid { li { (a) } } }
                    }
                }
            }

            div.grid-2 id="market" {
                section.panel {
                    h2 { "Market context: playing right now" }
                    (live_chart(&(if is_latest { live.clone() } else { let mut l = live.clone(); l["ok"] = json!(false); l }), &report["chartSnapshot"], &art))
                }
                section.panel {
                    h2 { "Market context: key numbers" }
                    dl.metrics {
                        @for m in arr(&report["metrics"]) {
                            div.metric {
                                dt { (s(m, "area")) }
                                dd.metric-value { (hl_markup(s(m, "value"))) (cite(&m["sources"], sources)) }
                                dd.metric-imp { (s(m, "implication")) }
                            }
                        }
                    }
                }
            }

            section.panel id="sources" {
                h2 { "Sources" }
                p.muted.small { "SteamDB pages are marked — they show Steam's own data. Revenue and unit figures elsewhere are third-party estimates." }
                ol.sources {
                    @for (i, src) in source_list.iter().enumerate() {
                        li id=(format!("src-{}", i + 1)) class=[is_steamdb(s(src, "url")).then_some("sdb")] {
                            a href=(s(src, "url")) target="_blank" rel="noreferrer" { (s(src, "title")) }
                            span.host { (host_of(s(src, "url"))) }
                        }
                    }
                }
            }

            @let caveats = texts(&report["caveats"]);
            @if !caveats.is_empty() {
                footer.caveats {
                    h2 { "Caveats" }
                    ul { @for c in &caveats { li { (c) } } }
                    p.fine { "Generated by " (report["model"].as_str().unwrap_or("Claude")) ". Not affiliated with Valve or SteamDB. " a href="/api/report" { "Raw JSON" } }
                }
            }
            p.app-version.muted data-check-updates="" {
                @match update.as_ref().and_then(|u| u["head"].as_str()) { Some(h) => { "Version " (h) } None => { "Version unknown" } }
                @if let Some(at) = update.as_ref().and_then(|u| u["updatedAt"].as_str()) { " · updated " (relative(at)) }
            }
        }
    };
    page("Steam Trend Desk", &["weekly", "ideas", "china"], main)
}

/// "Nov 29, 2026" (Pacific), as the report's Copy summary dates it.
fn pacific_short_year(iso: &str) -> String {
    let day = super::dates::pacific_day(parse_iso(iso).unwrap_or(0));
    format!("{}, {}", pacific_short(iso), &day[..4])
}
