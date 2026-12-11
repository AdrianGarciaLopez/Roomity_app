param([string]$Deno = 'deno')

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $dist = Join-Path $PSScriptRoot 'dist'
    New-Item -ItemType Directory -Force -Path $dist | Out-Null
    $output = Join-Path $dist 'ROOMITY.exe'

    & $Deno compile --target x86_64-pc-windows-msvc --no-prompt `
        --allow-net=127.0.0.1 --allow-read --allow-write --allow-env=ROOMITY_DB `
        --allow-run=explorer.exe --include static --icon static/roomity.ico `
        --output $output server.mjs
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar ROOMITY.exe.' }
    Write-Output $output
} finally {
    Pop-Location
}
