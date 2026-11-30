# Opens the desktop app (desktop\bin\Steam Trend Desk.exe). Older shortcuts and notification links
# (steamtrenddesk://open/<path>, passed as -Link) come through here; the app checks the link itself.
# The app draws its window with Microsoft's WebView2: without it (or without the app), this says how to fix it.
param([string]$Link = '')
. "$PSScriptRoot\common.ps1"

$desktopExe = Ensure-DesktopLauncher
if ($desktopExe) {
  # An older shortcut got us here: point the shortcuts at the app itself from now on.
  try { $null = Set-AppShortcuts $desktopExe; Write-Log 'launcher' "Shortcuts now open $desktopExe" } catch { Write-Log 'launcher' "Couldn't update shortcuts: $($_.Exception.Message)" }
  if ($Link) { Start-Process -FilePath $desktopExe -ArgumentList "`"$($Link.Replace('"', ''))`"" -WorkingDirectory $Root }
  else { Start-Process -FilePath $desktopExe -WorkingDirectory $Root }
  return
}

if (Test-Path $RustApp) {
  $why = "Steam Trend Desk needs Microsoft Edge WebView2, which comes with Windows 11 and with Microsoft Edge.`n`nDouble-click Setup.cmd in the app folder: it offers to install it."
} else {
  $why = "The app itself (desktop\bin\Steam Trend Desk.exe) is missing from the app folder.`n`nDouble-click Setup.cmd in the app folder to get it back."
}
Write-Log 'launcher' $why.Replace("`n", ' ')
Add-Type -AssemblyName PresentationFramework
[System.Windows.MessageBox]::Show("$why`n`nApp folder: $Root", 'Steam Trend Desk') | Out-Null
