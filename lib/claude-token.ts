import "server-only";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The long-lived subscription token saved by "Connect Claude.cmd" (`claude setup-token`),
 * stored DPAPI-encrypted for the current Windows user under %LOCALAPPDATA%\SteamTrendDesk.
 * It is decrypted only here, kept in memory, and passed to the Claude Code processes the
 * app starts as CLAUDE_CODE_OAUTH_TOKEN. It is never logged or written anywhere else.
 */

const DIR = path.join(process.env.LOCALAPPDATA ?? "", "SteamTrendDesk");
const FILE = path.join(DIR, "claude-token.dat");
const META = path.join(DIR, "claude-token.json");
/** setup-token tokens last about a year; warn a month ahead. */
const WARN_AFTER_DAYS = 335;

let cache: { at: number; token: string | null } | null = null;

const DECRYPT = `
$ErrorActionPreference = 'Stop'
$s = (Get-Content -Path $env:STD_TOKEN_FILE -Raw).Trim() | ConvertTo-SecureString
[Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)))
`;

/** The decrypted token, or null when none is saved or it can't be decrypted. Cached for 10 minutes. */
export async function getSavedToken(): Promise<string | null> {
  if (process.platform !== "win32" || !existsSync(FILE)) return null;
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.token;
  const token = await new Promise<string | null>((resolve) => {
    let out = "";
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(DECRYPT, "utf16le").toString("base64")],
      { windowsHide: true, env: { ...process.env, STD_TOKEN_FILE: FILE } },
    );
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code === 0 && /^sk-ant-oat[\w-]{20,}$/.test(out.trim()) ? out.trim() : null));
  });
  cache = { at: Date.now(), token };
  return token;
}

/** Whether a token is saved, and a warning when it is close to running out. */
export function savedTokenInfo(): { present: boolean; warning?: string } {
  if (!existsSync(FILE)) return { present: false };
  try {
    const savedAt = new Date(JSON.parse(readFileSync(META, "utf8")).savedAt).getTime();
    const days = Math.floor((Date.now() - savedAt) / 86_400_000);
    if (days >= WARN_AFTER_DAYS) {
      return { present: true, warning: `The Claude connection is ${days} days old and runs out after about a year. Double-click "Connect Claude.cmd" in the app folder to renew it.` };
    }
  } catch {}
  return { present: true };
}
