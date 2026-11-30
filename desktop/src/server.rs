//! The app's local Next.js server: built with the system Node.js when the source is newer than the last
//! build (same rule as launcher/common.ps1 Test-BuildStale), started on port 3777 (or reused when one is
//! already running, e.g. from the 6 AM task) and stopped when the app closes.

use std::fs::{self, OpenOptions};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Child, Stdio};
use std::time::{Duration, SystemTime};

use crate::util;

pub const PORT: u16 = 3777;
pub const BASE: &str = "http://localhost:3777";

pub fn port_open() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

fn newest(p: &Path) -> SystemTime {
    let Ok(meta) = fs::metadata(p) else { return SystemTime::UNIX_EPOCH };
    if !meta.is_dir() {
        return meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    }
    let mut m = SystemTime::UNIX_EPOCH;
    if let Ok(entries) = fs::read_dir(p) {
        for e in entries.flatten() {
            m = m.max(newest(&e.path()));
        }
    }
    m
}

/// True when the source is newer than the last production build.
pub fn build_stale(root: &Path) -> bool {
    let Ok(built) = fs::metadata(root.join(".next").join("BUILD_ID")).and_then(|m| m.modified()) else { return true };
    ["app", "components", "lib", "data", "package.json", "next.config.ts", "tsconfig.json"].iter().any(|p| newest(&root.join(p)) > built)
}

pub fn next_bin(root: &Path) -> std::path::PathBuf {
    root.join("node_modules").join("next").join("dist").join("bin").join("next")
}

/// Runs Node.js with output appended to a log file. Err with a plain-language reason.
pub fn run_node(root: &Path, args: &[&str], log_name: &str) -> Result<(), String> {
    let log = OpenOptions::new().create(true).append(true).open(util::logs_dir(root).join(log_name)).map_err(|e| e.to_string())?;
    let mut cmd = util::hidden("node");
    cmd.args(args).current_dir(root).stdin(Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log);
    match cmd.status() {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => Err(format!("exit {}", s.code().unwrap_or(-1))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err("Node.js isn't installed or isn't on PATH. Run Setup.cmd.".into()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn build(root: &Path) -> Result<(), String> {
    util::log(root, "Building the site");
    let bin = next_bin(root);
    run_node(root, &[&bin.to_string_lossy(), "build"], "build.log").map_err(|e| format!("The build failed ({}). See build.log in the logs folder.", e))
}

/// Starts `next start` (unless a server already answers). Returns our child process, if we started one.
pub fn start(root: &Path) -> Result<Option<Child>, String> {
    if port_open() {
        util::log(root, "Using the server that is already running");
        return Ok(None);
    }
    let log = OpenOptions::new().create(true).append(true).open(util::logs_dir(root).join("server.out.log")).map_err(|e| e.to_string())?;
    let bin = next_bin(root);
    let mut cmd = util::hidden("node");
    cmd.args([bin.to_string_lossy().as_ref(), "start", "-p", &PORT.to_string()])
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Node.js isn't installed or isn't on PATH. Run Setup.cmd.".to_string()
        } else {
            e.to_string()
        }
    })?;
    for _ in 0..150 {
        std::thread::sleep(Duration::from_millis(200));
        if port_open() {
            util::log(root, &format!("Server started (pid {})", child.id()));
            return Ok(Some(child));
        }
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
    }
    let _ = child.kill();
    Err("The local server didn't start. See server.out.log in the logs folder.".into())
}

/// Stops the server on port 3777: ours, or one the morning run left behind.
pub fn stop(child: Option<Child>) {
    #[cfg(windows)]
    {
        if let Some(c) = child {
            let _ = util::run(
                {
                    let mut k = util::hidden("taskkill");
                    k.args(["/PID", &c.id().to_string(), "/T", "/F"]);
                    k
                },
                Duration::from_secs(15),
            );
        } else if port_open() {
            let script = format!("Get-NetTCPConnection -LocalPort {} -State Listen -ErrorAction SilentlyContinue | ForEach-Object {{ taskkill /PID $_.OwningProcess /T /F }}", PORT);
            let mut k = util::hidden("powershell.exe");
            k.args(["-NoProfile", "-Command", &script]);
            let _ = util::run(k, Duration::from_secs(20));
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(mut c) = child {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

/// A research run or one of the follow-ups (weekly review, ideas, China) is in progress.
pub fn research_running() -> bool {
    match util::http_get(&format!("{}/api/research/status?light=1", BASE), None, Duration::from_secs(5)) {
        Ok(body) => serde_json::from_str::<serde_json::Value>(&body)
            .map(|v| v["state"] == "running" || v["weekly"] == true)
            .unwrap_or(false),
        Err(_) => false,
    }
}
