//! Update checks against the GitHub repo the app folder was cloned from (Setup.cmd connects it).
//! Nothing is applied automatically: the page shows "Update available" and waits for the owner.
//! Git never prompts here (a desktop app can't answer a terminal). Same behaviour as the Electron
//! version (electron/updater.cjs).

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use crate::util;

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub hash: String,
    pub date: String,
    pub subject: String,
}

/// What the page shows. `status`: unavailable | checking | current | available | error.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateState {
    pub status: String,
    pub behind: u32,
    pub changes: Vec<Change>,
    pub dirty: bool,
    pub needs_reinstall: bool,
    pub head: String,
    pub remote: String,
    pub checked_at: Option<String>,
    pub message: String,
    pub queued: bool,
}

impl Default for UpdateState {
    fn default() -> Self {
        UpdateState {
            status: "checking".into(),
            behind: 0,
            changes: vec![],
            dirty: false,
            needs_reinstall: false,
            head: String::new(),
            remote: String::new(),
            checked_at: None,
            message: String::new(),
            queued: false,
        }
    }
}

/// Files that need the app closed to update: packages (npm can't replace files in use) and the app itself.
pub fn needs_reinstall(file: &str) -> bool {
    file == "package.json" || file == "package-lock.json" || file.starts_with("desktop/bin/")
}

fn git(root: &Path, args: &[&str], timeout: Duration) -> util::Output {
    let mut c: Command = util::hidden("git");
    c.arg("-C").arg(root).args(["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20"]).args(args);
    c.env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", "never");
    util::run(c, timeout)
}

pub fn branch(root: &Path) -> String {
    util::read_env(root, "UPDATE_BRANCH").filter(|b| !b.is_empty()).unwrap_or_else(|| "main".into())
}

/// Fetches and compares with origin/<branch>. `prev` keeps fields the window set (queued).
pub fn check(root: &Path, prev: &UpdateState) -> UpdateState {
    let mut s = UpdateState { queued: prev.queued, ..UpdateState::default() };
    if util::read_env(root, "AUTO_UPDATE").as_deref() == Some("0") {
        s.status = "unavailable".into();
        s.message = "Update checks are off (AUTO_UPDATE=0 in .env.local).".into();
        return s;
    }
    if !root.join(".git").exists() {
        s.status = "unavailable".into();
        s.checked_at = Some(util::now_iso());
        s.message = "This folder isn't connected to GitHub. Run Setup.cmd to turn on updates.".into();
        return s;
    }
    let b = branch(root);
    let t = Duration::from_secs(30);
    s.head = git(root, &["rev-parse", "--short", "HEAD"], t).out;
    let fetched = git(root, &["fetch", "--quiet", "origin", &b], Duration::from_secs(60));
    if !fetched.ok {
        s.status = "error".into();
        s.checked_at = Some(util::now_iso());
        s.message = if fetched.err.contains("program not found") || fetched.err.contains("No such file") || fetched.err.contains("cannot find") {
            "Git isn't installed. Run Setup.cmd to turn on updates.".into()
        } else {
            "Couldn't reach GitHub. The app will try again later.".into()
        };
        return s;
    }
    let range = format!("HEAD..origin/{}", b);
    s.behind = git(root, &["rev-list", "--count", &range], t).out.parse().unwrap_or(0);
    s.remote = git(root, &["rev-parse", "--short", &format!("origin/{}", b)], t).out;
    if s.behind > 0 {
        let log = git(root, &["log", "--format=%h%x09%cI%x09%s", "-n", "20", &range], t).out;
        s.changes = log
            .lines()
            .filter(|l| !l.is_empty())
            .map(|l| {
                let mut parts = l.splitn(3, '\t');
                Change { hash: parts.next().unwrap_or("").into(), date: parts.next().unwrap_or("").into(), subject: parts.next().unwrap_or("").into() }
            })
            .collect();
        let files = git(root, &["diff", "--name-only", "HEAD", &format!("origin/{}", b)], t).out;
        s.needs_reinstall = files.lines().any(needs_reinstall);
    }
    s.dirty = !git(root, &["status", "--porcelain", "--untracked-files=no"], t).out.is_empty();
    s.status = if s.behind > 0 { "available".into() } else { "current".into() };
    s.checked_at = Some(util::now_iso());
    s
}

/// Files the update changes (this copy's HEAD against origin/<branch>, as last fetched).
pub fn incoming_files(root: &Path) -> Vec<String> {
    let range = format!("origin/{}", branch(root));
    git(root, &["diff", "--name-only", "HEAD", &range], Duration::from_secs(30)).out.lines().map(String::from).collect()
}

/// Reinstalls the app's packages (npm ci), hidden, with its output in .data/logs/update.log. One retry:
/// antivirus or a closing process can hold a file for a moment.
pub fn npm_ci(root: &Path) -> Result<(), String> {
    let run = || -> Result<(), String> {
        let log = std::fs::OpenOptions::new().create(true).append(true).open(util::logs_dir(root).join("update.log")).map_err(|e| e.to_string())?;
        let mut c = util::hidden(if cfg!(windows) { "npm.cmd" } else { "npm" });
        c.args(["ci", "--no-fund", "--no-audit"])
            .current_dir(root)
            .stdin(std::process::Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log);
        match c.status() {
            Ok(st) if st.success() => Ok(()),
            Ok(st) => Err(format!("exit {}", st.code().unwrap_or(-1))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err("Node.js isn't installed or isn't on PATH. Run Setup.cmd.".into()),
            Err(e) => Err(e.to_string()),
        }
    };
    util::log(root, "Installing packages (npm ci)");
    run().or_else(|e| {
        util::log(root, &format!("npm ci failed ({}); trying once more", e));
        std::thread::sleep(Duration::from_secs(8));
        run()
    })
}

/// Fast-forwards to origin/<branch>. Ok((short head, changed files)).
pub fn pull(root: &Path) -> Result<(String, Vec<String>), String> {
    let t = Duration::from_secs(60);
    let before = git(root, &["rev-parse", "HEAD"], t).out;
    let merged = git(root, &["merge", "--ff-only", "--quiet", &format!("origin/{}", branch(root))], t);
    if !merged.ok {
        return Err("This copy has changes that aren't on GitHub, so it can't update by itself.".into());
    }
    let files = git(root, &["diff", "--name-only", &before, "HEAD"], t).out.lines().map(String::from).collect();
    Ok((git(root, &["rev-parse", "--short", "HEAD"], t).out, files))
}

fn saved_file(root: &Path) -> std::path::PathBuf {
    root.join(".data").join("desk-update.json")
}

/// Keeps the last check's result (.data/desk-update.json), so the next start can show it at once.
pub fn save_state(root: &Path, s: &UpdateState) {
    let mut s = s.clone();
    s.queued = false;
    let _ = std::fs::write(saved_file(root), serde_json::to_string(&s).unwrap_or_default());
}

/// The last check's result when it still applies: it found an update and this copy is still on the same
/// version. Shown the moment the app opens, while a fresh check runs.
pub fn saved_available(root: &Path) -> Option<UpdateState> {
    let s: UpdateState = serde_json::from_str(&std::fs::read_to_string(saved_file(root)).ok()?).ok()?;
    if s.status != "available" || s.head.is_empty() {
        return None;
    }
    let head = git(root, &["rev-parse", "--short", "HEAD"], Duration::from_secs(10)).out;
    (head == s.head && head != s.remote).then_some(s)
}

/// Writes .data/update.json in the format lib/app-update.ts reads (the "Updated" banner on the report page).
pub fn save_record(root: &Path, record: serde_json::Value) {
    let dir = root.join(".data");
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join("update.json"), serde_json::to_string_pretty(&record).unwrap_or_default());
}
