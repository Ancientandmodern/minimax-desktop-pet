@echo off
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
  exit /b 0
)
where npm >nul 2>nul
if %errorlevel%==0 (
  call npm install
  if exist "node_modules\electron\dist\electron.exe" (
    start "" "node_modules\electron\dist\electron.exe" .
    exit /b 0
  )
)
echo Electron runtime not found. Please run npm install first.
pause
