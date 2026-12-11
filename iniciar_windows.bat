@echo off
cd /d "%~dp0"
if exist "ROOMITY.exe" (
    start "" "%~dp0ROOMITY.exe"
    exit /b 0
)
if exist "dist\ROOMITY.exe" (
    set "ROOMITY_DB=%~dp0.local\roomity-E3.sqlite"
    start "" "%~dp0dist\ROOMITY.exe"
    exit /b 0
)
where deno.exe >nul 2>nul
if errorlevel 1 (
    echo Abre ROOMITY.exe desde el ZIP de Windows, o instala Deno para ejecutar el codigo fuente.
    pause
    exit /b 1
)
deno task start
if errorlevel 1 pause
