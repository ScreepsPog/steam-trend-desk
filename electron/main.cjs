// Steam Trend Desk as a desktop app (Electron). Superseded by the Rust app (desktop/): when that's installed
// (desktop\bin\Steam Trend Desk.exe) and Windows has WebView2, this hands over once (handOverToRust) and
// closes. It stays as the fallback for a PC without WebView2. The window is the app's own, with a Steam-style
// title bar drawn by the page (components/DeskTitleBar.tsx) and Windows' native min/max/close
// buttons over it (titleBarOverlay). The Next.js site still runs as a local server on port 3777,
// started here with the system Node.js, so research keeps running through Claude Code on the
// owner's subscription exactly as before. Updates come from the GitHub repo, only when the owner
// clicks "Update and restart" (electron/updater.cjs).
const { app, BrowserWindow, dialog, ipcMain, Notification, nativeTheme, shell } = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { createUpdater, saveUpdateRecord, readEnv } = require("./updater.cjs");

const ROOT = path.resolve(__dirname, "..");
const PORT = 3777;
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(ROOT, ".data");
const LOGS = path.join(DATA, "logs");
const ICON = path.join(ROOT, "launcher", "app.ico");
const LOADING = path.join(__dirname, "loading.html");
const NEXT_BIN = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const CHECK_EVERY_MS = 3 * 3_600_000;
// Title bar colors: the top of the page's glow (--titlebar in app/globals.css), so the bar and
// Windows' buttons blend into the page instead of sitting on a separate band.
const BAR = { dark: { color: "#2a475e", symbolColor: "#c7d5e0" }, light: { color: "#c7d7e5", symbolColor: "#1b2838" } };
const PAGE_BG = { dark: "#1b2838", light: "#e9eef3" };
// Follows Windows' light/dark setting until the page reports its own choice (theme switch).
const systemMode = () => (nativeTheme.shouldUseDarkColors ? "dark" : "light");
const BAR_HEIGHT = 40;

app.setAppUserModelId("SteamTrendDesk.App");
fs.mkdirSync(LOGS, { recursive: true });

function log(message) {
  try {
    fs.appendFileSync(path.join(LOGS, "desktop.log"), `${new Date().toISOString()}  ${message}\n`);
  } catch {}
}

// ---- One window at a time; a second launch (or a notification link) focuses it ----
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

/** Only a plain in-app path is accepted from a steamtrenddesk: link (same rule as the old launcher). */
function linkPath(argv) {
  for (const a of argv) {
    const m = /^steamtrenddesk:(?:\/\/open)?(\/[A-Za-z0-9/_?=&.%-]*)?\/?$/.exec(a);
    if (m) return m[1] || "/";
  }
  return null;
}

let win = null;
let server = null; // the Next server this app started (null when one was already running)
let serverReady = false;
let quitting = false;
let busy = null; // "Updating…" while an update is applied
const startPath = linkPath(process.argv) || "/";

app.on("second-instance", (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  const p = linkPath(argv);
  if (p && serverReady && !busy) win.loadURL(BASE + p);
});

// ---- Window ----
const WINDOW_FILE = path.join(DATA, "window.json");
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(WINDOW_FILE, "utf8"));
    if (b && b.width >= 900 && b.height >= 600) return b;
  } catch {}
  return { width: 1400, height: 950 };
}

function createWindow() {
  const b = savedBounds();
  win = new BrowserWindow({
    ...b,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Steam Trend Desk",
    icon: ICON,
    backgroundColor: PAGE_BG[systemMode()],
    titleBarStyle: "hidden",
    titleBarOverlay: { ...BAR[systemMode()], height: BAR_HEIGHT },
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (b.maximized) win.maximize();
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} SteamTrendDesk/${app.getVersion()}`);
  win.once("ready-to-show", () => win.show());

  const remember = () => {
    try {
      fs.writeFileSync(WINDOW_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {}
  };
  win.on("resized", remember);
  win.on("moved", remember);
  win.on("maximize", remember);
  win.on("unmaximize", remember);

  // Links to other sites open in the default browser; the app only shows itself.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !url.startsWith(BASE)) shell.openExternal(url);
    else if (url.startsWith(BASE)) win.loadURL(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith(BASE) || url.startsWith("file:")) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });

  // No menu bar, so keep the few shortcuts people expect.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const k = input.key;
    if (k === "F5" || (input.control && k.toLowerCase() === "r")) win.webContents.reload();
    else if (input.control && input.shift && k.toLowerCase() === "i") win.webContents.toggleDevTools();
    else if (input.alt && k === "ArrowLeft") step("back");
    else if (input.alt && k === "ArrowRight") step("forward");
    else return;
    e.preventDefault();
  });

  // Closing quits, but a running research pass is allowed to finish first (hidden).
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    researchRunning().then(async (running) => {
      if (running) {
        log("Window closed during a research run; finishing it in the background");
        win.hide();
        while (await researchRunning()) await sleep(10_000);
      }
      quitting = true;
      app.quit();
    });
  });
}

/** Loads an app page and forgets the loading screen, so Back can't return to it. */
async function openApp(pathname) {
  await win.loadURL(BASE + pathname);
  try {
    win.webContents.navigationHistory.clear();
  } catch {}
}

/** Back/forward within the app's own pages only (never onto the loading screen). */
function step(dir) {
  const h = win && win.webContents.navigationHistory;
  if (!h) return;
  try {
    const target = h.getEntryAtIndex(h.getActiveIndex() + (dir === "back" ? -1 : 1));
    if (!target || !target.url.startsWith(BASE)) return;
  } catch {
    return;
  }
  if (dir === "back") h.goBack();
  else h.goForward();
}

function showLoading(message, error) {
  if (!win) return;
  win.loadFile(LOADING, { query: error ? { error, logs: LOGS } : { msg: message } });
}

// ---- Next.js server ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portOpen() {
  return new Promise((resolve) => {
    const s = net.connect({ port: PORT, host: "127.0.0.1" });
    s.setTimeout(400);
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
    s.once("timeout", () => (s.destroy(), resolve(false)));
  });
}

async function researchRunning() {
  if (!serverReady) return false;
  try {
    // A weekly review being written counts too (it starts by itself after the 7th daily report).
    const res = await fetch(`${BASE}/api/research/status?light=1`, { signal: AbortSignal.timeout(5000) });
    const s = await res.json();
    return s.state === "running" || s.weekly === true;
  } catch {
    return false;
  }
}

/** True when the source is newer than the last production build (same rule as launcher/common.ps1). */
function buildStale() {
  const id = path.join(ROOT, ".next", "BUILD_ID");
  if (!fs.existsSync(id)) return true;
  const built = fs.statSync(id).mtimeMs;
  const newest = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return 0;
    }
    if (!st.isDirectory()) return st.mtimeMs;
    let m = 0;
    for (const f of fs.readdirSync(p)) m = Math.max(m, newest(path.join(p, f)));
    return m;
  };
  return ["app", "components", "lib", "data", "package.json", "next.config.ts", "tsconfig.json"].some((p) => newest(path.join(ROOT, p)) > built);
}

/** Runs Node.js (the system install Setup.cmd checks for) with output appended to a log file. */
function runNode(args, logName) {
  return new Promise((resolve) => {
    const out = fs.openSync(path.join(LOGS, logName), "a");
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith("ELECTRON_")) delete env[k];
    const child = spawn("node", args, { cwd: ROOT, env, windowsHide: true, stdio: ["ignore", out, out] });
    child.once("error", (err) => resolve({ ok: false, message: err.code === "ENOENT" ? "Node.js isn't installed or isn't on PATH. Run Setup.cmd." : err.message }));
    child.once("exit", (code) => resolve({ ok: code === 0, message: `exit ${code}` }));
  });
}

async function build() {
  log("Building the site");
  showLoading("Updating the app after recent changes. This takes a minute…");
  const r = await runNode([NEXT_BIN, "build"], "build.log");
  if (!r.ok) throw new Error(`The build failed (${r.message}). See build.log in the logs folder.`);
}

async function startServer() {
  if (await portOpen()) {
    log("Using the server that is already running");
    serverReady = true;
    return;
  }
  const out = fs.openSync(path.join(LOGS, "server.out.log"), "a");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("ELECTRON_")) delete env[k];
  server = spawn("node", [NEXT_BIN, "start", "-p", String(PORT)], { cwd: ROOT, env, windowsHide: true, stdio: ["ignore", out, out] });
  server.once("error", (err) => log(`Server error: ${err.message}`));
  server.once("exit", (code) => {
    log(`Server exited (${code})`);
    server = null;
  });
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    if (await portOpen()) {
      serverReady = true;
      log(`Server started (pid ${server && server.pid})`);
      return;
    }
    if (!server) break;
  }
  throw new Error("The local server didn't start. See server.out.log in the logs folder.");
}

/** Stops the server on port 3777, ours or one the morning run left behind. */
function stopServer() {
  serverReady = false;
  if (process.platform === "win32") {
    if (server) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true });
    else
      spawnSync(
        "powershell.exe",
        ["-NoProfile", "-Command", `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /PID $_.OwningProcess /T /F }`],
        { windowsHide: true },
      );
  } else if (server) server.kill();
  server = null;
}

async function prepareAndOpen(pathname) {
  if (!fs.existsSync(NEXT_BIN)) throw new Error("The app's packages aren't installed. Run Setup.cmd.");
  if (!(await portOpen()) && buildStale()) await build();
  if (!serverReady) await startServer();
  await openApp(pathname);
}

// ---- Updates (only when the owner asks) ----
const updater = createUpdater(ROOT);
const NOTIFIED_FILE = path.join(DATA, "desk-state.json");
function lastNotified() {
  try {
    return JSON.parse(fs.readFileSync(NOTIFIED_FILE, "utf8")).notified || "";
  } catch {
    return "";
  }
}

updater.onChange((s) => {
  if (win && !win.isDestroyed()) win.webContents.send("desk:update", s);
  // One Windows notification per new version on GitHub, not one per check.
  if (s.status === "available" && s.remote && s.remote !== lastNotified() && Notification.isSupported()) {
    try {
      fs.writeFileSync(NOTIFIED_FILE, JSON.stringify({ notified: s.remote }));
    } catch {}
    const n = new Notification({
      title: "Update available",
      body: `${s.behind} change${s.behind === 1 ? "" : "s"} ready for Steam Trend Desk: ${s.changes[0] ? s.changes[0].subject : ""}`.slice(0, 200),
      icon: path.join(ROOT, "app", "icon.png"),
    });
    n.on("click", () => {
      if (!win) return;
      win.show();
      win.focus();
      win.webContents.send("desk:open-update");
    });
    n.show();
  }
});

let lastCheck = 0;
function checkSoon() {
  lastCheck = Date.now();
  updater.check().then((s) => log(`Update check: ${s.status}${s.behind ? ` (${s.behind} behind)` : ""}${s.message ? ` ${s.message}` : ""}`));
}

/** "Update when research finishes": waits for the run, then applies the update (the owner already asked for it). */
async function waitThenApply() {
  while (await researchRunning()) await sleep(15_000);
  updater.patch({ queued: false });
  const r = await applyUpdate();
  if (!r.ok) updater.patch({ message: r.message });
}

// ---- Updates that reinstall packages: handed to a console window (launcher/apply-update.ps1) ----
const HANDOFF_FILE = path.join(DATA, "update-handoff.json");
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * Opens apply-update.ps1 in its own visible console window. A detached child of this app gets no console
 * on Windows (DETACHED_PROCESS), so the window is opened by a short hidden PowerShell with Start-Process,
 * which gives it one. Resolves once that window has been started (or with the reason it couldn't be).
 */
function openUpdateWindow(s) {
  const script = path.join(ROOT, "launcher", "apply-update.ps1");
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(HANDOFF_FILE, JSON.stringify({ at: new Date().toISOString(), from: s.head, to: s.remote }));
  } catch {}
  const argLine = `-NoProfile -ExecutionPolicy Bypass -File "${script}" -WaitPid ${process.pid}`;
  const command = `$ErrorActionPreference = 'Stop'; Start-Process -FilePath 'powershell.exe' -WorkingDirectory ${psQuote(ROOT)} -ArgumentList ${psQuote(argLine)}`;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      if (!r.ok) fs.rmSync(HANDOFF_FILE, { force: true });
      log(r.ok ? "Update window opened" : `Couldn't open the update window: ${r.message}`);
      resolve(r);
    };
    const failed = 'Couldn\'t open the update window. Close the app and double-click "Update.cmd" in the app folder instead.';
    let child;
    try {
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")], {
        cwd: ROOT,
        detached: true, // not tied to this app, so the window survives it quitting
        windowsHide: true,
        stdio: "ignore",
      });
    } catch (err) {
      return finish({ ok: false, message: `${failed} (${err.message})` });
    }
    child.on("error", (err) => finish({ ok: false, message: `${failed} (${err.message})` }));
    child.on("exit", (code) => finish(code === 0 ? { ok: true } : { ok: false, message: `${failed} (exit ${code})` }));
    setTimeout(() => finish({ ok: true }), 20_000).unref();
    child.unref();
  });
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
};

/**
 * At launch: an update handed to the console window that never finished (the window didn't open, or was
 * closed part-way) gets a failure banner instead of nothing. Returns true while that window is still at work.
 */
function checkHandoff() {
  let h;
  try {
    h = JSON.parse(fs.readFileSync(HANDOFF_FILE, "utf8"));
  } catch {
    return false;
  }
  const age = Date.now() - Date.parse(h.at || 0);
  // Windows reuses pids, so a live pid only counts within the time an update can take.
  if ((h.pid && alive(h.pid) && age < 30 * 60_000) || (!h.pid && age < 90_000)) return true;
  fs.rmSync(HANDOFF_FILE, { force: true });
  log(`Update to ${h.to || "?"} didn't finish`);
  saveUpdateRecord(ROOT, {
    checkedAt: new Date().toISOString(),
    status: "failed",
    message: 'To finish it, close the app and double-click "Update.cmd" in the app folder: it installs the update in a window that shows each step (log: .data\\logs\\update.log).',
    head: h.from || "",
    changes: [],
  });
  return false;
}

async function applyUpdate(opts = {}) {
  const s = updater.get();
  if (s.status !== "available") return { ok: false, message: "There's no update to apply." };
  if (s.dirty) return { ok: false, message: "Files in the app folder were edited on this PC. Commit or undo those edits, then update." };
  if (await researchRunning()) {
    if (opts.whenFree) {
      if (!s.queued) {
        updater.patch({ queued: true });
        log("Update queued until the research run finishes");
        waitThenApply();
      }
      return { ok: true, queued: true };
    }
    return { ok: false, research: true, message: "Research is running right now. It takes about 3–8 minutes." };
  }
  const changes = s.changes.map((c) => c.subject);
  log(`Applying update ${s.head} -> ${s.remote}`);

  if (s.needsReinstall) {
    // npm can't replace a running Electron, so launcher/apply-update.ps1 finishes the update with the app closed.
    const started = await openUpdateWindow(s);
    if (!started.ok) return started;
    quitting = true;
    stopServer();
    app.quit();
    return { ok: true };
  }

  busy = "updating";
  showLoading("Updating Steam Trend Desk…");
  stopServer();
  const pulled = await updater.pull();
  if (!pulled.ok) {
    busy = null;
    await startServer().catch(() => {});
    await openApp("/");
    return { ok: false, message: pulled.message };
  }
  try {
    await build();
  } catch (err) {
    busy = null;
    showLoading("", err.message);
    return { ok: false, message: err.message };
  }
  const now = new Date().toISOString();
  saveUpdateRecord(ROOT, { checkedAt: now, status: "updated", message: `Updated to ${pulled.head}.`, head: pulled.head, updatedAt: now, changes });
  if (pulled.files.some((f) => f.startsWith("electron/"))) {
    // The desktop shell itself changed: restart it.
    quitting = true;
    stopServer();
    app.relaunch();
    app.exit(0);
    return { ok: true };
  }
  await startServer();
  busy = null;
  await openApp("/");
  checkSoon();
  return { ok: true };
}

ipcMain.handle("desk:info", () => ({ version: app.getVersion(), platform: process.platform }));
ipcMain.handle("desk:get-update", () => updater.get());
ipcMain.handle("desk:check-update", () => updater.check());
ipcMain.handle("desk:apply-update", (_e, opts) => applyUpdate({ whenFree: Boolean(opts && opts.whenFree) }));
ipcMain.on("desk:theme", (_e, mode) => {
  if (win && process.platform !== "darwin" && (mode === "dark" || mode === "light")) {
    try {
      win.setTitleBarOverlay({ ...BAR[mode], height: BAR_HEIGHT });
      win.setBackgroundColor(PAGE_BG[mode]);
    } catch {}
  }
});
ipcMain.on("desk:nav", (_e, dir) => {
  if (dir === "back" || dir === "forward") step(dir);
});

// ---- Hand over to the Rust desktop app ----
const RUST_EXE = path.join(ROOT, "desktop", "bin", "Steam Trend Desk.exe");

/** Points the shortcuts at the Rust app (launcher/switch-desktop.ps1), opens it and returns true; false keeps Electron. */
function handOverToRust() {
  if (process.platform !== "win32" || process.env.STD_KEEP_ELECTRON || !fs.existsSync(RUST_EXE)) return false;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "launcher", "switch-desktop.ps1")], { cwd: ROOT, windowsHide: true, timeout: 60_000 });
  if (r.status !== 0) {
    log("Keeping the Electron app (the Rust app couldn't be switched to)");
    return false;
  }
  const link = process.argv.find((a) => a.startsWith("steamtrenddesk:"));
  spawn(RUST_EXE, link ? [link] : [], { cwd: ROOT, detached: true, stdio: "ignore" }).unref();
  log("Handed over to the Rust desktop app");
  return true;
}

// ---- Start ----
app.whenReady().then(async () => {
  if (handOverToRust()) {
    app.quit();
    return;
  }
  // steamtrenddesk: links (from the app's own Windows notifications) open this app.
  // Steam Trend Desk.exe knows its app (resources\app stub); plain electron.exe needs the folder as an argument.
  const branded = !/^electron(\.exe)?$/i.test(path.basename(process.execPath));
  if (process.platform === "win32") app.setAsDefaultProtocolClient("steamtrenddesk", process.execPath, branded ? [] : [ROOT]);
  if (checkHandoff()) {
    // The update window is reinstalling the app's packages; starting now would lock the files it replaces.
    dialog.showMessageBoxSync({ type: "info", title: "Steam Trend Desk", message: "Steam Trend Desk is being updated", detail: "An update is installing in its own window. The app reopens by itself when it's done." });
    app.quit();
    return;
  }
  createWindow();
  showLoading("Starting…");
  try {
    await prepareAndOpen(startPath);
  } catch (err) {
    log(`Start failed: ${err.message}`);
    showLoading("", err.message);
    return;
  }
  // Catch-up: if the PC was off at 6 AM, start today's research now (skips itself if the report is fresh).
  const secret = readEnv(ROOT, "CRON_SECRET");
  if (secret) {
    const auth = { Authorization: `Bearer ${secret}` };
    // Then any full week still missing its review (it reads the week's daily reports, so it waits for the daily run).
    fetch(`${BASE}/api/research?ifOlderThanHours=20`, { headers: auth, signal: AbortSignal.timeout(25 * 60_000) })
      .catch(() => {})
      .then(() => fetch(`${BASE}/api/weekly?run=1`, { headers: auth, signal: AbortSignal.timeout(20 * 60_000) }))
      .catch(() => {});
  }
  setTimeout(checkSoon, 15_000);
  setInterval(checkSoon, CHECK_EVERY_MS);
  win.on("focus", () => {
    if (Date.now() - lastCheck > 3_600_000) checkSoon();
  });
});

app.on("before-quit", () => {
  quitting = true;
});
app.on("will-quit", () => {
  // Stop the server whether this app started it or reused one the morning run left behind
  // (closing already waited for any research run to finish).
  if (server || serverReady) stopServer();
});
app.on("window-all-closed", () => app.quit());
