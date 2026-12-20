@echo off
setlocal enabledelayedexpansion
title HERO Offline Command Server (Live Logs)
cd /d "%~dp0"

:: Initialize ANSI ESC character for colored terminal output (Windows 10/11)
for /f %%E in ('echo prompt $E^| cmd') do set "ESC=%%E"
set "RESET=%ESC%[0m"
set "BOLD=%ESC%[1m"
set "CYAN=%ESC%[36m"
set "GREEN=%ESC%[32m"
set "YELLOW=%ESC%[33m"
set "RED=%ESC%[31m"
set "MAGENTA=%ESC%[35m"

echo %BOLD%%MAGENTA%============================================================%RESET%
echo %BOLD%%CYAN%  HERO - Offline Local Command Node Launcher (Windows)%RESET%
echo %BOLD%%MAGENTA%============================================================%RESET%
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo %BOLD%%RED%[ERROR]%RESET% Node.js is not installed or not in PATH.
  pause
  exit /b 1
)

if not exist "backend\dist\index.js" (
  echo %BOLD%%RED%[ERROR]%RESET% backend\dist\index.js missing. Build backend once before offline use.
  pause
  exit /b 1
)

if not exist "frontend\out\index.html" (
  echo %BOLD%%RED%[ERROR]%RESET% frontend\out missing. Build frontend once before offline use.
  pause
  exit /b 1
)

if not exist "scripts\run-offline.js" (
  echo %BOLD%%RED%[ERROR]%RESET% scripts\run-offline.js missing.
  pause
  exit /b 1
)

echo %BOLD%%YELLOW%[1/3] Clearing any existing processes on ports 5001 and 3005...%RESET%
set "KILLED=0"
for %%P in (5001 3005) do (
  for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
    if not "%%A"=="0" (
      echo %YELLOW%  -^> Killing PID %%A on port %%P...%RESET%
      taskkill /F /PID %%A >nul 2>&1
      set "KILLED=1"
    )
  )
)
if "!KILLED!"=="0" (
  echo %GREEN%  -^> Ports 5001 and 3005 are already free.%RESET%
) else (
  timeout /t 1 /nobreak >nul
  echo %GREEN%  -^> Ports 5001 and 3005 cleared.%RESET%
)
echo.

echo %BOLD%%CYAN%[2/3] Starting Backend (:5001) and Web Portal (:3005)...%RESET%
echo %BOLD%%GREEN%[3/3] Opening browser when ready and streaming all logs here.%RESET%
echo.

node scripts\run-offline.js --open

echo.
echo %YELLOW%[HERO] Server stopped.%RESET%
pause
