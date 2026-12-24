@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to start Plateora.
  pause
  exit /b 1
)
set "PLATEORA_DB_PATH=%~dp0data\plateora.sqlite"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-local-master-port.ps1"
if errorlevel 10 (
  start "" "http://127.0.0.1:4178/"
  exit /b 0
)
if errorlevel 1 (
  pause
  exit /b 1
)
echo Starting Plateora at http://127.0.0.1:4178/
node scripts/start-local-master.mjs
if errorlevel 1 pause
