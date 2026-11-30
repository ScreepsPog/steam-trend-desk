//! "Check my idea" (/idea) and "Compare ideas" (/idea/compare), drawn by the desktop app (ports of
//! app/idea/page.tsx, app/idea/compare/page.tsx, components/IdeaForm.tsx, IdeaName.tsx and IdeaHistory.tsx;
//! same markup and styles). The checks themselves are written by Next.js (lib/idea.ts, on the
//! subscription); these pages read .data/ideas/ and ui/desk.js drives the form, renaming and the list.

use maud::{html, Markup};
use serde_json::{json, Value};
use std::path::Path;

use super::dates::{fmt_date, now_ms, parse_iso, relative};
use super::ideas_page::{china_fit, get_pitch};
use super::layout::page;
use super::measured::{comparables, load_pool, measured_comparables};
use super::parts::{desk_state, host_of};
use super::report_parts::{arr, s};
use super::reports::{Store, Verdict};
use super::text::{query_get, uri_encode};

/// A check still "running" after this was cut off (lib/idea.ts STALE_MS).
const STALE_MS: i64 = 15 * 60_000;

fn valid_id(id: &str) -> bool {
    id.ends_with("_idea") && !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// lib/idea.ts getIdea (with the stale check).
pub fn get_idea(root: &Path, id: &str) -> Option<Value> {
    if !valid_id(id) {
        return None;
    }
    let mut c: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".data").join("ideas").join(format!("{}.json", id))).ok()?).ok()?;
    if !c.is_object() {
        return None;
    }
    if c["state"] == "running" && c["createdAt"].as_str().and_then(parse_iso).map(|t| now_ms() - t > STALE_MS).unwrap_or(false) {
        c["state"] = json!("failed");
        c["error"] = json!("The check stopped without finishing (the app was probably closed mid-check).");
    }
    Some(c)
}

/// lib/idea.ts listIdeas: newest first, up to 100.
pub fn list_ideas(root: &Path) -> Vec<Value> {
    let mut files: Vec<String> = std::fs::read_dir(root.join(".data").join("ideas")).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(String::from)).filter(|f| f.ends_with("_idea.json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    files.truncate(100);
    files.iter().filter_map(|f| get_idea(root, f.trim_end_matches(".json"))).collect()
}

/// lib/idea.ts ideaTitle: its name, or the start of the pitch.
pub fn idea_title(c: &Value, max: usize) -> String {
    if let Some(n) = c["name"].as_str().filter(|n| !n.is_empty()) {
        return n.to_string();
    }
    let p = s(&c["input"], "pitch");
    if p.chars().count() > max {
        format!("{}…", p.chars().take(max - 3).collect::<String>())
    } else {
        p.to_string()
    }
}

fn verdict_of(v: &Value) -> Option<Verdict> {
    Verdict::parse(v.as_str().unwrap_or(""))
}
fn blurb(v: Verdict) -> &'static str {
    match v {
        Verdict::Build => "Strong bet for a small team now",
        Verdict::Consider => "Good with the right scope",
        Verdict::Careful => "Demand, but crowded or risky",
        Verdict::Avoid => "Poor odds without a standout hook",
    }
}
fn texts(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}
fn steamdb_app(id: i64) -> String {
    format!("https://steamdb.info/app/{}/", id)
}
fn steamdb_search(name: &str) -> String {
    format!("https://steamdb.info/search/?a=app&q={}", uri_encode(name))
}
fn sdb(name: &str, appid: Option<i64>) -> String {
    appid.filter(|a| *a != 0).map(steamdb_app).unwrap_or_else(|| steamdb_search(name))
}

// ---- components/IdeaForm.tsx ----

const FIELDS: [(&str, &str, &str, usize); 5] = [
    ("genre", "Genre / tags", "e.g. co-op horror, roguelite", 200),
    ("engine", "Engine", "Unreal Engine 5", 100),
    ("team", "Team", "e.g. solo, 2 people", 100),
    ("timeline", "Build time", "e.g. 9 months", 100),
    ("price", "Planned price", "e.g. $9.99", 50),
];

fn idea_form(prefill: Option<&Value>, running_id: Option<&str>, passcode: bool, disabled_reason: Option<&str>) -> Markup {
    let busy = running_id.is_some();
    let empty = json!({});
    let v = prefill.unwrap_or(&empty);
    let cfg = json!({ "running": running_id, "passcode": passcode, "prefill": prefill.is_some(), "disabled": disabled_reason });
    let note = disabled_reason.map(String::from).unwrap_or_else(|| if busy { "You can leave this page; you'll get a notification when it's ready.".into() } else { String::new() });
    html! {
        form.panel.idea-form id="form" data-idea-form=(cfg.to_string()) {
            h2 { (if prefill.is_some() { "Edit and check again" } else { "Check my idea" }) }
            p.muted.small { "Describe a game you're considering. It's scored against the latest report's category board and Steam data, with comparable games, a realistic price and the main risks. Runs on your Claude subscription and takes about 2–5 minutes." }
            @if prefill.is_some() {
                p.banner.small-banner { "Prefilled from an earlier check. Change anything you like; the new check is saved separately, so you can compare the two. " a href="/idea" { "Start blank instead" } }
            }
            label.field { span { "Name (optional)" } input data-field="name" value=(s(v, "name")) maxlength="80" placeholder="e.g. Haunted repair shop" disabled[busy]; }
            label.field.wide {
                span { "The idea" }
                textarea data-field="pitch" maxlength="2000" rows="4" required minlength="10" placeholder="e.g. A 1–4 player co-op game where you run a haunted repair shop at night: fix cursed electronics before the ghosts break out. Physics-heavy, short sessions." disabled[busy] { (s(v, "pitch")) }
            }
            div.fields {
                @for (key, label, placeholder, max) in FIELDS {
                    label.field { span { (label) } input data-field=(key) value=(s(v, key)) maxlength=(max) placeholder=(placeholder) disabled[busy]; }
                }
            }
            div.idea-actions {
                button.update-btn type="submit" disabled[busy || disabled_reason.is_some()] title=[disabled_reason] {
                    @if busy { span.spinner aria-hidden="true" {} " Checking… 0:00" } @else { "Check this idea" }
                }
                @if busy { button.cancel-btn type="button" title="Stop this research now. Usage already spent isn't refunded." { "Cancel" } }
                p.update-note role="status" aria-live="polite" { (note) }
            }
        }
    }
}

/// app/idea/page.tsx fromPitch: a generated game idea (`<pitch id>.<idea index>`) as the form's fields.
fn from_pitch(root: &Path, r: &str) -> Option<Value> {
    let (pid, idx) = r.rsplit_once('.')?;
    let idx: usize = idx.parse().ok().filter(|_| idx.chars().all(|c| c.is_ascii_digit()))?;
    let p = get_pitch(root, pid)?;
    let i = p["result"]["ideas"].get(idx)?;
    let lp = texts(&i["loop"]);
    let text = format!("{} {} Twist: {}{}", s(i, "hook"), s(i, "pitch"), s(i, "twist"), if lp.is_empty() { String::new() } else { format!(" Core loop: {}.", lp.join(" → ")) });
    let genre = std::iter::once(s(&i["base"], "category").to_string()).chain(texts(&i["base"]["tags"])).collect::<Vec<_>>().join(", ");
    let cut = |x: &str, n: usize| -> String { x.chars().take(n).collect() };
    let months = &i["scope"]["months"];
    let has_months = match months {
        Value::Null => false,
        Value::String(m) => !m.is_empty(),
        Value::Number(n) => n.as_f64() != Some(0.0),
        _ => true,
    };
    let months_text = match months {
        Value::String(m) => m.clone(),
        Value::Number(n) => super::text::js_num(n.as_f64().unwrap_or(0.0)),
        _ => String::new(),
    };
    Some(json!({
        "from": r,
        "name": s(i, "title"),
        "pitch": cut(&text, 2000),
        "genre": cut(&genre, 200),
        "engine": "Unreal Engine 5",
        "team": "Solo",
        "timeline": if has_months { cut(&format!("{} months", months_text), 100) } else { String::new() },
        "price": cut(s(i, "price"), 50),
    }))
}

// ---- components/IdeaName.tsx ----

fn idea_name(id: &str, name: Option<&str>) -> Markup {
    let cfg = json!({ "id": id, "name": name.unwrap_or("") });
    html! {
        div.idea-name data-idea-name=(cfg.to_string()) {
            h2 class=[name.is_none().then_some("idea-name-none")] { (name.unwrap_or("Untitled idea")) }
            button.link-btn type="button" { (if name.is_some() { "Rename" } else { "Name it" }) }
        }
    }
}

fn list_block(title: &str, items: &[String]) -> Markup {
    html! {
        @if !items.is_empty() {
            div { h3.glance-h { (title) } ul.idea-list { @for t in items { li { (t) } } } }
        }
    }
}

fn result(store: &Store, check: &Value) -> Markup {
    let id = s(check, "id");
    if check["state"] == "running" {
        return html! { section.panel { p.muted { "This idea is still being checked. The form above shows its progress." } } };
    }
    let r = &check["result"];
    let Some(v) = (check["state"] == "done").then(|| verdict_of(&r["verdict"])).flatten().filter(|_| r.is_object()) else {
        return html! {
            section.panel {
                p.banner.warn { b { "This check didn't finish." } " " (s(check, "error")) }
                p.idea-pitch { (s(&check["input"], "pitch")) }
                p.idea-again { a href=(format!("/idea?edit={}#form", id)) { "Edit and try again →" } }
            }
        };
    };
    let when = check["finishedAt"].as_str().unwrap_or(s(check, "createdAt"));
    let comps = {
        let as_of = parse_iso(when).unwrap_or_else(now_ms);
        let pool = load_pool(store, as_of);
        let tags: Option<Vec<String>> = r["steamTags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect());
        comparables(&pool, &tags, check["input"]["genre"].as_str(), s(&check["input"], "pitch"))
    };
    let suggested = s(&r["pricing"], "suggested");
    let assessment = s(&r["scope"], "assessment");
    let china = &r["china"];
    html! {
        article.panel.idea-result {
            p.eyebrow { "Idea check · " (fmt_date(when)) }
            (idea_name(id, check["name"].as_str().filter(|n| !n.is_empty())))
            p.idea-pitch { "“" (s(&check["input"], "pitch")) "”" }
            div class=(format!("idea-verdict v-{}", v.id())) { span.idea-verdict-label { (v.label()) } span.idea-verdict-blurb { (blurb(v)) } }
            p.headline { (s(r, "headline")) }
            p { (s(r, "summary")) }
            div.tiles {
                @if !suggested.is_empty() {
                    div.tile { span.tile-label { "Suggested price" } span class=(format!("tile-value num{}", if suggested.chars().count() > 16 { " tile-long" } else { "" })) { (suggested) } span.tile-sub { (s(&r["pricing"], "why")) } }
                }
                @if !assessment.is_empty() {
                    div.tile { span.tile-label { "Scope for your team" } span class=(format!("tile-value{}", if assessment.chars().count() > 16 { " tile-long" } else { "" })) { (assessment) } span.tile-sub { (s(&r["scope"], "why")) } }
                }
            }
            @let fit = arr(&r["boardFit"]);
            @if !fit.is_empty() {
                h3.glance-h { "Where it sits on today's board" }
                ul.fit {
                    @for b in &fit {
                        li {
                            @let bv = verdict_of(&b["verdict"]);
                            span class=(format!("vpill v-{}", s(b, "verdict"))) { (bv.map(|v| v.label()).unwrap_or("")) }
                            b { (s(b, "category")) }
                            span.muted { (s(b, "why")) }
                        }
                    }
                }
            }
            @let cards = arr(&r["comparables"]);
            @if !cards.is_empty() {
                h3.glance-h { "Comparable games" }
                div.cards {
                    @for c in &cards {
                        @let appid = c["appid"].as_i64().filter(|a| *a != 0);
                        article.card {
                            header { h3 { (s(c, "name")) } }
                            @if !s(c, "price").is_empty() { p.price.num { (s(c, "price")) } }
                            p { (s(c, "note")) }
                            p.card-links {
                                a href=(sdb(s(c, "name"), appid)) target="_blank" rel="noreferrer" { "SteamDB" }
                                @if let Some(a) = appid { a href=(format!("https://store.steampowered.com/app/{}/", a)) target="_blank" rel="noreferrer" { "Store" } }
                            }
                        }
                    }
                }
            }
            @if let Some(c) = &comps { (measured_comparables(c, v)) }
            @if china.is_object() && !s(china, "fit").is_empty() {
                (china_fit(s(china, "fit"), "idea-china", html! {
                    p { (s(china, "summary")) }
                    @if !s(china, "localization").is_empty() { p { b { "Localize first:" } " " (s(china, "localization")) } }
                    @if !s(china, "pricing").is_empty() { p { b { "Price in China:" } " " (s(china, "pricing")) } }
                    @let risks = texts(&china["risks"]);
                    @if !risks.is_empty() { ul.idea-list { @for x in &risks { li { (x) } } } }
                }))
            }
            div.grid-2.idea-cols {
                (list_block("Strengths", &texts(&r["strengths"])))
                (list_block("Risks", &texts(&r["risks"])))
                (list_block("Sharpen the hook", &texts(&r["sharpen"])))
                (list_block("Next steps", &texts(&r["nextSteps"])))
            }
            @let sources = arr(&r["sources"]);
            @if !sources.is_empty() {
                h3.glance-h { "Sources" }
                ol.sources { @for x in &sources { li { a href=(s(x, "url")) target="_blank" rel="noreferrer" { (s(x, "title")) } span.host { (host_of(s(x, "url"))) } } } }
            }
            p.idea-again {
                a href=(format!("/launch?idea={}#form", id)) { "Plan the launch for this idea" }
                span.muted { " · " }
                a href=(format!("/idea?edit={}#form", id)) { "Edit and check again →" }
                span.muted { " Tweaks the pitch, team or price and scores it against the latest report; the old check stays for comparison." }
            }
            p.fine.muted {
                "Scored against the report "
                @match check["reportId"].as_str().filter(|x| !x.is_empty()) { Some(rid) => { a href=(format!("/?run={}", rid)) { "from that day" } } None => { "of that day" } }
                ". Revenue and unit figures are third-party estimates."
            }
        }
    }
}

// ---- components/IdeaHistory.tsx (ui/desk.js `data-ih` filters, searches and picks) ----

const MAX_PICK: usize = 4;

fn history(checks: &[Value], selected: Option<&str>) -> Markup {
    let count = |v: Verdict| checks.iter().filter(|c| verdict_of(&c["result"]["verdict"]) == Some(v)).count();
    html! {
        section.panel data-ih="" {
            div.ih-head {
                h2 { "Past checks" }
                div.ih-compare aria-live="polite" { span.muted.small-note { (format!("Tick 2–{} finished checks to compare them", MAX_PICK)) } }
            }
            @if checks.len() > 5 {
                div.ih-tools {
                    div.chips role="group" aria-label="Filter by verdict" {
                        button type="button" class="chip on" data-ih-filter="all" { "All " span { (checks.len()) } }
                        @for v in Verdict::ALL {
                            button type="button" class=(format!("chip v-{}", v.id())) data-ih-filter=(v.id()) disabled[count(v) == 0] { (v.label()) " " span { (count(v)) } }
                        }
                    }
                    input.ih-search type="search" value="" placeholder="Search names and pitches" aria-label="Search past checks";
                }
            }
            ul.idea-history {
                @for c in checks {
                    @let id = s(c, "id");
                    @let title = idea_title(c, 110);
                    @let can = c["state"] == "done";
                    @let v = if c["result"].is_object() { verdict_of(&c["result"]["verdict"]) } else { None };
                    li class=[(Some(id) == selected).then_some("on")] data-ih-item=(json!({ "id": id, "verdict": v.map(|v| v.id()), "can": can, "title": title.to_lowercase() }).to_string()) {
                        input.ih-check type="checkbox" disabled[!can] aria-label=(format!("Compare {}", title)) title=(if !can { "Only finished checks can be compared".to_string() } else { "Add to comparison".to_string() });
                        @match v {
                            Some(v) => { span class=(format!("vpill v-{}", v.id())) { (v.label()) } }
                            None => { span.vpill { (if c["state"] == "running" { "Running" } else { "Failed" }) } }
                        }
                        a href=(format!("/idea?id={}", id)) class=[c["name"].as_str().filter(|n| !n.is_empty()).map(|_| "ih-named")] { (title) }
                        span.muted.ih-when { (relative(s(c, "createdAt"))) }
                    }
                }
            }
        }
    }
}

pub fn render(store: &Store, query: &str) -> String {
    let root = store.root();
    let checks = list_ideas(root);
    let state = desk_state();
    let running = checks.iter().find(|c| c["state"] == "running");
    let selected = query_get(query, "id").and_then(|id| get_idea(root, &id)).or_else(|| checks.iter().find(|c| c["state"] != "running").cloned());
    let prefill: Option<Value> = match query_get(query, "edit").and_then(|e| get_idea(root, &e)) {
        Some(src) => {
            let mut p = json!({ "from": src["id"], "name": src["name"].as_str().unwrap_or("") });
            if let Some(inp) = src["input"].as_object() {
                for (k, v) in inp {
                    p[k] = v.clone();
                }
            }
            Some(p)
        }
        None => query_get(query, "pitch").and_then(|r| from_pitch(root, &r)),
    };
    let disabled = if state.claude_ok { None } else { state.claude_message.clone() };
    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Check my idea" } p.muted { "Score a game idea against today's Steam market." } }
                }
                a.nav-link href="/" { "← Back to the report" }
            }
            (idea_form(if running.is_some() { None } else { prefill.as_ref() }, running.map(|r| s(r, "id")), state.passcode, disabled.as_deref()))
            @if let Some(c) = &selected { (result(store, c)) }
            @if !checks.is_empty() { (history(&checks, selected.as_ref().map(|c| s(c, "id")))) }
        }
    };
    page("Check my idea · Steam Trend Desk", &["idea", "china"], main)
}

// ---- app/idea/compare/page.tsx ----

fn scope_rank(s: &str) -> i32 {
    let l = s.to_lowercase();
    if l.contains("too big") {
        2
    } else if l.contains("tight") {
        1
    } else if l.contains("fit") {
        0
    } else {
        1
    }
}

fn bullets(items: &[String], max: usize) -> Markup {
    html! {
        @if items.is_empty() { span.muted { "—" } } @else {
            ul.cmp-list {
                @for t in items.iter().take(max) { li { (t) } }
                @if items.len() > max { li.muted { (format!("+{} more on the full check", items.len() - max)) } }
            }
        }
    }
}

/// fmtDate without the time: "Nov 28, 2026".
fn date_only(iso: &str) -> String {
    let d = fmt_date(iso);
    let re = fancy_regex::Regex::new(r",? \d{1,2}:\d{2}.*$").unwrap();
    re.replace(&d, "").into_owned()
}

pub fn render_compare(store: &Store, query: &str) -> String {
    let root = store.root();
    let ids = query_get(query, "ids").unwrap_or_default();
    let mut wanted: Vec<String> = vec![];
    for id in ids.split(',').map(|x| x.trim()).filter(|x| !x.is_empty()) {
        if !wanted.iter().any(|w| w == id) {
            wanted.push(id.to_string());
        }
    }
    wanted.truncate(MAX_PICK);
    let mut ideas: Vec<(usize, Value, Verdict)> = wanted
        .iter()
        .filter_map(|id| get_idea(root, id))
        .filter(|c| c["state"] == "done" && c["result"].is_object())
        .filter_map(|c| verdict_of(&c["result"]["verdict"]).map(|v| (c, v)))
        .enumerate()
        .map(|(i, (c, v))| (i, c, v))
        .collect();
    ideas.sort_by(|a, b| a.2.rank().cmp(&b.2.rank()).then(scope_rank(s(&a.1["result"]["scope"], "assessment")).cmp(&scope_rank(s(&b.1["result"]["scope"], "assessment")))).then(a.0.cmp(&b.0)));
    let missing = wanted.len() - ideas.len();
    let mut report_ids: Vec<String> = vec![];
    for (_, c, _) in &ideas {
        if let Some(r) = c["reportId"].as_str().filter(|r| !r.is_empty()) {
            if !report_ids.iter().any(|x| x == r) {
                report_ids.push(r.to_string());
            }
        }
    }
    let report_at: std::collections::HashMap<String, String> = report_ids.iter().filter_map(|id| store.raw(id).map(|r| (id.clone(), s(&r, "generatedAt").to_string()))).collect();
    let best = ideas.first().map(|x| x.2.rank()).unwrap_or(0);
    let tied = ideas.iter().filter(|x| x.2.rank() == best).count();
    type Cell<'a> = Box<dyn Fn(&Value, Verdict) -> Markup + 'a>;
    let rows: Vec<(&str, Cell)> = vec![
        ("Verdict", Box::new(|_c: &Value, v: Verdict| html! { div class=(format!("idea-verdict compact v-{}", v.id())) { span.idea-verdict-label { (v.label()) } } })),
        ("Short answer", Box::new(|c: &Value, _| html! { p.cmp-headline { (s(&c["result"], "headline")) } })),
        ("The pitch", Box::new(|c: &Value, _| html! { p.idea-pitch.cmp-pitch { "“" (s(&c["input"], "pitch")) "”" } })),
        ("Suggested price", Box::new(|c: &Value, _| {
            let sug = s(&c["result"]["pricing"], "suggested");
            html! { b.num.cmp-big { (if sug.is_empty() { "—" } else { sug }) } @if !s(&c["input"], "price").is_empty() { span.muted.cmp-sub { "You planned " (s(&c["input"], "price")) } } }
        })),
        ("Scope", Box::new(|c: &Value, _| {
            let a = s(&c["result"]["scope"], "assessment");
            let facts: Vec<&str> = ["team", "timeline", "engine"].iter().map(|k| s(&c["input"], k)).filter(|x| !x.is_empty()).collect();
            html! {
                b class=(format!("cmp-big scope-{}", scope_rank(a))) { (if a.is_empty() { "—" } else { a }) }
                span.muted.cmp-sub { (if facts.is_empty() { "No team or timeline given".to_string() } else { facts.join(" · ") }) }
            }
        })),
        ("On the board", Box::new(|c: &Value, _| {
            let fit = arr(&c["result"]["boardFit"]);
            html! {
                @if fit.is_empty() { span.muted { "—" } } @else {
                    ul.cmp-fit { @for b in fit.iter().take(4) { li { span class=(format!("vpill v-{}", s(b, "verdict"))) { (verdict_of(&b["verdict"]).map(|v| v.label()).unwrap_or("")) } " " (s(b, "category")) } } }
                }
            }
        })),
        ("Comparable games", Box::new(|c: &Value, _| {
            let games = arr(&c["result"]["comparables"]);
            html! {
                @if games.is_empty() { span.muted { "—" } } @else {
                    ul.cmp-list.cmp-games {
                        @for g in games.iter().take(5) {
                            li { a href=(sdb(s(g, "name"), g["appid"].as_i64())) target="_blank" rel="noreferrer" { (s(g, "name")) } @if !s(g, "price").is_empty() { span.muted.num { " " (s(g, "price")) } } }
                        }
                    }
                }
            }
        })),
        ("Strengths", Box::new(|c: &Value, _| bullets(&texts(&c["result"]["strengths"]), 5))),
        ("Risks", Box::new(|c: &Value, _| bullets(&texts(&c["result"]["risks"]), 5))),
        ("Sharpen the hook", Box::new(|c: &Value, _| bullets(&texts(&c["result"]["sharpen"]), 3))),
        ("Next steps", Box::new(|c: &Value, _| bullets(&texts(&c["result"]["nextSteps"]), 3))),
        ("Checked", Box::new(|c: &Value, _| {
            let rid = c["reportId"].as_str().unwrap_or("");
            html! {
                span.muted.cmp-sub {
                    (fmt_date(c["finishedAt"].as_str().unwrap_or(s(c, "createdAt"))))
                    @if let Some(at) = report_at.get(rid) { br; "against the " a href=(format!("/?run={}", rid)) { (date_only(at)) " report" } }
                }
            }
        })),
    ];
    let main = html! {
        main {
            header.masthead {
                div.brand {
                    span.brand-mark aria-hidden="true" { "▲" }
                    div { h1 { "Compare ideas" } p.muted { "Saved idea checks side by side, best verdict first." } }
                }
                a.nav-link href="/idea" { "← Back to Check my idea" }
            }
            @if missing > 0 {
                p.banner {
                    (if missing == 1 { "One of the picked checks isn't".to_string() } else { format!("{} of the picked checks aren't", missing) })
                    " finished or no longer exist" (if missing == 1 { "s" } else { "" }) ", so " (if missing == 1 { "it's" } else { "they're" }) " left out."
                }
            }
            @if ideas.len() < 2 {
                section.panel { p.muted { "Pick at least two finished checks to compare. On " a href="/idea" { "Check my idea" } ", tick them in the Past checks list and press Compare." } }
            } @else {
                ol.cmp-rank style=(format!("--n:{}", ideas.len())) {
                    @for (i, (_, c, v)) in ideas.iter().enumerate() {
                        li class=(format!("cmp-card v-{}", v.id())) {
                            span.cmp-pos.num aria-hidden="true" { (i + 1) }
                            @if i == 0 && tied == 1 { span.cmp-best { "Strongest" } }
                            a.cmp-name href=(format!("/idea?id={}", s(c, "id"))) { (idea_title(c, 70)) }
                            span.cmp-meta {
                                span class=(format!("vpill v-{}", v.id())) { (v.label()) }
                                @if !s(&c["result"]["pricing"], "suggested").is_empty() { span.num { (s(&c["result"]["pricing"], "suggested")) } }
                                @if !s(&c["result"]["scope"], "assessment").is_empty() { span { (s(&c["result"]["scope"], "assessment")) } }
                            }
                        }
                    }
                }
                @if tied > 1 { p.muted.small-note.cmp-tie { (tied) " ideas share the best verdict; read the risks and scope rows to separate them." } }
                @if report_ids.len() > 1 {
                    p.banner.small-banner { "These were scored against different reports, so part of the difference may be the market moving. Use " b { "Check again" } " on the older ones to score them against the latest report." }
                }
                p.muted.small-note.cmp-swipe { "Swipe sideways to see every idea." }
                section.panel.cmp-panel {
                    div.cmp-scroll {
                        table.cmp style=(format!("--n:{}", ideas.len())) {
                            thead {
                                tr {
                                    th.cmp-corner scope="col" { span.sr-only { "Detail" } }
                                    @for (_, c, _) in &ideas { th scope="col" { a href=(format!("/idea?id={}", s(c, "id"))) { (idea_title(c, 60)) } } }
                                }
                            }
                            tbody {
                                @for (label, cell) in &rows {
                                    tr { th scope="row" { (label) } @for (_, c, v) in &ideas { td { (cell(c, *v)) } } }
                                }
                            }
                        }
                    }
                }
                p.fine.muted { "Revenue and unit figures in the checks are third-party estimates. Comparing costs nothing; it only reads saved checks." }
            }
        }
    };
    page("Compare ideas · Steam Trend Desk", &["idea"], main)
}
