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

# The desktop app. The Rust app (desktop/, built into desktop\bin and delivered by updates like any file) is
# preferred; the older Electron app (electron/main.cjs, installed by npm into node_modules) is the fallback
# for a PC without Microsoft's WebView2 runtime, which the Rust app draws its window with.
$LauncherName = 'Steam Trend Desk.exe'
$RustApp = Join-Path $Root 'desktop\bin\Steam Trend Desk.exe'

# WebView2 ships with Windows 11 and comes with Edge on Windows 10.
function Test-WebView2 {
  $id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  foreach ($k in "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id", "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id", "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id") {
    $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
    if ($pv -and $pv -ne '0.0.0.0') { return $true }
  }
  return $false
}

function Get-ElectronPath {
  $exe = Join-Path $Root 'node_modules\electron\dist\electron.exe'
  if (Test-Path $exe) { return $exe } else { return $null }
}

# Returns the desktop app's exe: the Rust app when it's there and WebView2 is installed; otherwise it makes
# the Electron one, "Steam Trend Desk.exe": a copy of electron.exe with the app's icon and name, plus a
# resources\app stub that points it at this folder's electron\main.cjs, so it opens the app with no script
# or arguments (npm ci replaces the dist folder, so Setup and apply-update.ps1 call this again).
# $null when neither is available (the shortcuts then use the browser-window launcher).
function Ensure-DesktopLauncher {
  $ErrorActionPreference = 'Continue'
  if ((Test-Path $RustApp) -and (Test-WebView2)) { return $RustApp }
  $dist = Join-Path $Root 'node_modules\electron\dist'
  $src = Join-Path $dist 'electron.exe'
  if (-not (Test-Path $src)) { return $null }
  $exe = Join-Path $dist $LauncherName
  if (-not (Test-Path $exe) -or (Get-Item $src).LastWriteTimeUtc -gt (Get-Item $exe).LastWriteTimeUtc) {
    Copy-Item -LiteralPath $src -Destination $exe -Force
    $rcedit = Join-Path $Root 'node_modules\rcedit\bin\rcedit-x64.exe'
    if (Test-Path $rcedit) {
      & $rcedit $exe --set-icon (Join-Path $PSScriptRoot 'app.ico') `
        --set-version-string FileDescription 'Steam Trend Desk' --set-version-string ProductName 'Steam Trend Desk' `
        --set-version-string OriginalFilename $LauncherName --set-version-string InternalName 'Steam Trend Desk' 2>&1 | Out-Null
    }
  }
  $appDir = Join-Path $dist 'resources\app'
  New-Item -ItemType Directory -Force -Path $appDir | Out-Null
  $version = '1.0.0'
  try { $version = (Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).version } catch {}
  $utf8 = New-Object System.Text.UTF8Encoding $false
  # Same "name" as the repo's package.json, so the exe and "npm run desktop" share one app profile.
  $pkg = [ordered]@{ name = 'steam-trends'; productName = 'Steam Trend Desk'; version = $version; main = 'index.cjs' } | ConvertTo-Json
  [System.IO.File]::WriteAllText((Join-Path $appDir 'package.json'), $pkg, $utf8)
  $mainJs = (Join-Path $Root 'electron\main.cjs') | ConvertTo-Json
  [System.IO.File]::WriteAllText((Join-Path $appDir 'index.cjs'), "// Written by launcher/common.ps1 Ensure-DesktopLauncher.`nrequire($mainJs);`n", $utf8)
  return $exe
}

# Windows of this app: the desktop app, or the older browser window (its own Edge/Chrome profile).
function Get-AppWindowProcesses {
  $needle = $ProfileDir.ToLower()
  $rootNeedle = $Root.ToLower()
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe' OR Name='electron.exe' OR Name='$LauncherName'" -ErrorAction SilentlyContinue |
    Where-Object {
      $desk = ($_.Name -eq 'electron.exe' -or $_.Name -eq $LauncherName)
      $_.CommandLine -and (
        (-not $desk -and $_.CommandLine.ToLower().Contains($needle)) -or
        ($desk -and $_.CommandLine.ToLower().Contains($rootNeedle) -and $_.CommandLine -notmatch '--type=')
      )
    }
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
    $s = Invoke-RestMethod -Uri "$Url/api/research/status?light=1" -TimeoutSec 5
    # A weekly review being written counts as busy too (it starts by itself after the 7th daily report).
    return ($s.state -eq 'running' -or $s.weekly -eq $true)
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

# ---- Updates from GitHub ---------------------------------------------------------
# The desktop app checks for updates itself and applies them only when asked (electron/updater.cjs);
# these helpers are shared with launcher/apply-update.ps1 and Setup.cmd. Setup.cmd connects the folder
# once. AUTO_UPDATE=0 in .env.local turns update checks off.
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

# Desktop and Start-menu shortcuts. With the desktop app they open Steam Trend Desk.exe directly;
# without it, the older browser-window launcher. Returns the shortcut paths.
function Set-AppShortcuts([string]$DesktopExe) {
  $shell = New-Object -ComObject WScript.Shell
  $targets = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Steam Trend Desk.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Steam Trend Desk.lnk')
  )
  foreach ($lnkPath in $targets) {
    $lnk = $shell.CreateShortcut($lnkPath)
    if ($DesktopExe) {
      $lnk.TargetPath = $DesktopExe
      $lnk.Arguments = ''
    } else {
      $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
      $lnk.Arguments = "`"$Root\launcher\run-hidden.vbs`" `"$Root\launcher\open-app.ps1`""
    }
    $lnk.WorkingDirectory = $Root
    $lnk.IconLocation = "$Root\launcher\app.ico,0"
    $lnk.Description = 'Steam trends for indie developers'
    $lnk.Save()
  }
  return $targets
}
