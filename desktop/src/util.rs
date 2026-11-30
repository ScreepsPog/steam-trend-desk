//! Small helpers: the app folder, the log, time stamps, running programs without a console window,
//! reading .env.local and plain HTTP to the local server.

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
pub const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

/// The app folder (the git checkout with package.json and app/): STD_ROOT when set (development and
/// tests), else the nearest folder above the exe that has them. The exe ships in <root>/desktop/bin.
pub fn find_root() -> Option<PathBuf> {
    if let Ok(r) = std::env::var("STD_ROOT") {
        let p = PathBuf::from(r);
        if p.join("package.json").exists() {
            return Some(p);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let mut dir = exe.parent()?.to_path_buf();
    loop {
        if dir.join("package.json").exists() && dir.join("app").is_dir() {
            return Some(dir);
        }
        dir = dir.parent()?.to_path_buf();
    }
}

pub fn logs_dir(root: &Path) -> PathBuf {
    root.join(".data").join("logs")
}

/// Appends a line to .data/logs/desktop.log.
pub fn log(root: &Path, message: &str) {
    let dir = logs_dir(root);
    let _ = fs::create_dir_all(&dir);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(dir.join("desktop.log")) {
        let _ = writeln!(f, "{}  {}", now_iso(), message);
    }
}

/// Current UTC time as ISO 8601 (like JavaScript's toISOString), without a date library.
pub fn now_iso() -> String {
    let d = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = d.as_secs() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", year, month, day, rem / 3600, (rem / 60) % 60, rem % 60, d.subsec_millis())
}

/// Milliseconds since an ISO time written by now_iso() or JavaScript (None when it can't be read).
pub fn age_ms(iso: &str) -> Option<i64> {
    let b = iso.as_bytes();
    if b.len() < 19 {
        return None;
    }
    let n = |s: &str| s.parse::<i64>().ok();
    let (y, mo, d) = (n(&iso[0..4])?, n(&iso[5..7])?, n(&iso[8..10])?);
    let (h, mi, s) = (n(&iso[11..13])?, n(&iso[14..16])?, n(&iso[17..19])?);
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let then = (days * 86_400 + h * 3600 + mi * 60 + s) * 1000;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as i64;
    Some(now - then)
}

/// A command that never opens a console window on Windows.
pub fn hidden(program: &str) -> Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut c = Command::new(program);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

pub struct Output {
    pub ok: bool,
    pub out: String,
    pub err: String,
}

/// Runs a command to completion (stopped after `timeout`), capturing its output.
pub fn run(mut cmd: Command, timeout: Duration) -> Output {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return Output { ok: false, out: String::new(), err: e.to_string() },
    };
    // Read both pipes on threads so a full pipe can't stall the program.
    let mut so = child.stdout.take();
    let mut se = child.stderr.take();
    let ot = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(o) = so.as_mut() {
            let _ = o.read_to_string(&mut s);
        }
        s
    });
    let et = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = se.as_mut() {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) if start.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break None,
        }
    };
    let out = ot.join().unwrap_or_default();
    let err = et.join().unwrap_or_default();
    Output { ok: status.map(|s| s.success()).unwrap_or(false), out: out.trim().to_string(), err: err.trim().to_string() }
}

/// A value from .env.local (quotes and a byte-order mark tolerated).
pub fn read_env(root: &Path, key: &str) -> Option<String> {
    let text = fs::read_to_string(root.join(".env.local")).ok()?;
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(key) {
            let rest = rest.trim_start();
            if let Some(v) = rest.strip_prefix('=') {
                return Some(v.trim().trim_matches(|c| c == '"' || c == '\'').to_string());
            }
        }
    }
    None
}

/// GET from the local server; the body as text.
pub fn http_get(url: &str, bearer: Option<&str>, timeout: Duration) -> Result<String, String> {
    let mut req = ureq::get(url).timeout(timeout);
    if let Some(t) = bearer {
        req = req.set("Authorization", &format!("Bearer {}", t));
    }
    match req.call() {
        Ok(r) => r.into_string().map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    }
}

/// Opens an http(s) link in the default browser. Anything else is ignored.
pub fn open_external(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return;
    }
    #[cfg(windows)]
    let _ = hidden("rundll32.exe").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(not(windows))]
    let _ = Command::new("xdg-open").arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

/// True while a process with this id is running.
pub fn pid_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let o = run(hidden_args("tasklist", &["/FI", &format!("PID eq {}", pid), "/NH", "/FO", "CSV"]), Duration::from_secs(10));
        o.out.contains(&format!("\"{}\"", pid))
    }
    #[cfg(not(windows))]
    {
        Path::new(&format!("/proc/{}", pid)).exists()
    }
}

#[cfg(windows)]
fn hidden_args(program: &str, args: &[&str]) -> Command {
    let mut c = hidden(program);
    c.args(args);
    c
}
