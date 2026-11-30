//! Text helpers shared by the Rust pages, ported from the site's TypeScript so the pages read the same:
//! the blocked-page scrub (lib/scrub.ts), number emphasis (components/Hl.tsx), category-name matching
//! (lib/compare.ts `similar`), tag keys and medians (lib/measured.ts), and JavaScript-style number output.

use fancy_regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

// ---- lib/scrub.ts: drop any sentence about blocked pages or HTTP errors ----

fn error_talk() -> &'static [Regex] {
    static RES: OnceLock<Vec<Regex>> = OnceLock::new();
    RES.get_or_init(|| {
        [
            r"(?i)\bHTTP\s*(?:error\s*)?\d{3}\b",
            r"(?i)(?<![$\d.,])\b(?:403|429)\b(?!\s*(?:k\b|m\b|reviews|players|games|units|copies|people|%|,\d|\.\d))",
            r"(?i)\bforbidden\b",
            r"(?i)\b(?:SteamDB|site|sites|source|sources|page|pages)\s+blocked\b",
            r"(?i)\b(?:was|were|is|are|got|being|been|remained?)\s+(?:also\s+)?blocked\b",
            r"(?i)\bblocked\s+(?:again|this run|automated|the|our|my|fetch)",
            r"(?i)\b(?:fetch|fetches|fetching|page|pages|requests?)\b[^.]*\b(?:failed|blocked|wouldn'?t load|won'?t load|could(?:n'?t| not) (?:be )?(?:load|fetch|reach)(?:ed)?)\b",
        ]
        .iter()
        .map(|p| Regex::new(p).expect("scrub pattern"))
        .collect()
    })
}

fn is_error_talk(s: &str) -> bool {
    error_talk().iter().any(|re| re.is_match(s).unwrap_or(false))
}

/// Splits on sentence ends without breaking numbers like $4.48 or 2.5x.
fn sentences(text: &str) -> Vec<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r#"(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9$])"#).unwrap());
    let mut out = vec![];
    let mut last = 0;
    for m in re.find_iter(text).flatten() {
        out.push(text[last..m.start()].to_string());
        last = m.end();
    }
    out.push(text[last..].to_string());
    out
}

pub fn scrub_text(text: &str) -> String {
    if !is_error_talk(text) {
        return text.to_string();
    }
    sentences(text).into_iter().filter(|s| !is_error_talk(s)).collect::<Vec<_>>().join(" ").trim().to_string()
}

/// lib/scrub.ts scrubValue: every prose string in a research file (identifiers, names and data kept).
pub fn scrub_value(v: &serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    const SKIP: [&str; 15] = ["id", "url", "name", "title", "appid", "generatedAt", "origin", "model", "verdict", "kind", "trend", "tier", "chartSnapshot", "marketSnapshot", "sources"];
    match v {
        Value::String(s) => Value::String(scrub_text(s)),
        Value::Array(a) => Value::Array(
            a.iter()
                .map(scrub_value)
                .filter(|x| x.as_str() != Some("") && !(x.is_object() && x.get("text").map(|t| t.as_str() == Some("")).unwrap_or(false)))
                .collect(),
        ),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), if SKIP.contains(&k.as_str()) { x.clone() } else { scrub_value(x) })).collect()),
        _ => v.clone(),
    }
}

// ---- components/Hl.tsx: emphasise prices, percentages and counts with units ----

/// Text split into plain and emphasised parts (true = emphasised). Rendered as text, never HTML.
pub fn hl(text: &str) -> Vec<(bool, String)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    static YEAR: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        let num = r"\d+(?:,\d{3})*(?:\.\d+)?";
        let scale = r"(?:\s?(?:k|K|m|M|B|bn|million|billion)\b)";
        let unit = r"(?:reviews?|players?|copies|units|sales|wishlists?|followers|people|concurrent|CCU|playing|games|releases|developers)\b";
        let p = [
            format!(r"~?\${num}{scale}?(?:\s?[–-]\s?\$?{num}{scale}?)?"),
            format!(r"~?{num}(?:\s?[–-]\s?{num})?\s?%"),
            format!(r"~?{num}{scale}(?:\s{unit})?"),
            format!(r"~?{num}\s{unit}"),
            format!(r"{num}\s?[x×]\b"),
        ]
        .join("|");
        Regex::new(&p).unwrap()
    });
    let year = YEAR.get_or_init(|| Regex::new(r"^(?:19|20)\d{2}\s").unwrap());
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '-' || c == '–';
    let mut parts = vec![];
    let mut last = 0;
    for m in re.find_iter(text).flatten() {
        let (i, s) = (m.start(), m.as_str());
        let before = text[..i].chars().next_back();
        if before.map(word).unwrap_or(false) && !s.starts_with('$') && !s.starts_with('~') {
            continue;
        }
        if year.is_match(s).unwrap_or(false) {
            continue;
        }
        if i > last {
            parts.push((false, text[last..i].to_string()));
        }
        parts.push((true, s.to_string()));
        last = m.end();
    }
    if parts.is_empty() {
        return vec![(false, text.to_string())];
    }
    if last < text.len() {
        parts.push((false, text[last..].to_string()));
    }
    parts
}

// ---- lib/compare.ts `similar`: category names that mean the same thing ----

fn norm_words(s: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in s.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

const STOP: &[&str] = &["and", "or", "the", "a", "of", "for", "with", "games", "game", "sims", "sim", "like", "s"];

pub fn similar(a: &str, b: &str) -> bool {
    let (na, nb) = (norm_words(a), norm_words(b));
    if na == nb {
        return true;
    }
    let words = |s: &str| -> HashSet<String> { s.split(' ').filter(|w| !w.is_empty() && !STOP.contains(w)).map(String::from).collect() };
    let (wa, wb) = (words(&na), words(&nb));
    if wa.is_empty() || wb.is_empty() {
        return false;
    }
    let shared = wa.iter().filter(|w| wb.contains(*w)).count() as f64;
    shared / (wa.len() as f64 + wb.len() as f64 - shared) >= 0.6
}

/// lib/trends.ts `norm`: trimmed, lower case.
pub fn lower_trim(s: &str) -> String {
    s.trim().to_lowercase()
}

// ---- lib/measured.ts ----

/// Tag key: lower case, apostrophes dropped, anything but letters, digits and "&" as single spaces.
pub fn key(s: &str) -> String {
    let lower: String = s.to_lowercase().chars().filter(|c| *c != '\'' && *c != '’').collect();
    let mut out = String::new();
    let mut gap = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '&' {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

pub fn median(xs: &[f64]) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    let mut s = xs.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let m = s.len() / 2;
    if s.len() % 2 == 1 {
        s[m]
    } else {
        (s[m - 1] + s[m]) / 2.0
    }
}

// ---- JavaScript-style numbers ----

/// Math.round: halves round up (toward +∞).
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Number.prototype.toFixed.
pub fn to_fixed(x: f64, digits: usize) -> String {
    let s = format!("{:.*}", digits, x);
    if s.starts_with("-") && s.trim_start_matches(['-', '0', '.']).is_empty() {
        s[1..].to_string()
    } else {
        s
    }
}

/// toLocaleString("en-US") for a whole number: 12,345.
pub fn fmt_int(n: i64) -> String {
    let s = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 {
        format!("-{}", out)
    } else {
        out
    }
}

/// lib/format.ts fmtCompact: Intl compact notation with at most one decimal ("999.6", "1.2K", "12.3K", "1.5M").
pub fn fmt_compact(n: f64) -> String {
    let units = [(1.0, ""), (1e3, "K"), (1e6, "M"), (1e9, "B"), (1e12, "T")];
    let a = n.abs();
    let sign = if n < 0.0 { "-" } else { "" };
    let mut i = units.iter().rposition(|(u, _)| a >= *u).unwrap_or(0);
    loop {
        let (u, suffix) = units[i];
        // Rounded to one decimal, halves away from zero; a rounding up to 1000 moves to the next unit.
        let r = (a / u * 10.0 + 0.5).floor() / 10.0;
        if r >= 1000.0 && i + 1 < units.len() {
            i += 1;
            continue;
        }
        return format!("{}{}{}", sign, js_num(r), suffix);
    }
}

/// A JavaScript number as String(n) would print it (whole numbers without ".0").
pub fn js_num(x: f64) -> String {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        format!("{}", x as i64)
    } else {
        format!("{}", x)
    }
}

// ---- URLs ----

/// application/x-www-form-urlencoded, as URLSearchParams writes it.
pub fn form_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// encodeURIComponent.
pub fn uri_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// One query value: "+" and %XX decoded.
pub fn form_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                match u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
                    Ok(v) => {
                        out.push(v);
                        i += 2;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Query string to (key, value) pairs.
pub fn query_pairs(q: &str) -> Vec<(String, String)> {
    q.split('&').filter(|p| !p.is_empty()).map(|p| {
        let (k, v) = p.split_once('=').unwrap_or((p, ""));
        (form_decode(k), form_decode(v))
    }).collect()
}

pub fn query_get(q: &str, name: &str) -> Option<String> {
    query_pairs(q).into_iter().find(|(k, _)| k == name).map(|(_, v)| v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrub_drops_error_sentences() {
        assert_eq!(scrub_text("SteamDB returned HTTP 403 today. Roguelites sell well."), "Roguelites sell well.");
        assert_eq!(scrub_text("It has 403 reviews."), "It has 403 reviews.");
    }

    #[test]
    fn hl_marks_numbers() {
        let p = hl("Sells $5–20 with 72.5k reviews in UE5, 30% up");
        let marked: Vec<_> = p.iter().filter(|x| x.0).map(|x| x.1.as_str()).collect();
        assert_eq!(marked, vec!["$5–20", "72.5k reviews", "30%"]);
    }

    #[test]
    fn similar_names() {
        assert!(similar("Roguelite deckbuilders", "Roguelite deckbuilders"));
        assert!(similar("Co-op survival crafting", "Co-op survival-crafting games"));
        assert!(!similar("Cozy farming", "Horror"));
    }

    #[test]
    fn encoding() {
        assert_eq!(form_encode("Roguelite / roguelike deckbuilder"), "Roguelite+%2F+roguelike+deckbuilder");
        assert_eq!(form_decode("Roguelite+%2F+x"), "Roguelite / x");
        assert_eq!(fmt_int(1234567), "1,234,567");
        assert_eq!(fmt_compact(950.0), "950");
        assert_eq!(fmt_compact(1234.0), "1.2K");
        assert_eq!(fmt_compact(12345.0), "12.3K");
        assert_eq!(fmt_compact(99999.0), "100K");
        assert_eq!(fmt_compact(999.6), "999.6");
        assert_eq!(fmt_compact(999_950.0), "1M");
        assert_eq!(fmt_compact(1_450_000.0), "1.5M");
        assert_eq!(key("Point & Click"), "point & click");
        assert_eq!(key("Souls-like"), "souls like");
    }
}
