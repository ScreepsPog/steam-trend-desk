# Finishes an update that changes the app's packages (package.json / package-lock.json).
# The desktop app starts this and quits, because npm can't replace a running Electron.
# Shown in its own console window; it closes and reopens the app when it's done.
param([int]$WaitPid = 0)
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Continue'
$Host.UI.RawUI.WindowTitle = 'Steam Trend Desk - updating'
Write-Host 'Updating Steam Trend Desk. This window closes by itself and reopens the app when it is done.' -ForegroundColor Cyan

function Fail([string]$Message) {
  Write-Log 'launcher' "Update failed: $Message"
  Save-UpdateState ([ordered]@{ checkedAt = (Get-Date).ToUniversalTime().ToString('o'); status = 'failed'; message = $Message; head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out; changes = @() })
  Write-Host "`n$Message" -ForegroundColor Yellow
  Write-Host "Logs: $LogDir"
  Read-Host 'Press Enter to close'
  exit 1
}

if ($WaitPid) { Wait-Process -Id $WaitPid -Timeout 60 -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1

$branch = Get-UpdateBranch
$before = (Invoke-Git @('rev-parse', 'HEAD')).Out
Write-Host "`nGetting the latest version from GitHub..."
$merge = Invoke-Git @('merge', '--ff-only', '--quiet', "origin/$branch")
if ($merge.Code -ne 0) { Fail "This copy has changes that aren't on GitHub, so it can't update by itself: $($merge.Out)" }
$changes = @((Invoke-Git @('log', '--format=%s', '-n', '20', "$before..HEAD")).Out -split "`r?`n" | Where-Object { $_ })

Push-Location $Root
try {
  Write-Host "`nInstalling packages (a minute or two)..."
  & npm.cmd ci --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { Fail 'Installing packages failed. Run Setup.cmd to repair the app.' }
  Write-Host "`nBuilding..."
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { Fail 'The build failed. Run Setup.cmd to see the error.' }
} finally { Pop-Location }

$head = (Invoke-Git @('rev-parse', '--short', 'HEAD')).Out
$now = (Get-Date).ToUniversalTime().ToString('o')
Save-UpdateState ([ordered]@{ checkedAt = $now; status = 'updated'; message = "Updated to $head."; head = $head; updatedAt = $now; changes = $changes })
Write-Log 'launcher' "Updated to $head (packages reinstalled)"

# npm ci replaced the Electron folder: make Steam Trend Desk.exe again, then reopen the app.
$desktopExe = Ensure-DesktopLauncher
if ($desktopExe) { Start-Process -FilePath $desktopExe -WorkingDirectory $Root }
