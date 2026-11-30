import "server-only";
import { spawn } from "node:child_process";
import fs, { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSavedToken, savedTokenInfo } from "./claude-token";
import { checkCancelled, trackProcess, untrackProcess, type Job } from "./cancel";

/**
 * Runs research through the Claude Code CLI installed on this PC, signed in with
 * the owner's Claude subscription — so runs use subscription usage, not API billing.
 *
 * Guard rails against accidental API billing:
 *  - ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are removed from the CLI's environment.
 *  - A run is refused unless `claude auth status` reports a subscription login.
 */

/** Auth methods that bill a Claude subscription (claude.ai login or a `claude setup-token` token). */
const SUBSCRIPTION_AUTH = new Set(["claude.ai", "oauth_token"]);

type Cli = { command: string; shell: boolean };

function findOnPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) for (const n of names) {
    const p = path.join(dir, n);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Locates the `claude` executable. Prefers the native binary so arguments are passed safely. */
export function findClaude(): Cli | null {
  const override = process.env.CLAUDE_PATH;
  if (override) return { command: override, shell: /\.(cmd|bat)$/i.test(override) };
  if (process.platform === "win32") {
    const native = path.join(os.homedir(), ".local", "bin", "claude.exe");
    if (existsSync(native)) return { command: native, shell: false };
    const exe = findOnPath(["claude.exe"]);
    if (exe) return { command: exe, shell: false };
    const cmd = findOnPath(["claude.cmd"]);
    if (cmd) return { command: cmd, shell: true };
    return null;
  }
  const native = path.join(os.homedir(), ".local", "bin", "claude");
  if (existsSync(native)) return { command: native, shell: false };
  const bin = findOnPath(["claude"]);
  return bin ? { command: bin, shell: false } : null;
}

/**
 * Environment for the CLI with API credentials stripped, so it can only use the subscription.
 * When "Connect Claude.cmd" saved a long-lived subscription token, it is passed here, so runs
 * don't depend on the interactive login (which can expire overnight).
 */
function cliEnv(token: string | null) {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ANTHROPIC_BASE_URL;
  delete env.CLAUDE_CODE_USE_BEDROCK;
  delete env.CLAUDE_CODE_USE_VERTEX;
  delete env.CLAUDE_CODE_USE_FOUNDRY;
  return env;
}

/** Quote one argument for cmd.exe (only used for the claude.cmd fallback, with simple args). */
const cmdQuote = (a: string) => (/^[\w.,:\\/=-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`);

async function run(cli: Cli, args: string[], opts: { input?: string; cwd?: string; timeoutMs: number; job?: Job }) {
  const env = cliEnv(await getSavedToken());
  return new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve, reject) => {
    const child = cli.shell
      ? spawn([cmdQuote(cli.command), ...args.map(cmdQuote)].join(" "), { shell: true, cwd: opts.cwd, env, windowsHide: true })
      : spawn(cli.command, args, { cwd: opts.cwd, env, windowsHide: true });
    trackProcess(opts.job, child.pid);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, opts.timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      untrackProcess(opts.job);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      untrackProcess(opts.job);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.end(opts.input ?? "");
  });
}

export interface ClaudeReadiness {
  ok: boolean;
  /** Plain-language reason when not ok. */
  message?: string;
  authMethod?: string;
  version?: string;
  /** Not blocking yet, e.g. the saved token is close to running out. */
  warning?: string;
}

let cached: { at: number; value: ClaudeReadiness } | null = null;

/** Checks that Claude Code is installed and signed in with a subscription. Cached for 30 seconds (each route bundle keeps its own copy). */
export async function checkClaude(force = false): Promise<ClaudeReadiness> {
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.value;
  const value = await (async (): Promise<ClaudeReadiness> => {
    const cli = findClaude();
    if (!cli) {
      return { ok: false, message: "Claude Code isn't installed. Run Setup.cmd to install it and sign in with your Claude account." };
    }
    try {
      const res = await run(cli, ["auth", "status"], { timeoutMs: 30_000 });
      let authMethod = "none";
      try {
        authMethod = JSON.parse(res.stdout).authMethod ?? "none";
      } catch {
        /* older CLI or unexpected output */
      }
      const token = savedTokenInfo();
      if (SUBSCRIPTION_AUTH.has(authMethod)) return { ok: true, authMethod, warning: token.warning };
      if (authMethod === "none") {
        return {
          ok: false,
          authMethod,
          message: token.present
            ? 'The saved Claude connection stopped working (it expired or was revoked). Double-click "Connect Claude.cmd" in the app folder to renew it.'
            : `Claude Code isn't signed in. Double-click "Connect Claude.cmd" in the app folder once; it connects your Claude subscription for about a year.`,
        };
      }
      return {
        ok: false,
        authMethod,
        message: `Claude Code is signed in with "${authMethod}", which bills the API. Run \`claude auth logout\` then \`claude auth login\` and choose your Claude subscription account.`,
      };
    } catch (e) {
      return { ok: false, message: `Couldn't run Claude Code: ${e instanceof Error ? e.message : String(e)}` };
    }
  })();
  cached = { at: Date.now(), value };
  saveCheck(value);
  return value;
}

/**
 * The last result, for the desktop app (desktop/src/web/parts.rs): it draws the pages and shows "Research is
 * paused" from this while the research server isn't running. Status words only, never the token.
 */
function saveCheck(value: ClaudeReadiness) {
  const file = path.join(process.cwd(), ".data", "claude-check.json");
  const body = JSON.stringify({ ok: value.ok, message: value.message, warning: value.warning, checkedAt: new Date().toISOString() });
  fs.promises.mkdir(path.dirname(file), { recursive: true }).then(() => fs.promises.writeFile(file, body, "utf8")).catch(() => {});
}

interface CliResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  num_turns?: number;
  duration_ms?: number;
}

/** Pulls the outermost {...} block out of free text, for the no-schema fallback. */
function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Claude Code didn't return a JSON report");
  return JSON.parse(body.slice(start, end + 1));
}

/**
 * Runs one non-interactive Claude Code session with only WebSearch/WebFetch available
 * and returns the JSON object matching `schema`.
 */
export async function runClaudeResearch(opts: {
  system: string;
  prompt: string;
  schema: object;
  model: string;
  timeoutMs?: number;
  /** Agent turns allowed (each search or fetch is one); default 60. */
  maxTurns?: number;
  /** Which kind of run this is, so it can be cancelled (lib/cancel.ts). */
  job?: Job;
}): Promise<{ data: unknown; turns?: number; durationMs?: number }> {
  checkCancelled(opts.job);
  const ready = await checkClaude(true);
  checkCancelled(opts.job);
  if (!ready.ok) throw new Error(ready.message ?? "Claude Code isn't ready");
  const cli = findClaude()!;

  // Run from an empty folder of its own so no project CLAUDE.md, settings or MCP config is loaded,
  // and so a research run and an idea check can't overwrite each other's system prompt.
  const workDir = mkdtempSync(path.join(os.tmpdir(), "steam-trend-desk-"));
  const systemFile = path.join(workDir, "system-prompt.md");
  writeFileSync(systemFile, opts.system, "utf8");

  const schemaJson = JSON.stringify(opts.schema);
  const useSchemaFlag = !cli.shell; // cmd.exe can't safely carry the JSON schema as an argument
  const prompt = useSchemaFlag
    ? opts.prompt
    : `${opts.prompt}\n\nWhen you're done, reply with ONLY one JSON object (no prose) that matches this JSON Schema:\n${schemaJson}`;

  const args = [
    "-p",
    "--output-format", "json",
    "--model", opts.model,
    "--tools", "WebSearch,WebFetch",
    "--allowedTools", "WebSearch,WebFetch",
    "--permission-mode", "dontAsk",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--max-turns", String(opts.maxTurns ?? 60),
    "--append-system-prompt-file", systemFile,
  ];
  if (useSchemaFlag) args.push("--json-schema", schemaJson);

  const timeoutMs = opts.timeoutMs ?? 20 * 60_000;
  const res = await run(cli, args, { input: prompt, cwd: workDir, timeoutMs, job: opts.job }).finally(() => {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {}
  });
  checkCancelled(opts.job);
  if (res.timedOut) throw new Error(`Claude Code took longer than ${Math.round(timeoutMs / 60_000)} minutes and was stopped`);

  let out: CliResult;
  try {
    out = JSON.parse(res.stdout.trim().split("\n").filter(Boolean).pop() ?? "");
  } catch {
    throw new Error(`Claude Code exited (${res.code}) without a result: ${(res.stderr || res.stdout).trim().slice(0, 400)}`);
  }
  if (out.is_error || (out.subtype && out.subtype !== "success")) {
    const detail = out.result?.trim().slice(0, 400) || out.subtype || "run failed";
    if (/authenticat|oauth|unauthori[sz]ed|\b401\b|invalid.*token|token.*(expired|revoked)/i.test(detail)) {
      throw new Error(`Claude Code couldn't sign in (${detail}). Double-click "Connect Claude.cmd" in the app folder to reconnect your subscription.`);
    }
    throw new Error(`Claude Code: ${detail}`);
  }
  const data = out.structured_output ?? extractJson(out.result ?? "");
  return { data, turns: out.num_turns, durationMs: out.duration_ms };
}
