@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title WorkBot Web
set "RUNTIME=%LOCALAPPDATA%\LobsterAI-dev\node-v24.24.0-win-x64"
if exist "%RUNTIME%\node.exe" set "PATH=%RUNTIME%;%PATH%"
node -e "const [major,minor,patch]=process.versions.node.split('.').map(Number);process.exit(major>24||major===24&&(minor>22||minor===22&&patch>=3)?0:1)" || goto :runtime
if not exist "dist\index.html" (
  if not exist "node_modules\.bin\vite.cmd" (
    call npm.cmd ci --no-audit --no-fund || goto :failed
  )
  call npm.cmd run build || goto :failed
)
node server/main.ts
if errorlevel 1 goto :failed
exit /b 0
:runtime
echo Node.js 24.22.3 or newer is required.
:failed
pause
exit /b 1
