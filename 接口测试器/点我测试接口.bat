@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -STA -File "%~dp0start.ps1"
if errorlevel 1 (
  echo.
  echo Start failed. Please send the error above to Codex.
  pause
)
