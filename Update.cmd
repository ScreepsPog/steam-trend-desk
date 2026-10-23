@echo off
title Steam Trend Desk - update
rem Installs the latest version from GitHub in this window, showing each step.
rem The app runs the same thing when an update changes its packages; use this if that ever doesn't go through.
echo This closes Steam Trend Desk if it's open, installs the latest version and reopens it.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\apply-update.ps1"
