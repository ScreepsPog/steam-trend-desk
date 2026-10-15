# One-time: connects the app to your Claude subscription with a long-lived token, so the
# 6 AM run never needs you to sign in again (the token lasts about a year).
#
# 1. Runs `claude setup-token` (opens your browser once; prints a token).
# 2. You paste the token into a hidden prompt.
# 3. It is saved encrypted with Windows DPAPI for your user account only, outside the
#    project folder, at %LOCALAPPDATA%\SteamTrendDesk\claude-token.dat.
# The app decrypts it only when it starts Claude Code for research, and passes it to that
# process alone; your other Claude apps keep their normal sign-in.
$ErrorActionPreference = 'Stop'

$dir = Join-Path $env:LOCALAPPDATA 'SteamTrendDesk'
$file = Join-Path $dir 'claude-token.dat'
$meta = Join-Path $dir 'claude-token.json'

$claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
if (-not (Test-Path $claude)) {
  $cmd = Get-Command claude -ErrorAction SilentlyContinue
  if ($cmd) { $claude = $cmd.Source } else { throw 'Claude Code is not installed. Run Setup.cmd first.' }
}

Write-Host ''
Write-Host 'Connect Steam Trend Desk to your Claude subscription' -ForegroundColor Cyan
Write-Host '----------------------------------------------------'
Write-Host 'Step 1: your browser opens. Sign in with the Claude account that has your subscription.'
Write-Host '        When it finishes, a long token starting with sk-ant-oat appears below. Copy it.'
Write-Host ''
& $claude setup-token
Write-Host ''
Write-Host 'Step 2: paste the token here (right-click or Ctrl+V), then press Enter.' -ForegroundColor Cyan
Write-Host '        Nothing shows while you paste; that is normal.'
$secure = Read-Host 'Token' -AsSecureString

# Check the shape without ever printing it.
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$plain = $plain.Trim()
if (-not ($plain -match '^sk-ant-oat[0-9A-Za-z_-]{20,}$')) {
  $plain = $null
  throw 'That does not look like a token from claude setup-token (it should start with sk-ant-oat). Run Connect Claude.cmd again.'
}

# Confirm it signs in to a subscription before saving.
$env:CLAUDE_CODE_OAUTH_TOKEN = $plain
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
$status = & $claude auth status 2>$null | Out-String
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
$method = ''
try { $method = ($status | ConvertFrom-Json).authMethod } catch {}
if ($method -ne 'oauth_token' -and $method -ne 'claude.ai') {
  $plain = $null
  throw "Claude Code didn't accept that token (sign-in method: '$method'). Run Connect Claude.cmd again."
}

New-Item -ItemType Directory -Force -Path $dir | Out-Null
(ConvertTo-SecureString $plain -AsPlainText -Force) | ConvertFrom-SecureString | Set-Content -Path $file -Encoding ASCII
$plain = $null
@{ savedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -Path $meta -Encoding ASCII

Write-Host ''
Write-Host 'Connected. The app will use this token for research from now on.' -ForegroundColor Green
Write-Host 'It lasts about a year; the app warns you a month before it runs out.'
