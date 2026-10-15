@echo off
title Steam Trend Desk - setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\setup.ps1"
if errorlevel 1 (
  echo.
  echo Setup did not finish. Read the message above, fix it, and run Setup.cmd again.
)
echo.
pause
