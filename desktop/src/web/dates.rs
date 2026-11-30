//! Calendar helpers without a date library. Days are "YYYY-MM-DD" strings; the app's days are Pacific
//! calendar days (America/Los_Angeles), like the site's `toLocaleDateString("en-CA", { timeZone })`.

pub const DAY_MS: i64 = 86_400_000;

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Milliseconds for an ISO time ("2026-11-30T05:25:09.592Z", with or without fraction or offset).
pub fn parse_iso(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 10 {
        return None;
    }
    let n = |r: std::ops::Range<usize>| s.get(r).and_then(|x| x.parse::<i64>().ok());
    let (y, mo, d) = (n(0..4)?, n(5..7)?, n(8..10)?);
    if b.len() == 10 {
        return Some(days_from_civil(y, mo, d) * DAY_MS);
    }
    let (h, mi) = (n(11..13)?, n(14..16)?);
    let sec = n(17..19).unwrap_or(0);
    let mut i = 19;
    let mut ms = 0i64;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        let frac = &s[start..i];
        let f3: String = frac.chars().chain("000".chars()).take(3).collect();
        ms = f3.parse().unwrap_or(0);
    }
    let mut off = 0i64;
    if let Some(&c) = b.get(i) {
        if c == b'+' || c == b'-' {
            let oh = s.get(i + 1..i + 3).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
            let om = s.get(i + 4..i + 6).or_else(|| s.get(i + 3..i + 5)).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
            off = (oh * 60 + om) * 60_000 * if c == b'-' { -1 } else { 1 };
        }
    }
    Some(days_from_civil(y, mo, d) * DAY_MS + ((h * 60 + mi) * 60 + sec) * 1000 + ms - off)
}

/// Date.prototype.toISOString: "2026-11-30T19:49:29.123Z".
pub fn iso(ms: i64) -> String {
    let (y, m, d) = civil_from_days(ms.div_euclid(DAY_MS));
    let t = ms.rem_euclid(DAY_MS);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", y, m, d, t / 3_600_000, t / 60_000 % 60, t / 1000 % 60, t % 1000)
}

/// An instant on this PC's own clock and time zone: (year, month, day, hour, minute, day of week with
/// 0 = Sunday). Outside Windows (tests) it's UTC, as the test machine's zone is UTC.
pub fn local_parts(ms: i64) -> (i64, i64, i64, i64, i64, i64) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{FILETIME, SYSTEMTIME};
        use windows_sys::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
        // FILETIME counts 100 ns steps from 1601-01-01.
        let ft_val = (ms + 11_644_473_600_000) as u64 * 10_000;
        let ft = FILETIME { dwLowDateTime: ft_val as u32, dwHighDateTime: (ft_val >> 32) as u32 };
        let zero = SYSTEMTIME { wYear: 0, wMonth: 0, wDayOfWeek: 0, wDay: 0, wHour: 0, wMinute: 0, wSecond: 0, wMilliseconds: 0 };
        let (mut utc, mut local) = (zero, zero);
        let ok = unsafe { FileTimeToSystemTime(&ft, &mut utc) != 0 && SystemTimeToTzSpecificLocalTime(std::ptr::null(), &utc, &mut local) != 0 };
        if ok {
            return (local.wYear as i64, local.wMonth as i64, local.wDay as i64, local.wHour as i64, local.wMinute as i64, local.wDayOfWeek as i64);
        }
    }
    let (y, m, d) = civil_from_days(ms.div_euclid(DAY_MS));
    let t = ms.rem_euclid(DAY_MS);
    (y, m, d, t / 3_600_000, t / 60_000 % 60, (ms.div_euclid(DAY_MS) + 4).rem_euclid(7))
}

/// Today on this PC's own clock and time zone (like JavaScript's `new Date().toLocaleDateString("en-CA")` on
/// the server). Outside Windows (tests) it's the UTC date, as the test machine's zone is UTC.
pub fn local_today() -> String {
    #[cfg(windows)]
    {
        let mut t = windows_sys::Win32::Foundation::SYSTEMTIME { wYear: 0, wMonth: 0, wDayOfWeek: 0, wDay: 0, wHour: 0, wMinute: 0, wSecond: 0, wMilliseconds: 0 };
        unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut t) };
        format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay)
    }
    #[cfg(not(windows))]
    {
        fmt_day(now_ms().div_euclid(DAY_MS))
    }
}

/// Whether US Pacific daylight time applies at this instant (second Sunday of March, 10:00 UTC, to the
/// first Sunday of November, 09:00 UTC).
fn pacific_dst(ms: i64) -> bool {
    let (y, _, _) = civil_from_days(ms.div_euclid(DAY_MS));
    let sunday_on_or_after = |m: i64, d: i64| {
        let days = days_from_civil(y, m, d);
        let dow = (days + 4).rem_euclid(7); // 0 = Sunday
        days + (7 - dow) % 7
    };
    let start = sunday_on_or_after(3, 8) * DAY_MS + 10 * 3_600_000;
    let end = sunday_on_or_after(11, 1) * DAY_MS + 9 * 3_600_000;
    ms >= start && ms < end
}

/// lib/format.ts fmtDate: "Nov 29, 2026, 7:25 PM PST" (Pacific).
pub fn fmt_date(iso: &str) -> String {
    let Some(ms) = parse_iso(iso) else { return "Invalid Date".into() };
    let dst = pacific_dst(ms);
    let local = ms - if dst { 7 } else { 8 } * 3_600_000;
    let (y, m, d) = civil_from_days(local.div_euclid(DAY_MS));
    let mins = local.rem_euclid(DAY_MS) / 60_000;
    let (h, mi) = (mins / 60, mins % 60);
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    format!("{} {}, {}, {}:{:02} {} {}", &MONTHS[(m - 1) as usize][..3], d, y, h12, mi, if h < 12 { "AM" } else { "PM" }, if dst { "PDT" } else { "PST" })
}

/// lib/format.ts relative: "just now", "12 min ago", "5 h ago", "3 days ago".
pub fn relative(iso: &str) -> String {
    let Some(t) = parse_iso(iso) else { return "NaN days ago".into() };
    let mins = super::text::js_round((now_ms() - t) as f64 / 60_000.0);
    if mins < 1.0 {
        return "just now".into();
    }
    if mins < 60.0 {
        return format!("{} min ago", mins as i64);
    }
    let hrs = super::text::js_round(mins / 60.0);
    if hrs < 48.0 {
        return format!("{} h ago", hrs as i64);
    }
    format!("{} days ago", super::text::js_round(hrs / 24.0) as i64)
}

/// Pacific "Nov 29" of an ISO time.
pub fn pacific_short(iso: &str) -> String {
    short_day(&pacific_day(parse_iso(iso).unwrap_or(0)))
}

pub fn fmt_day(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

/// The Pacific calendar day of an instant.
pub fn pacific_day(ms: i64) -> String {
    let off = if pacific_dst(ms) { 7 } else { 8 } * 3_600_000;
    fmt_day((ms - off).div_euclid(DAY_MS))
}

pub fn day_num(day: &str) -> i64 {
    parse_iso(day).map(|m| m.div_euclid(DAY_MS)).unwrap_or(0)
}

pub fn add_days(day: &str, n: i64) -> String {
    fmt_day(day_num(day) + n)
}

/// Monday of the week a day is in.
pub fn week_of(day: &str) -> String {
    let d = day_num(day);
    let dow = (d + 3).rem_euclid(7); // 0 = Monday
    fmt_day(d - dow)
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// "2026-10-15" → "Oct 15".
pub fn short_day(day: &str) -> String {
    let (_, m, d) = civil_from_days(day_num(day));
    format!("{} {}", &MONTHS[(m - 1) as usize][..3], d)
}

/// "2026-11" → "November 2026" (or "Nov 2026").
pub fn month_label(month: &str, short: bool) -> String {
    let y = month.get(0..4).unwrap_or("");
    let m: usize = month.get(5..7).and_then(|x| x.parse().ok()).unwrap_or(1);
    let name = MONTHS[m.clamp(1, 12) - 1];
    format!("{} {}", if short { &name[..3] } else { name }, y)
}

pub fn is_month_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 7 && b[4] == b'-' && b[..4].iter().all(u8::is_ascii_digit) && matches!(s.get(5..7).and_then(|x| x.parse::<u32>().ok()), Some(1..=12)) && b[5..7].iter().all(u8::is_ascii_digit)
}

pub fn month_start(month: &str) -> String {
    format!("{}-01", month)
}

pub fn month_end(month: &str) -> String {
    let y: i64 = month[..4].parse().unwrap_or(1970);
    let m: i64 = month[5..7].parse().unwrap_or(1);
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    fmt_day(days_from_civil(ny, nm, 1) - 1)
}

pub fn prev_month(month: &str) -> String {
    add_days(&month_start(month), -1)[..7].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pacific() {
        // 2026-11-30T05:25Z is still Nov 29 in Los Angeles (PST, UTC-8).
        assert_eq!(pacific_day(parse_iso("2026-11-30T05:25:09.592Z").unwrap()), "2026-11-29");
        // Summer: PDT, UTC-7.
        assert_eq!(pacific_day(parse_iso("2026-07-01T06:30:00Z").unwrap()), "2026-06-30");
        assert_eq!(pacific_day(parse_iso("2026-07-01T07:30:00Z").unwrap()), "2026-07-01");
        // DST change days 2026: Mar 8 and Nov 1.
        assert_eq!(pacific_day(parse_iso("2026-03-08T09:59:00Z").unwrap()), "2026-03-08");
        assert_eq!(pacific_day(parse_iso("2026-11-01T08:30:00Z").unwrap()), "2026-11-01");
        assert_eq!(pacific_day(parse_iso("2026-11-02T07:30:00Z").unwrap()), "2026-11-01");
    }
    #[test]
    fn days() {
        assert_eq!(week_of("2026-11-29"), "2026-11-23");
        assert_eq!(week_of("2026-11-23"), "2026-11-23");
        assert_eq!(short_day("2026-10-05"), "Oct 5");
        assert_eq!(month_end("2026-02"), "2026-02-28");
        assert_eq!(month_end("2026-12"), "2026-12-31");
        assert_eq!(prev_month("2026-01"), "2025-12");
        assert_eq!(month_label("2026-11", false), "November 2026");
        assert!(is_month_id("2026-11") && !is_month_id("2026-13"));
        assert_eq!(parse_iso("2026-11-30T05:25:09.592Z"), Some(1_796_016_309_592));
        assert_eq!(parse_iso("2026-11-30T06:25:09+01:00"), Some(1_796_016_309_000));
    }
}
