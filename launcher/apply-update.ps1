# Finishes an update that changes the app's packages (package.json / package-lock.json).
# The desktop app opens this in its own console window and quits, because npm can't replace a running
# Electron. Update.cmd runs it too (by hand, any time). It closes the app if it's still open, gets the
# latest version from GitHub, reinstalls the packages, builds, and reopens the app.
# Everything it prints is also saved to .data\logs\update.log.
param([int]$WaitPid = 0)
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Continue'
try { $Host.UI.RawUI.WindowTitle = 'Steam Trend Desk - updating' } catch {}
try { Start-Transcript -Path (Join-Path $LogDir 'update.log') -Force | Out-Null } catch {}
Write-Log 'launcher' "Update window started (pid $PID)"

# The app leaves this file when it hands the update over; while this window runs it holds our pid, so a
# launch in the meantime knows to wait. It's removed when the update succeeds or fails (with a message).
$Handoff = Join-Path $DataDir 'update-handoff.json'
$marker = [pscustomobject]@{ at = (Get-Date).ToUniversalTime().ToString('o') }
if (Test-Path $Handoff) { try { $marker = Get-Content $Handoff -Raw | ConvertFrom-Json } catch {} }
$marker | Add-Member -NotePropertyName pid -NotePropertyValue $PID -Force
[System.IO.File]::WriteAllText($Handoff, ($marker | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))

Write-Host 'Updating Steam Trend Desk. This window closes by itself and reopens the app when it is done.' -ForegroundColor Cyan

function Open-App {
  $exe = Ensure-DesktopLauncher
  if ($exe) { Start-Process -FilePath $exe -WorkingDirectory $Root }
}

function Finish {
  Remove-Item -LiteralPath $Handoff -Force -ErrorAction SilentlyContinue
  try { Stop-Transcript | Out-Null } catch {}
}

# -Reopen when the installed app is still intact (nothing was reinstalled yet), so it opens again as it was.
function Fail([string]$Message, [switch]$Reopen) {
  Write-Log 'launcher' "Update failed: $Message"
  Save-UpdateState ([ordered]@{ checkedAt = (Get-Date).ToUniversalTime().ToString('o'); status = 'failed'; message = $Message; head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out; changes = @() })
  Write-Host "`n$Message" -ForegroundColor Yellow
  Write-Host "The full log is in $(Join-Path $LogDir 'update.log')"
  Finish
  Read-Host 'Press Enter to close'
  if ($Reopen) { Open-App }
  exit 1
}

# Runs npm or git with its output shown here and kept in the log. Returns the exit code.
function Invoke-Logged([string]$Exe, [string[]]$StepArgs) {
  & $Exe @StepArgs 2>&1 | ForEach-Object { "$_" } | Out-Host
  return $LASTEXITCODE
}

# Every process running from the installed desktop app (Electron or the Rust app, with helper processes), and
# node processes running from this folder (the app's server or a build): npm can't replace files they hold open.
function Get-BlockingProcesses {
  $dist = (Join-Path $Root 'node_modules\electron\dist').ToLower()
  $rustBin = (Join-Path $Root 'desktop\bin').ToLower()
  $rootLower = $Root.ToLower()
  try {
    @(Get-CimInstance Win32_Process -Filter "Name='electron.exe' OR Name='$LauncherName' OR Name='node.exe'" -ErrorAction Stop |
      Where-Object {
        ($_.ExecutablePath -and ($_.ExecutablePath.ToLower().StartsWith($dist) -or $_.ExecutablePath.ToLower().StartsWith($rustBin))) -or
        ($_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine.ToLower().Contains($rootLower))
      })
  } catch { @() }
}

# 1. Wait for the app to close (it quits right after starting this window).
if ($WaitPid) {
  Write-Host "`nWaiting for the app to close..."
  Wait-Process -Id $WaitPid -Timeout 60 -ErrorAction SilentlyContinue
}
for ($i = 0; $i -lt 20 -and (Get-BlockingProcesses); $i++) { Start-Sleep -Seconds 1 }
$left = @(Get-BlockingProcesses)
if ($left.Count) {
  Write-Host "Closing what's still running from the app ($($left.Count) process(es))..."
  foreach ($p in $left) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
$serverPid = Get-ServerPid
if ($serverPid) { & taskkill.exe /PID $serverPid /T /F | Out-Null }

# 2. Get the latest version.
$branch = Get-UpdateBranch
$before = (Invoke-Git @('rev-parse', 'HEAD')).Out
Write-Host "`nGetting the latest version from GitHub..."
$fetch = Invoke-Git @('fetch', '--quiet', 'origin', $branch)
if ($fetch.Code -ne 0) { Write-Host "Couldn't reach GitHub ($($fetch.Out)); using the version the app already downloaded." -ForegroundColor Yellow }
$merge = Invoke-Git @('merge', '--ff-only', '--quiet', "origin/$branch")
if ($merge.Code -ne 0) { Fail "This copy has changes that aren't on GitHub, so it can't update by itself: $($merge.Out)" -Reopen }
$changes = @((Invoke-Git @('log', '--format=%s', '-n', '20', "$before..HEAD")).Out -split "`r?`n" | Where-Object { $_ })
Write-Host "Now at $((Invoke-Git @('log', '-1', '--format=%h %s')).Out)"

# 3. Reinstall the packages (one retry: antivirus or a closing process can hold a file for a moment) and build.
# No try/finally here: an error inside one would skip the remaining steps and still end in "Updated".
Set-Location $Root
Write-Host "`nInstalling packages (a minute or two)..."
$code = Invoke-Logged 'npm.cmd' @('ci', '--no-fund', '--no-audit')
if ($code -ne 0) {
  Write-Host "`nThat didn't finish (exit $code). Trying once more in 10 seconds..." -ForegroundColor Yellow
  Start-Sleep -Seconds 10
  foreach ($p in @(Get-BlockingProcesses)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  $code = Invoke-Logged 'npm.cmd' @('ci', '--no-fund', '--no-audit')
}
if ($code -ne 0) { Fail 'Installing packages failed (see the messages above). Run Setup.cmd to repair the app.' }
# Electron's own download sometimes fails quietly during npm ci; try it once more.
if (-not (Get-ElectronPath) -and (Test-Path 'node_modules\electron\install.js')) {
  Write-Host 'Downloading the desktop app (Electron) again...'
  Invoke-Logged 'node.exe' @('node_modules\electron\install.js') | Out-Null
}
Write-Host "`nBuilding..."
$code = Invoke-Logged 'npm.cmd' @('run', 'build')
if ($code -ne 0) { Fail 'The build failed (see the messages above). Run Setup.cmd to see the error.' -Reopen }

$head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out
$now = (Get-Date).ToUniversalTime().ToString('o')
Save-UpdateState ([ordered]@{ checkedAt = $now; status = 'updated'; message = "Updated to $head."; head = $head; updatedAt = $now; changes = $changes })
Write-Log 'launcher' "Updated to $head (packages reinstalled)"
Write-Host "`nUpdated to $head. Reopening the app..." -ForegroundColor Green

# 4. npm ci replaced the Electron folder: make Steam Trend Desk.exe again, then reopen the app.
Finish
Open-App
