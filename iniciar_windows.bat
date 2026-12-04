@echo off
cd /d "%~dp0"
if exist "ROOMITY.exe" (
    start "" "%~dp0ROOMITY.exe"
    exit /b 0
)
where py.exe >nul 2>nul
if errorlevel 1 (
    python server.py
) else (
    py -3 server.py
)
if errorlevel 1 pause
