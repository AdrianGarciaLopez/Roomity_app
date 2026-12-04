param([string]$Python = 'py')

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
$previousCache = $env:PYINSTALLER_CONFIG_DIR
try {
    $build = Join-Path $PSScriptRoot '.build'
    $dist = Join-Path $PSScriptRoot 'dist'
    New-Item -ItemType Directory -Force -Path $build, $dist | Out-Null
    $env:PYINSTALLER_CONFIG_DIR = Join-Path $build 'cache'

    & $Python -m PyInstaller --noconfirm --onefile --name ROOMITY `
        --workpath (Join-Path $build 'work') --specpath $build --distpath $dist `
        --add-data "$PSScriptRoot/static:static" --icon "$PSScriptRoot/static/roomity.ico" `
        (Join-Path $PSScriptRoot 'server.py')
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar ROOMITY.exe.' }
    Write-Output (Join-Path $dist 'ROOMITY.exe')
} finally {
    $env:PYINSTALLER_CONFIG_DIR = $previousCache
    Pop-Location
}
