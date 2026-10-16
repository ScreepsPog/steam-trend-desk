# Shared settings and helpers for the Windows launcher scripts.
# Dot-source it:  . "$PSScriptRoot\common.ps1"

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Port = 3777
$Url = "http://localhost:$Port"
$DataDir = Join-Path $Root '.data'
$LogDir = Join-Path $DataDir 'logs'
# The app window gets its own browser profile so we can tell when it is closed.
$ProfileDir = Join-Path $env:LOCALAPPDATA 'SteamTrendDesk\window-profile'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-Log([string]$Name, [string]$Message) {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Message
  Add-Content -Path (Join-Path $LogDir "$Name.log") -Value $line
}

function Get-EnvValue([string]$Key) {
  $file = Join-Path $Root '.env.local'
  if (-not (Test-Path $file)) { return $null }
  foreach ($line in Get-Content $file) {
    if ($line -match "^\s*$Key\s*=\s*(.*)\s*$") { return $Matches[1].Trim('"', "'", ' ') }
  }
  return $null
}

function Get-ServerPid {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return $conn.OwningProcess } else { return $null }
}

# A plain TCP connect: an HTTP request to a closed localhost port can take seconds on Windows.
function Test-ServerUp {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $attempt = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if (-not $attempt.AsyncWaitHandle.WaitOne(300)) { return $false }
    $client.EndConnect($attempt)
    return $true
  } catch { return $false } finally { $client.Close() }
}

# True when the source is newer than the last production build (e.g. after Claude Code edited it).
function Test-BuildStale {
  $buildId = Join-Path $Root '.next\BUILD_ID'
  if (-not (Test-Path $buildId)) { return $true }
  $built = (Get-Item $buildId).LastWriteTimeUtc
  $paths = 'app', 'components', 'lib', 'data', 'package.json', 'next.config.ts', 'tsconfig.json' |
    ForEach-Object { Join-Path $Root $_ } | Where-Object { Test-Path $_ }
  $newest = Get-ChildItem -Path $paths -Recurse -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  return ($newest -and $newest.LastWriteTimeUtc -gt $built)
}

# Installs packages and builds in a visible console window when needed.
function Ensure-Build([switch]$Quiet) {
  $needInstall = -not (Test-Path (Join-Path $Root 'node_modules\next'))
  $needBuild = Test-BuildStale
  if (-not ($needInstall -or $needBuild)) { return }
  $steps = @()
  if ($needInstall) { $steps += 'npm install' }
  $steps += 'npm run build'
  $cmd = "title Steam Trend Desk - preparing && cd /d `"$Root`" && echo Getting Steam Trend Desk ready (this takes a minute)... && " + ($steps -join ' && ')
  $style = if ($Quiet) { 'Hidden' } else { 'Normal' }
  Write-Log 'launcher' "Running: $($steps -join ', ')"
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $cmd -WindowStyle $style -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Build failed (exit $($p.ExitCode)). Run Setup.cmd to see the error." }
}

function Start-Server {
  if (Test-ServerUp) { return }
  $next = Join-Path $Root 'node_modules\next\dist\bin\next'
  Write-Log 'launcher' "Starting server on port $Port"
  Start-Process -FilePath 'node' -ArgumentList "`"$next`"", 'start', '-p', $Port `
    -WorkingDirectory $Root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $LogDir 'server.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'server.err.log') | Out-Null
  for ($i = 0; $i -lt 150; $i++) {
    Start-Sleep -Milliseconds 200
    if (Test-ServerUp) { return }
  }
  throw "The server didn't start. See $LogDir\server.err.log"
}

function Get-AppWindowProcesses {
  $needle = $ProfileDir.ToLower()
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($needle) }
}

# Brings an already-open app window to the front. Returns $false if there isn't one.
function Show-AppWindow {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($p in (Get-AppWindowProcesses | Where-Object { $_.CommandLine -notmatch '--type=' })) {
    if ($shell.AppActivate([int]$p.ProcessId)) { return $true }
  }
  return $false
}

function Close-AppWindow {
  Get-AppWindowProcesses | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Test-RunActive {
  try {
    $s = Invoke-RestMethod -Uri "$Url/api/research/status" -TimeoutSec 5
    return ($s.state -eq 'running')
  } catch { return $false }
}

# Stops the server only when no app window is open and no research run is in progress.
function Stop-IfIdle {
  if (Get-AppWindowProcesses) { return }
  if (Test-RunActive) { return }
  $serverPid = Get-ServerPid
  if ($serverPid) {
    Write-Log 'launcher' "Stopping idle server (pid $serverPid)"
    & taskkill.exe /PID $serverPid /T /F | Out-Null
  }
}

function Find-AppBrowser {
  foreach ($exe in 'msedge.exe', 'chrome.exe') {
    $key = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exe"
    foreach ($hive in $key, $key.Replace('HKLM:', 'HKCU:')) {
      $path = (Get-ItemProperty -Path $hive -ErrorAction SilentlyContinue).'(default)'
      if ($path -and (Test-Path $path)) { return $path }
    }
  }
  foreach ($path in "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
                    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
                    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") {
    if (Test-Path $path) { return $path }
  }
  return $null
}

# ---- Automatic updates from GitHub ---------------------------------------------
# On launch the app pulls the latest version (fast-forward only) before the "rebuild if stale" check,
# so a merged change on GitHub shows up the next time the shortcut is opened. Setup.cmd connects the
# folder once. Turn it off with AUTO_UPDATE=0 in .env.local.
$RepoUrl = 'https://github.com/ScreepsPog/steam-trend-desk.git'
$UpdateFile = Join-Path $DataDir 'update.json'

function Get-UpdateRepo { $u = Get-EnvValue 'UPDATE_REPO'; if ($u) { return $u } else { return $RepoUrl } }
function Get-UpdateBranch { $b = Get-EnvValue 'UPDATE_BRANCH'; if ($b) { return $b } else { return 'main' } }

# Runs git in the project folder without ever prompting (a hidden launcher can't answer).
# Returns @{ Code; Out } with stdout+stderr as one string.
function Invoke-Git([string[]]$GitArgs) {
  $ErrorActionPreference = 'Continue'
  $env:GIT_TERMINAL_PROMPT = '0'
  $env:GCM_INTERACTIVE = 'never'
  $all = @('-C', $Root, '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=20') + $GitArgs
  $out = & git @all 2>&1 | ForEach-Object { "$_" }
  return @{ Code = $LASTEXITCODE; Out = (($out | Out-String).Trim()) }
}

function Save-UpdateState($State) {
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  $json = $State | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($UpdateFile, $json, (New-Object System.Text.UTF8Encoding $false))
}

# Pulls the latest version. Never overwrites local edits and never fails the launch:
# whatever happens is logged and saved to .data\update.json for the app's footer.
function Update-FromGit {
  $state = [ordered]@{ checkedAt = (Get-Date).ToUniversalTime().ToString('o'); status = 'skipped'; message = ''; head = ''; changes = @() }
  try {
    if ((Get-EnvValue 'AUTO_UPDATE') -eq '0') { $state.message = 'Automatic updates are off (AUTO_UPDATE=0).'; return }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { $state.message = 'Git is not installed. Run Setup.cmd to turn on automatic updates.'; return }
    if (-not (Test-Path (Join-Path $Root '.git'))) { $state.message = 'This folder is not connected to GitHub yet. Run Setup.cmd to turn on automatic updates.'; return }

    $state.head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out
    $dirty = Invoke-Git @('status', '--porcelain', '--untracked-files=no')
    if ($dirty.Out) {
      $state.message = 'Files in the app folder were changed on this PC, so the update was skipped to keep those edits. Commit or undo them to get updates again.'
      return
    }
    $branch = Get-UpdateBranch
    $fetch = Invoke-Git @('fetch', '--quiet', 'origin', $branch)
    if ($fetch.Code -ne 0) { $state.status = 'failed'; $state.message = "Couldn't reach GitHub: $($fetch.Out)"; return }

    $behind = (Invoke-Git @('rev-list', '--count', "HEAD..origin/$branch")).Out
    if ($behind -eq '0') { $state.status = 'current'; $state.message = 'Up to date.'; return }

    $before = (Invoke-Git @('rev-parse', 'HEAD')).Out
    $merge = Invoke-Git @('merge', '--ff-only', '--quiet', "origin/$branch")
    if ($merge.Code -ne 0) {
      $state.status = 'failed'
      $state.message = "This copy has commits that aren't on GitHub, so it can't update by itself: $($merge.Out)"
      return
    }
    $changed = (Invoke-Git @('diff', '--name-only', $before, 'HEAD')).Out -split "`r?`n"
    $state.changes = @((Invoke-Git @('log', '--format=%s', '-n', '12', "$before..HEAD")).Out -split "`r?`n" | Where-Object { $_ })
    $state.head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out
    $state.status = 'updated'
    $state.updatedAt = $state.checkedAt
    $state.message = "Updated to the latest version ($behind new change$(if ($behind -ne '1') { 's' }))."

    # New or changed packages: reinstall before the build check rebuilds the site.
    if ($changed -contains 'package-lock.json' -or $changed -contains 'package.json') {
      Write-Log 'launcher' 'Packages changed; running npm ci'
      $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "cd /d `"$Root`" && npm ci --no-fund --no-audit" -WindowStyle Hidden -Wait -PassThru
      if ($p.ExitCode -ne 0) { throw "npm ci failed after the update (exit $($p.ExitCode))" }
    }
  } catch {
    $state.status = 'failed'
    $state.message = $_.Exception.Message
  } finally {
    # Keep the last successful update's time and list, so the footer can still say when it was.
    if ($state.status -ne 'updated' -and (Test-Path $UpdateFile)) {
      try {
        $prev = Get-Content $UpdateFile -Raw | ConvertFrom-Json
        if ($prev.updatedAt) { $state.updatedAt = $prev.updatedAt; $state.changes = @($prev.changes | Where-Object { $_ }) }
      } catch {}
    }
    Save-UpdateState $state
    Write-Log 'launcher' "Update check: $($state.status). $($state.message)"
  }
}
