@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-player.ps1"
if errorlevel 1 (
  echo.
  echo Start failed. Please send the error above to Codex.
  pause
)
