# Shows a Windows notification (toast) for Steam Trend Desk through PowerShell's built-in WinRT access.
# Used by the server (lib/notify.ts) and the desktop app (desktop/src/main.rs). Text comes in environment
# variables and is XML-escaped here, never spliced into the script:
#   STD_TITLE, STD_BODY, STD_PATH (the in-app page a click opens, e.g. "/idea?id=..."), STD_ROOT (app folder).
# It also (re)registers the app's name and icon for toasts and the steamtrenddesk: link that a click opens.
$ErrorActionPreference = 'Stop'
$id = 'SteamTrendDesk.App'
$key = "HKCU:\Software\Classes\AppUserModelId\$id"
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
Set-ItemProperty -Path $key -Name DisplayName -Value 'Steam Trend Desk'
$icon = Join-Path $env:STD_ROOT 'app\icon.png'
if (Test-Path $icon) { Set-ItemProperty -Path $key -Name IconUri -Value $icon }

# steamtrenddesk: links open the desktop app: the Rust app when it's there, else the older Electron one,
# else the browser-window launcher.
$proto = 'HKCU:\Software\Classes\steamtrenddesk'
$cmdKey = "$proto\shell\open\command"
if (-not (Test-Path $cmdKey)) { New-Item -Path $cmdKey -Force | Out-Null }
Set-Item -Path $proto -Value 'URL:Steam Trend Desk'
Set-ItemProperty -Path $proto -Name 'URL Protocol' -Value ''
$launcher = Join-Path $env:STD_ROOT 'launcher'
$rustExe = Join-Path $env:STD_ROOT 'desktop\bin\Steam Trend Desk.exe'
$electronExe = Join-Path $env:STD_ROOT 'node_modules\electron\dist\Steam Trend Desk.exe'
if (Test-Path $rustExe) {
  Set-Item -Path $cmdKey -Value ('"' + $rustExe + '" "%1"')
} elseif (Test-Path $electronExe) {
  Set-Item -Path $cmdKey -Value ('"' + $electronExe + '" "%1"')
} else {
  Set-Item -Path $cmdKey -Value ('"' + (Join-Path $env:WINDIR 'System32\wscript.exe') + '" "' + (Join-Path $launcher 'run-hidden.vbs') + '" "' + (Join-Path $launcher 'open-app.ps1') + '" "%1"')
}

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [Security.SecurityElement]::Escape($env:STD_TITLE)
$b = [Security.SecurityElement]::Escape($env:STD_BODY)
$l = [Security.SecurityElement]::Escape('steamtrenddesk://open' + $env:STD_PATH)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast activationType='protocol' launch='$l'><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
