# Run by Windows Task Scheduler every morning (see setup.ps1).
# Starts the server if needed, runs one research pass, then stops the server if nothing else is using it.
. "$PSScriptRoot\common.ps1"

try {
  $secret = Get-EnvValue 'CRON_SECRET'
  if (-not $secret) { throw 'CRON_SECRET is missing from .env.local. Run Setup.cmd.' }

  if (-not (Test-ServerUp)) {
    Ensure-Build -Quiet
    Start-Server
  }
  Write-Log 'daily' 'Starting daily research'
  $res = Invoke-RestMethod -Uri "$Url/api/research" -Headers @{ Authorization = "Bearer $secret" } -TimeoutSec 1500
  Write-Log 'daily' ("Done: " + ($res | ConvertTo-Json -Compress))

  # A week with all 7 daily reports gets its review right after the daily one; this waits for it to finish.
  $week = Invoke-RestMethod -Uri "$Url/api/weekly?run=1" -Headers @{ Authorization = "Bearer $secret" } -TimeoutSec 1200
  Write-Log 'daily' ("Weekly: " + ($week | ConvertTo-Json -Compress))
} catch {
  Write-Log 'daily' "ERROR: $($_.Exception.Message)"
} finally {
  Stop-IfIdle
}
