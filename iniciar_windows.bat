@echo off
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
    echo Instala Node.js 24 o posterior desde https://nodejs.org/es/download
    pause
    exit /b 1
)
node server.js
if errorlevel 1 pause
