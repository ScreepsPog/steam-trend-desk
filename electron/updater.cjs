// Update checks against the GitHub repo the app folder was cloned from (Setup.cmd connects it).
// Nothing is applied automatically: the app shows "Update available" and waits for the owner.
// Git never prompts here (a desktop app can't answer a terminal), and nothing in this file throws.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/** Files that change what's installed: updating them needs the app closed (npm can't replace a running Electron). */
const REINSTALL = new Set(["package.json", "package-lock.json"]);

function readEnv(root, key) {
  try {
    const text = fs.readFileSync(path.join(root, ".env.local"), "utf8").replace(/^﻿/, "");
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)\\s*$`));
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    }
  } catch {}
  return undefined;
}

function git(root, args, timeoutMs = 30_000) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", root, "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20", ...args],
      { timeout: timeoutMs, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout).trim(), err: String(stderr || (err && err.message) || "").trim() }),
    );
  });
}

function createUpdater(root) {
  const branch = () => readEnv(root, "UPDATE_BRANCH") || "main";
  /** What the renderer shows. `status`: unavailable | checking | current | available | error. */
  let state = { status: "checking", behind: 0, changes: [], dirty: false, needsReinstall: false, head: "", remote: "", checkedAt: null, message: "" };
  const listeners = new Set();
  const set = (patch) => {
    state = { ...state, ...patch };
    for (const fn of listeners) fn(state);
  };

  // One check at a time; a second caller gets the same result.
  let running = null;
  function check() {
    if (!running) running = doCheck().finally(() => (running = null));
    return running;
  }

  async function doCheck() {
    set({ status: "checking", message: "" });
    if (readEnv(root, "AUTO_UPDATE") === "0") return set({ status: "unavailable", message: "Update checks are off (AUTO_UPDATE=0 in .env.local)." }), state;
    if (!fs.existsSync(path.join(root, ".git"))) {
      return set({ status: "unavailable", checkedAt: new Date().toISOString(), message: "This folder isn't connected to GitHub. Run Setup.cmd to turn on updates." }), state;
    }
    const b = branch();
    const head = (await git(root, ["rev-parse", "--short", "HEAD"])).out;
    const fetched = await git(root, ["fetch", "--quiet", "origin", b], 60_000);
    if (!fetched.ok) {
      const notInstalled = /ENOENT/.test(fetched.err);
      return set({ status: "error", head, checkedAt: new Date().toISOString(), message: notInstalled ? "Git isn't installed. Run Setup.cmd to turn on updates." : "Couldn't reach GitHub. The app will try again later." }), state;
    }
    const range = `HEAD..origin/${b}`;
    const behind = Number((await git(root, ["rev-list", "--count", range])).out) || 0;
    const remote = (await git(root, ["rev-parse", "--short", `origin/${b}`])).out;
    const log = behind ? (await git(root, ["log", "--format=%h%x09%cI%x09%s", "-n", "20", range])).out : "";
    const changes = log
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [hash, date, ...rest] = l.split("\t");
        return { hash, date, subject: rest.join("\t") };
      });
    const files = behind ? (await git(root, ["diff", "--name-only", "HEAD", `origin/${b}`])).out.split("\n") : [];
    const dirty = Boolean((await git(root, ["status", "--porcelain", "--untracked-files=no"])).out);
    return (
      set({
        status: behind ? "available" : "current",
        behind,
        changes,
        head,
        remote,
        dirty,
        needsReinstall: files.some((f) => REINSTALL.has(f)),
        checkedAt: new Date().toISOString(),
        message: "",
      }),
      state
    );
  }

  return {
    check,
    get: () => state,
    /** Extra fields the window shows (e.g. queued: true while an update waits for a research run). */
    patch: (p) => set(p),
    branch,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Fast-forwards to origin/<branch>. Returns { ok, message, files }. */
    async pull() {
      const before = (await git(root, ["rev-parse", "HEAD"])).out;
      const merged = await git(root, ["merge", "--ff-only", "--quiet", `origin/${branch()}`]);
      if (!merged.ok) return { ok: false, message: "This copy has changes that aren't on GitHub, so it can't update by itself." };
      const files = (await git(root, ["diff", "--name-only", before, "HEAD"])).out.split("\n").filter(Boolean);
      return { ok: true, files, head: (await git(root, ["rev-parse", "--short", "HEAD"])).out };
    },
  };
}

/** Writes .data/update.json in the format lib/app-update.ts reads (the "Updated" banner on the report page). */
function saveUpdateRecord(root, record) {
  try {
    const dir = path.join(root, ".data");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "update.json"), JSON.stringify(record, null, 2));
  } catch {}
}

module.exports = { createUpdater, saveUpdateRecord, readEnv, REINSTALL };
