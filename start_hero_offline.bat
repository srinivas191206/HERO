@echo off
setlocal enabledelayedexpansion
title HERO Offline Command Server (No Internet Required)
cd /d "%~dp0"

echo ============================================================
echo   HERO - Offline Local Command Node Launcher (Windows)
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  pause
  exit /b 1
)

if not exist "backend\dist\index.js" (
  echo [ERROR] backend\dist\index.js missing. Build backend once before offline use.
  pause
  exit /b 1
)

if not exist "frontend\out\index.html" (
  echo [ERROR] frontend\out missing. Build frontend once before offline use.
  pause
  exit /b 1
)

echo [1/3] Starting HERO Backend Node on port 5001 (0.0.0.0)...
start "HERO Backend (:5001)" cmd /k "cd /d "%~dp0backend" && node dist\index.js"

echo [2/3] Starting HERO Offline Web Portal on port 3005 (0.0.0.0)...
start "HERO Web Portal (:3005)" cmd /k "cd /d "%~dp0" && node scripts\serve-offline.js"

timeout /t 2 /nobreak >nul
echo [3/3] Opening http://127.0.0.1:3005/login ...
start "" "http://127.0.0.1:3005/login"

echo.
echo HERO is running 100%% offline!
echo - Web Portal (this PC): http://127.0.0.1:3005/login
echo - Connect phones on same Wi-Fi router using this PC's IPv4 (e.g. 192.168.1.33):
ipconfig | findstr /i "IPv4"
echo.
pause
