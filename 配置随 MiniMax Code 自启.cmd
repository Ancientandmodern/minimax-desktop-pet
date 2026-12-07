@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === MCode 伙伴 · 随 MiniMax Code 自动唤醒配置 ===
echo [1] 开启随 MiniMax Code 自启动（开机静默守望）
echo [2] 关闭自启动并停止后台守望
echo.
set /p choice=请输入选项 (1 或 2): 
if "%choice%"=="1" (
  reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "MCodeCompanionWatcher" /t REG_SZ /d "wscript.exe \"%~dp0scripts\watch-mcode.vbs\"" /f
  wscript.exe "%~dp0scripts\watch-mcode.vbs"
  echo 已开启！后台守望已静默启动，下次打开 MiniMax Code 时桌宠将自动拉起。
) else if "%choice%"=="2" (
  reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "MCodeCompanionWatcher" /f >nul 2>nul
  powershell -NoProfile -Command "$p = Join-Path $env:APPDATA 'mcode-companion\watcher.pid'; if (Test-Path $p) { $id = Get-Content $p; Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; Remove-Item $p -Force }"
  echo 已关闭随 MiniMax Code 自启动并停止后台守望。
) else (
  echo 已取消操作。
)
pause
