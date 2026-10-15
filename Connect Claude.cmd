@echo off
title Steam Trend Desk - connect Claude
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\connect-claude.ps1"
if errorlevel 1 (
  echo.
  echo Not connected. Read the message above and run Connect Claude.cmd again.
)
echo.
pause
