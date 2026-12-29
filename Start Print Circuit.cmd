@echo off
setlocal
title Print Circuit
cd /d "%~dp0"
if not exist "launcher\build.mjs" (
    echo Right-click the ZIP file, choose Extract All, then open Start Print Circuit again.
    goto failed
)
if not exist "%ProgramFiles%\nodejs\node.exe" (
    echo Install Node.js LTS for Windows x64 from https://nodejs.org/en/download
    echo Use the default folder, then open Start Print Circuit again.
    goto failed
)
"%ProgramFiles%\nodejs\node.exe" "launcher\build.mjs"
if errorlevel 1 goto failed
if /i "%~1"=="--build-only" exit /b 0
start "" "%~dp0Printroom.exe"
exit /b 0
:failed
if /i not "%~1"=="--build-only" pause
exit /b 1
