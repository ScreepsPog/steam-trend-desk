# One-time setup: installs Claude Code (signed in with your Claude subscription),
# installs packages, builds the site, creates the desktop shortcut and schedules
# the daily 6 AM research run. No API key is used, so nothing is billed to the API.
# Safe to run again at any time (e.g. after moving the folder).
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Stop'

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }

# 1. Node.js -------------------------------------------------------------------
Step 'Checking Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
$ok = $false
if ($node) {
  $v = [version]((& node -v).TrimStart('v'))
  $ok = $v -ge [version]'20.9.0'
  Write-Host "Found Node $v"
}
if (-not $ok) {
  Write-Host 'Node.js 20.9 or newer is required.' -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    if ((Read-Host 'Install Node.js LTS now with winget? (Y/n)') -notmatch '^[nN]') {
      winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js LTS from https://nodejs.org, then run Setup.cmd again.'
  }
}

# 2. Claude Code, signed in with your Claude subscription ------------------------
Step 'Checking Claude Code (research runs on your Claude subscription, not the API)'
function Find-Claude {
  $native = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
  if (Test-Path $native) { return $native }
  $cmd = Get-Command claude -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { return $cmd.Source }
  return $null
}
$claude = Find-Claude
if (-not $claude) {
  Write-Host 'Claude Code is not installed.' -ForegroundColor Yellow
  if ((Read-Host 'Install it now with the official installer (irm https://claude.ai/install.ps1 | iex)? (Y/n)') -notmatch '^[nN]') {
    Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $claude = Find-Claude
  }
  if (-not $claude) { throw 'Install Claude Code (https://code.claude.com/docs/en/setup), then run Setup.cmd again.' }
}
Write-Host "Found Claude Code: $claude"

function Get-ClaudeAuthMethod {
  # Check the way the app does: with API credentials removed from the environment.
  $ErrorActionPreference = 'Continue'
  $saved = $env:ANTHROPIC_API_KEY; $savedTok = $env:ANTHROPIC_AUTH_TOKEN
  $env:ANTHROPIC_API_KEY = $null; $env:ANTHROPIC_AUTH_TOKEN = $null
  try {
    $json = & $claude auth status 2>$null | Out-String
    try { return ($json | ConvertFrom-Json).authMethod } catch { return 'none' }
  } finally { $env:ANTHROPIC_API_KEY = $saved; $env:ANTHROPIC_AUTH_TOKEN = $savedTok }
}
$auth = Get-ClaudeAuthMethod
if ($auth -ne 'claude.ai' -and $auth -ne 'oauth_token') {
  if ($auth -and $auth -ne 'none') {
    Write-Host "Claude Code is signed in with '$auth', which bills the API. Signing out so you can sign in with your Claude account." -ForegroundColor Yellow
    & $claude auth logout | Out-Null
  }
  Write-Host 'A browser window will open. Sign in with the Claude account that has your Pro or Max subscription.'
  $saved = $env:ANTHROPIC_API_KEY; $env:ANTHROPIC_API_KEY = $null
  & $claude auth login
  $env:ANTHROPIC_API_KEY = $saved
  $auth = Get-ClaudeAuthMethod
}
if ($auth -eq 'claude.ai' -or $auth -eq 'oauth_token') {
  Write-Host 'Claude Code is signed in with your Claude subscription.' -ForegroundColor Green
} else {
  Write-Host 'Claude Code is not signed in with a subscription yet. Research stays paused until you run "claude auth login".' -ForegroundColor Yellow
}
$tokenFile = Join-Path $env:LOCALAPPDATA 'SteamTrendDesk\claude-token.dat'
if (-not (Test-Path $tokenFile)) {
  Write-Host 'Recommended: double-click "Connect Claude.cmd" once. It saves a long-lived subscription token (about a year), so the 6 AM run never needs you to sign in again.' -ForegroundColor Yellow
}
if ([Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY', 'User') -or [Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY', 'Machine')) {
  Write-Host 'Note: an ANTHROPIC_API_KEY environment variable is set on this PC. This app ignores it, but Claude Code in a terminal may use it (and bill the API).' -ForegroundColor Yellow
}

# 3. Settings (.env.local) -----------------------------------------------------
Step 'Settings'
$envFile = Join-Path $Root '.env.local'
if (-not (Test-Path $envFile)) { New-Item -ItemType File -Path $envFile | Out-Null }
$lines = New-Object System.Collections.Generic.List[string]
foreach ($l in @(Get-Content $envFile)) { if ($null -ne $l) { $lines.Add($l) } }

if (-not (Get-EnvValue 'CRON_SECRET')) {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $lines.Add('CRON_SECRET=' + ([Convert]::ToBase64String($bytes) -replace '[+/=]', ''))
}
if (-not (Get-EnvValue 'RESEARCH_MODEL')) { $lines.Add('RESEARCH_MODEL=sonnet') }
if (-not (Get-EnvValue 'UPDATE_COOLDOWN_MINUTES')) { $lines.Add('UPDATE_COOLDOWN_MINUTES=10') }
# WriteAllLines writes UTF-8 without a BOM (a BOM would break the first key).
[System.IO.File]::WriteAllLines($envFile, $lines)
Write-Host "Saved $envFile"

# Claude Code project settings (shipped here because .claude\ can't be written remotely).
$claudeDir = Join-Path $Root '.claude'
$claudeSettings = Join-Path $claudeDir 'settings.json'
if (-not (Test-Path $claudeSettings)) {
  New-Item -ItemType Directory -Force -Path $claudeDir | Out-Null
  Copy-Item (Join-Path $PSScriptRoot 'claude-settings.json') $claudeSettings
  Write-Host 'Added Claude Code settings (.claude\settings.json)'
}

# 4. Automatic updates from GitHub ---------------------------------------------
# Connects this folder to the GitHub repo once, so the desktop app can offer updates
# (desktop/src/updater.rs). Files that differ from GitHub are backed up first.
Step 'Automatic updates from GitHub'
function Connect-GitHub {
  $ErrorActionPreference = 'Continue'
  if ((Get-EnvValue 'AUTO_UPDATE') -eq '0') { Write-Host 'Automatic updates are off (AUTO_UPDATE=0 in .env.local).'; return }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host 'Git is needed for automatic updates.' -ForegroundColor Yellow
    if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Read-Host 'Install Git for Windows now with winget? (Y/n)') -notmatch '^[nN]') {
      winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Host 'Skipped: install Git from https://git-scm.com and run Setup.cmd again to turn on updates.' -ForegroundColor Yellow; return }
  }
  $repo = Get-UpdateRepo
  $branch = Get-UpdateBranch
  if (Test-Path (Join-Path $Root '.git')) {
    $remote = (& git -C $Root remote get-url origin 2>$null | Out-String).Trim()
    Write-Host "Already connected to $remote. The app tells you when '$branch' has an update." -ForegroundColor Green
    # Run one fetch here, where a sign-in window can appear if the repo is private, so later updates work silently.
    & git -C $Root fetch --quiet origin $branch
    if ($LASTEXITCODE -ne 0) { Write-Host "Couldn't fetch from GitHub. Updates will retry each launch." -ForegroundColor Yellow }
    return
  }
  if ((Read-Host "Connect this folder to $repo so the app can tell you about updates? (Y/n)") -match '^[nN]') { return }

  & git -C $Root init --quiet
  & git -C $Root remote add origin $repo
  Write-Host 'Fetching from GitHub (a sign-in window may open if the repo is private)...'
  & git -C $Root fetch --quiet origin $branch
  if ($LASTEXITCODE -ne 0) {
    Remove-Item -Recurse -Force (Join-Path $Root '.git')
    Write-Host "Couldn't fetch $repo. Nothing was changed; run Setup.cmd again to retry." -ForegroundColor Yellow
    return
  }

  # Back up any local file that differs from the GitHub version before switching to it.
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = Join-Path $DataDir "pre-update-backup\$stamp"
  $saved = 0
  foreach ($line in (& git -C $Root -c core.quotePath=false ls-tree -r "origin/$branch")) {
    if ($line -notmatch '^\d+ blob ([0-9a-f]+)\t(.+)$') { continue }
    $hash = $Matches[1]; $rel = $Matches[2]
    $local = Join-Path $Root $rel
    if (-not (Test-Path -LiteralPath $local)) { continue }
    $localHash = (& git -C $Root hash-object -- $local | Out-String).Trim()
    if ($localHash -ne $hash) {
      $dest = Join-Path $backup $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
      Copy-Item -LiteralPath $local -Destination $dest -Force
      $saved++
    }
  }
  & git -C $Root checkout --quiet -f -B $branch "origin/$branch"
  & git -C $Root branch --quiet --set-upstream-to "origin/$branch" $branch
  if ($LASTEXITCODE -ne 0) { Write-Host "Connected, but setting the upstream branch failed." -ForegroundColor Yellow }
  if ($saved) { Write-Host "Switched to the GitHub version. $saved file(s) that differed were backed up to $backup" -ForegroundColor Yellow }
  else { Write-Host 'Connected. This folder now matches GitHub.' -ForegroundColor Green }
  Write-Host 'Your reports, idea checks and settings (.data, .env.local) are not in the repo and were left alone.'
}
Connect-GitHub

# 5. Install + build ------------------------------------------------------------
Step 'Installing packages and building (a minute or two)'
Push-Location $Root
try {
  & npm.cmd install --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
} finally { Pop-Location }
# The desktop app draws its window with Microsoft's WebView2 runtime (part of Windows 11; comes with Edge).
if (-not (Test-WebView2)) {
  Write-Host 'The desktop app needs Microsoft Edge WebView2.' -ForegroundColor Yellow
  if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Read-Host 'Install WebView2 now with winget? (Y/n)') -notmatch '^[nN]') {
    winget install --id Microsoft.EdgeWebView2Runtime -e --accept-source-agreements --accept-package-agreements
  }
}
$desktopExe = Ensure-DesktopLauncher
if ($desktopExe) { Write-Host "Desktop app ready: $desktopExe" -ForegroundColor Green }
elseif (-not (Test-Path $RustApp)) { Write-Host "The desktop app is missing from desktop\bin, so the shortcut uses the older browser window. Run Setup.cmd again once updates are connected." -ForegroundColor Yellow }
else { Write-Host "WebView2 isn't installed, so the shortcut uses the older browser window. Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and run Setup.cmd again." -ForegroundColor Yellow }

# 6. Desktop + Start menu shortcuts --------------------------------------------
Step 'Creating shortcuts'
foreach ($lnkPath in (Set-AppShortcuts $desktopExe)) { Write-Host "Created $lnkPath" }

# 7. Daily research at 6 AM ------------------------------------------------------
Step 'Scheduling the daily research run (6:00 AM)'
try {
  $action = New-ScheduledTaskAction -Execute (Join-Path $env:WINDIR 'System32\wscript.exe') `
    -Argument "`"$Root\launcher\run-hidden.vbs`" `"$Root\launcher\daily-run.ps1`"" -WorkingDirectory $Root
  $trigger = New-ScheduledTaskTrigger -Daily -At '6:00AM'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName 'Steam Trend Desk - daily research' -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Refreshes the Steam Trend Desk report every morning.' -Force | Out-Null
  Write-Host 'Scheduled. A new report comes 24 hours after the last one: at 6 AM, or while the app is open.'
} catch {
  Write-Host "Couldn't create the scheduled task: $($_.Exception.Message)" -ForegroundColor Yellow
  Write-Host 'The app still makes the daily report while it is open.'
}

Step 'All set'
Write-Host 'Double-click "Steam Trend Desk" on your desktop to open it.' -ForegroundColor Green
if ((Read-Host 'Open it now? (Y/n)') -notmatch '^[nN]') {
  if ($desktopExe) { Start-Process -FilePath $desktopExe -WorkingDirectory $Root }
  else { Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList "`"$Root\launcher\run-hidden.vbs`" `"$Root\launcher\open-app.ps1`"" }
}
