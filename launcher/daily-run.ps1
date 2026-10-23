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

  # What follows the daily report (idea of the day, the weekly review once all 7 daily reports are in,
  # the ideas of the week); this waits for it all to finish so the server isn't stopped under it.
  $week = Invoke-RestMethod -Uri "$Url/api/weekly?run=1" -Headers @{ Authorization = "Bearer $secret" } -TimeoutSec 3600
  Write-Log 'daily' ("Weekly: " + ($week | ConvertTo-Json -Compress))
} catch {
  Write-Log 'daily' "ERROR: $($_.Exception.Message)"
} finally {
  Stop-IfIdle
}
