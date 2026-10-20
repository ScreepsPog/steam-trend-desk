import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";

/**
 * Shows a Windows notification (toast) through PowerShell's built-in WinRT access, so no
 * extra packages are needed. The toast is attributed to "Steam Trend Desk": its name and icon
 * are registered under HKCU\Software\Classes\AppUserModelId. Clicking it opens a
 * steamtrenddesk: link, registered under HKCU\Software\Classes\steamtrenddesk to open the
 * desktop app (electron/main.cjs; the older launcher/open-app.ps1 when it isn't installed).
 * Text is passed through environment variables and XML-escaped in PowerShell, never spliced
 * into the script. Does nothing on other platforms, and never throws.
 */

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$id = 'SteamTrendDesk.App'
$key = "HKCU:\\Software\\Classes\\AppUserModelId\\$id"
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
Set-ItemProperty -Path $key -Name DisplayName -Value 'Steam Trend Desk'
if (Test-Path $env:STD_ICON) { Set-ItemProperty -Path $key -Name IconUri -Value $env:STD_ICON }

# steamtrenddesk: links run the desktop launcher with the link as its argument.
$proto = 'HKCU:\\Software\\Classes\\steamtrenddesk'
$cmdKey = "$proto\\shell\\open\\command"
if (-not (Test-Path $cmdKey)) { New-Item -Path $cmdKey -Force | Out-Null }
Set-Item -Path $proto -Value 'URL:Steam Trend Desk'
Set-ItemProperty -Path $proto -Name 'URL Protocol' -Value ''
$launcher = Join-Path $env:STD_ROOT 'launcher'
$desktopExe = Join-Path $env:STD_ROOT 'node_modules\\electron\\dist\\Steam Trend Desk.exe'
$electron = Join-Path $env:STD_ROOT 'node_modules\\electron\\dist\\electron.exe'
if (Test-Path $desktopExe) {
  # The desktop app (same command it registers itself in electron/main.cjs).
  Set-Item -Path $cmdKey -Value ('"' + $desktopExe + '" "%1"')
} elseif (Test-Path $electron) {
  Set-Item -Path $cmdKey -Value ('"' + $electron + '" "' + $env:STD_ROOT + '" "%1"')
} else {
  Set-Item -Path $cmdKey -Value ('"' + (Join-Path $env:WINDIR 'System32\\wscript.exe') + '" "' + (Join-Path $launcher 'run-hidden.vbs') + '" "' + (Join-Path $launcher 'open-app.ps1') + '" "%1"')
}

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [Security.SecurityElement]::Escape($env:STD_TITLE)
$b = [Security.SecurityElement]::Escape($env:STD_BODY)
$l = [Security.SecurityElement]::Escape('steamtrenddesk://open' + $env:STD_PATH)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast activationType='protocol' launch='$l'><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;

/** `appPath` is the page a click opens, e.g. "/idea?id=…"; defaults to the report. */
export function notify(title: string, body: string, appPath = "/") {
  if (process.platform !== "win32") return;
  const safePath = /^\/[A-Za-z0-9/_?=&.%-]*$/.test(appPath) ? appPath : "/";
  try {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")],
      {
        windowsHide: true,
        stdio: "ignore",
        env: {
          ...process.env,
          STD_TITLE: title,
          STD_BODY: body,
          STD_PATH: safePath,
          STD_ROOT: process.cwd(),
          STD_ICON: path.join(process.cwd(), "app", "icon.png"),
        },
      },
    );
    child.on("error", (err) => console.error("[notify]", err.message));
  } catch (err) {
    console.error("[notify]", err instanceof Error ? err.message : err);
  }
}
