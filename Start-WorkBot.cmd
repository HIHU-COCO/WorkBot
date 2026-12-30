@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title WorkBot

rem Reuse the existing local Node runtime when available; otherwise use PATH.
set "WORKBOT_NODE_HOME=%LOCALAPPDATA%\LobsterAI-dev\node-v24.24.0-win-x64"
if exist "%WORKBOT_NODE_HOME%\npm.cmd" set "PATH=%WORKBOT_NODE_HOME%;%PATH%"
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Node.js and npm are required. See README.md for supported versions.
    pause
    exit /b 1
)
if not exist "node_modules\electron\dist\electron.exe" (
    echo Dependencies are missing. Run npm install in this folder first.
    pause
    exit /b 1
)
node -e "const s=require('node:net').connect(5175,'localhost'); s.on('connect',()=>process.exit(1)); s.on('error',()=>process.exit(0))"
if errorlevel 1 (
    echo Port 5175 is already in use. Check for a running development instance.
    pause
    exit /b 1
)
call npm.cmd run electron:dev
if errorlevel 1 (
    echo WorkBot ended. See the output above.
    pause
    exit /b 1
)
