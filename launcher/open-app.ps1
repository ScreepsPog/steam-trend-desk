# Older launcher (a browser window in app mode). Forwards to the desktop app when it is installed.
# What it does otherwise: open the app window right away, start the site behind it.
# The window shows loading.html until the server answers, then switches to the app.
# The server stops by itself once the window is closed and no research run is going.
# -Link is a steamtrenddesk: link from a notification, e.g. steamtrenddesk://open/idea?id=...
param([string]$Link = '')
. "$PSScriptRoot\common.ps1"

# The desktop app replaces this browser-window launcher once it is installed: hand over (with any link,
# which the app checks itself) so older shortcuts keep working.
$desktopExe = Ensure-DesktopLauncher
if ($desktopExe) {
  # An older shortcut got us here: point the shortcuts at the app itself from now on.
  try { $null = Set-AppShortcuts $desktopExe; Write-Log 'launcher' "Shortcuts now open $desktopExe" } catch { Write-Log 'launcher' "Couldn't update shortcuts: $($_.Exception.Message)" }
  if ($Link) { Start-Process -FilePath $desktopExe -ArgumentList "`"$($Link.Replace('"', ''))`"" -WorkingDirectory $Root }
  else { Start-Process -FilePath $desktopExe -WorkingDirectory $Root }
  return
}

# Only a plain in-app path is accepted from a link; anything else opens the report.
$startPath = '/'
if ($Link -match '^steamtrenddesk:(?://open)?(/[A-Za-z0-9/_?=&.%-]*)?/?$' -and $Matches[1]) { $startPath = $Matches[1] }

# One launcher at a time. A second click just brings the open window to the front.
$mutex = New-Object System.Threading.Mutex($false, 'Local\SteamTrendDeskLauncher')
try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) {
  $null = Show-AppWindow
  return
}

$windowOpened = $false
try {
  # Open the window first (it switches to the app by itself once the server answers).
  $browser = Find-AppBrowser
  if ($browser) {
    $loading = ([Uri](Join-Path $PSScriptRoot 'loading.html')).AbsoluteUri
    if ($startPath -ne '/') { $loading += '?to=' + [Uri]::EscapeDataString($startPath) }
    New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
    Start-Process -FilePath $browser -ArgumentList "--app=$loading", "--user-data-dir=`"$ProfileDir`"",
      '--window-size=1400,950', '--no-first-run', '--no-default-browser-check'
    $windowOpened = $true
  }

  if (-not (Test-ServerUp)) {
    Ensure-Build -Quiet
    Start-Server
  }

  if (-not $browser) {
    # No Edge/Chrome: open in the default browser and leave the server running.
    Start-Process $Url
    return
  }

  # Catch-up: if the PC was off at 6 AM, start today's research now (skips itself if the report is fresh).
  # The server refuses to run if Claude Code isn't signed in with your subscription.
  $secret = Get-EnvValue 'CRON_SECRET'
  if ($secret) {
    Start-Process -FilePath 'curl.exe' -WindowStyle Hidden -ArgumentList '-s', '-m', '1500',
      '-H', "`"Authorization: Bearer $secret`"", "`"$Url/api/research?ifOlderThanHours=20`""
  }

  # Wait for the window to open, then until it's closed.
  for ($i = 0; $i -lt 30 -and -not (Get-AppWindowProcesses); $i++) { Start-Sleep -Seconds 1 }
  while (Get-AppWindowProcesses) { Start-Sleep -Seconds 2 }

  # The window is gone, so a new click may start a fresh launcher from here on.
  $mutex.ReleaseMutex(); $owned = $false

  # Let a running research pass finish before shutting down.
  while (Test-RunActive) { Start-Sleep -Seconds 10 }
  Stop-IfIdle
} catch {
  Write-Log 'launcher' "ERROR: $($_.Exception.Message)"
  if ($windowOpened) { Close-AppWindow }
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("Steam Trend Desk couldn't start:`n`n$($_.Exception.Message)`n`nLogs: $LogDir", 'Steam Trend Desk') | Out-Null
} finally {
  if ($owned) { $mutex.ReleaseMutex() }
}
