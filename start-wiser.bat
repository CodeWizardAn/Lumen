@echo off
title Wiser Launcher
cd /d "%~dp0"
echo =======================================
echo          Starting Wiser
echo =======================================
echo.
echo [1/2] Preparing port 8787 and starting local AI backend server...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8787 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
start "Wiser Backend Server" cmd /k "cd /d "%~dp0server" && npm run dev"

echo Waiting for backend server on http://127.0.0.1:8787 to be ready...
:wait_server
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8787/' -TimeoutSec 1 -UseBasicParsing; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if errorlevel 1 (
  timeout /t 1 /nobreak >nul
  goto wait_server
)

echo Backend server is ready!
echo [2/2] Starting Wiser desktop application...
npm run dev
