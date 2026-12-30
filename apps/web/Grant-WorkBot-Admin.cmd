@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title WorkBot Web - Grant administrator
set "RUNTIME=%LOCALAPPDATA%\LobsterAI-dev\node-v24.24.0-win-x64"
if exist "%RUNTIME%\node.exe" set "PATH=%RUNTIME%;%PATH%"
echo Register your own web account first. Only grant access to a trusted account.
node server/manage.ts grant
if not errorlevel 1 echo Open the /admin page on your running WorkBot website.
pause
