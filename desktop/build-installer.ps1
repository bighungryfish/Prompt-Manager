$ErrorActionPreference = 'Stop'
& "$PSScriptRoot/build.ps1"
$compiler = (Get-Command makensis.exe -ErrorAction SilentlyContinue).Source
if (!$compiler) { $compiler = Join-Path ${env:ProgramFiles(x86)} 'NSIS/makensis.exe' }
if (!(Test-Path -LiteralPath $compiler)) { throw 'Install NSIS 3 to build the Windows installer.' }

$release = Join-Path $PSScriptRoot 'build/Prompt Manager'
$version = (Get-Item -LiteralPath "$release/Prompt Manager.exe").VersionInfo.ProductVersion
# Enumerate the payload at build time so uninstall only removes shipped files.
$remove = foreach ($file in Get-ChildItem -LiteralPath $release -Recurse -File) {
    'Delete "$INSTDIR\' + $file.FullName.Substring($release.Length + 1) + '"'
}
$remove += foreach ($dir in Get-ChildItem -LiteralPath $release -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending) {
    'RMDir "$INSTDIR\' + $dir.FullName.Substring($release.Length + 1) + '"'
}
$remove | Set-Content -Encoding UTF8 -LiteralPath "$PSScriptRoot/build/remove-payload.nsh"
& $compiler /V2 "/DPM_VERSION=$version" "$PSScriptRoot/installer.nsi"
if ($LASTEXITCODE) { throw 'NSIS installer compilation failed.' }
Write-Output "$PSScriptRoot/build/Prompt-Manager-Windows-x64-Setup.exe"
