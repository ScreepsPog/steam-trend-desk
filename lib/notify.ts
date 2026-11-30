import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";

/**
 * Shows a Windows notification (toast) through launcher/toast.ps1 (PowerShell's built-in WinRT access, so
 * no extra packages), shared with the desktop app. Clicking it opens a steamtrenddesk: link, which that
 * script registers to open the desktop app. Text is passed in environment variables and XML-escaped in
 * PowerShell, never spliced into the script. Does nothing on other platforms, and never throws.
 */

/** `appPath` is the page a click opens, e.g. "/idea?id=…"; defaults to the report. */
export function notify(title: string, body: string, appPath = "/") {
  if (process.platform !== "win32") return;
  const safePath = /^\/[A-Za-z0-9/_?=&.%-]*$/.test(appPath) ? appPath : "/";
  try {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.cwd(), "launcher", "toast.ps1")],
      {
        windowsHide: true,
        stdio: "ignore",
        env: {
          ...process.env,
          STD_TITLE: title,
          STD_BODY: body,
          STD_PATH: safePath,
          STD_ROOT: process.cwd(),
        },
      },
    );
    child.on("error", (err) => console.error("[notify]", err.message));
  } catch (err) {
    console.error("[notify]", err instanceof Error ? err.message : err);
  }
}
