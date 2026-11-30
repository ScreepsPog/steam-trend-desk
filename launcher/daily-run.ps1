# Run by Windows Task Scheduler every morning (see setup.ps1).
# A report is due 24 hours after the last one started (lib/schedule.ts). While the desktop app is open it
# makes the report itself (and starts and stops the research server), so this does nothing then.
# Otherwise this starts the research server, waits for the due time when it's close (up to
# $MaxWaitMinutes), makes the report, runs what follows it, then stops the server if nothing else is
# using it. When the report isn't due for a while it does nothing: the next 6 AM run, or the desktop app
# while it's open, makes it then.
. "$PSScriptRoot\common.ps1"
$MaxWaitMinutes = 180

try {
  $secret = Get-EnvValue 'CRON_SECRET'
  if (-not $secret) { throw 'CRON_SECRET is missing from .env.local. Run Setup.cmd.' }
  $auth = @{ Authorization = "Bearer $secret" }

  if (Get-AppWindowProcesses) {
    Write-Log 'daily' 'The desktop app is open; it makes the report when it is due'
    return
  }
  if (-not (Test-ServerUp)) {
    Ensure-Build -Quiet
    Start-Server
  }
  $s = Invoke-RestMethod -Uri "$Url/api/research/status?light=1" -TimeoutSec 30
  $wait = [double]$s.nextReportInMinutes
  if ($wait -gt $MaxWaitMinutes) {
    Write-Log 'daily' "The next report isn't due for $wait min; nothing to do"
    return
  }
  if ($wait -gt 0) {
    Write-Log 'daily' "Waiting $wait min for the report to be due"
    Start-Sleep -Seconds ([int]($wait * 60) + 15)
  }

  if (Get-AppWindowProcesses) {
    Write-Log 'daily' 'The desktop app was opened meanwhile; it makes the report'
    return
  }
  # The server may have been stopped while waiting.
  if (-not (Test-ServerUp)) { Start-Server }
  Write-Log 'daily' 'Starting the daily report'
  $res = Invoke-RestMethod -Uri "$Url/api/research?ifDue=1" -Headers $auth -TimeoutSec 1560
  Write-Log 'daily' ("Done: " + ($res | ConvertTo-Json -Compress))
  # The desktop app may have started it first: wait for that run, so what follows has today's report.
  while (Test-RunActive) { Start-Sleep -Seconds 15 }

  # What follows the daily report (idea of the day, the weekly review once all 7 daily reports are in,
  # the ideas of the week); this waits for it all to finish so the server isn't stopped under it.
  $week = Invoke-RestMethod -Uri "$Url/api/weekly?run=1" -Headers $auth -TimeoutSec 3600
  Write-Log 'daily' ("Weekly: " + ($week | ConvertTo-Json -Compress))
} catch {
  Write-Log 'daily' "ERROR: $($_.Exception.Message)"
} finally {
  Stop-IfIdle
}
