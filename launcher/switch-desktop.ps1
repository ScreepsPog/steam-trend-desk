# Run once by the old Electron app (electron/main.cjs) when the Rust desktop app is installed: points the
# Desktop and Start-menu shortcuts at it. The Electron app then opens it and closes for good.
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Continue'
$exe = Ensure-DesktopLauncher
if ($exe -and $exe -eq $RustApp) {
  $null = Set-AppShortcuts $exe
  Write-Log 'launcher' "Switched the shortcuts to the Rust desktop app: $exe"
} else {
  Write-Log 'launcher' 'Kept the Electron desktop app (the Rust app or WebView2 is missing)'
  exit 1
}
