$ErrorActionPreference = 'Stop'
$build = Join-Path $PSScriptRoot 'build'
$release = Join-Path $build 'Prompt Manager'
$assets = Join-Path $release 'app'
$licenses = Join-Path $release 'licenses'
New-Item -ItemType Directory -Force -Path $assets,$licenses | Out-Null

$version = '1.0.4370.26'
$sha256 = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$package = Join-Path $build "webview2-$version.zip"
if (!(Test-Path -LiteralPath $package) -or (Get-FileHash $package).Hash -ne $sha256) {
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    curl.exe --fail --location --silent --show-error $url --output $package
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash $package).Hash -ne $sha256) {
        throw 'WebView2 SDK download or checksum verification failed.'
    }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($package)
try {
    $files = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = "$release/Microsoft.Web.WebView2.Core.dll"
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = "$release/Microsoft.Web.WebView2.WinForms.dll"
        'runtimes/win-x64/native/WebView2Loader.dll' = "$release/WebView2Loader.dll"
        'LICENSE.txt' = "$licenses/WebView2-LICENSE.txt"
        'NOTICE.txt' = "$licenses/WebView2-NOTICE.txt"
    }
    foreach ($file in $files.GetEnumerator()) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($file.Key), $file.Value, $true)
    }
} finally {
    $zip.Dispose()
}
$repo = Split-Path $PSScriptRoot -Parent
$service = Join-Path $repo 'mcp'
if (!(Test-Path -LiteralPath "$service/node_modules/esbuild")) {
    npm.cmd ci --prefix $service --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'MCP dependency install failed.' }
}
npm.cmd run build --prefix $service
if ($LASTEXITCODE -ne 0) { throw 'MCP build failed.' }
New-Item -ItemType Directory -Force -Path "$release/mcp/build" | Out-Null
Copy-Item -LiteralPath "$service/build/server.cjs","$service/build/THIRD-PARTY-LICENSES.txt" -Destination "$release/mcp/build" -Force
Copy-Item -LiteralPath "$service/skills" -Destination "$release/mcp" -Recurse -Force
Copy-Item -LiteralPath "$service/README.md" -Destination "$release/mcp" -Force
foreach ($asset in 'index.html','app.js','settings.js','editor.js','style.css','logo.svg') {
    Copy-Item -LiteralPath "$repo/dist/$asset" -Destination $assets -Force
}
Copy-Item -LiteralPath "$PSScriptRoot/frame.css","$PSScriptRoot/frame.js" -Destination $assets -Force
$pagePath = Join-Path $assets 'index.html'
$page = [IO.File]::ReadAllText($pagePath)
if ($page -notmatch '<strong id="client-version">(\d+\.\d+\.\d+)</strong>') { throw 'Missing client version' }
$clientVersion = $Matches[1]
$fileVersion = "$clientVersion.0"
$versionInfo = Join-Path $build 'ClientVersion.cs'
[IO.File]::WriteAllText($versionInfo, "[assembly: System.Reflection.AssemblyVersion(`"$fileVersion`")] [assembly: System.Reflection.AssemblyInformationalVersion(`"$clientVersion`")]")
$manifest = [xml](Get-Content "$PSScriptRoot/app.manifest" -Raw)
$manifest.assembly.assemblyIdentity.version = $fileVersion
$manifestPath = Join-Path $build 'client.manifest'
$manifest.Save($manifestPath)
$page = $page.Replace('</head>', '<link rel="stylesheet" href="frame.css"></head>')
$settingsScript = '<script src="settings.js"></script>'
if (!$page.Contains($settingsScript)) { throw 'Missing settings script' }
$page = $page.Replace($settingsScript, '<script src="frame.js"></script>' + $settingsScript)
[IO.File]::WriteAllText($pagePath, $page)
Copy-Item -LiteralPath "$repo/editor/THIRD-PARTY-LICENSES.txt" -Destination $licenses -Force
Copy-Item -LiteralPath "$repo/LICENSE" -Destination $release -Force
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$worker = Join-Path $build 'UpdateWorker.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 "/out:$worker" "/win32manifest:$manifestPath" `
    /reference:System.IO.Compression.dll /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll `
    "$PSScriptRoot\UpdateWorker.cs" "$PSScriptRoot\WindowsPayload.cs" "$PSScriptRoot\OfficialRelease.cs"
if ($LASTEXITCODE -ne 0) { throw 'Update worker compilation failed.' }
$compilerArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001'
    "/out:$release\Prompt Manager.exe", "/win32manifest:$manifestPath"
    "/win32icon:$PSScriptRoot\PromptManager.ico"
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll'
    '/reference:System.Web.Extensions.dll', "/resource:$worker,UpdateWorker.exe"
    "/reference:$release\Microsoft.Web.WebView2.Core.dll"
    "/reference:$release\Microsoft.Web.WebView2.WinForms.dll"
    "$PSScriptRoot\PromptManager.cs"
    "$PSScriptRoot\OfficialRelease.cs", "$PSScriptRoot\DesktopUpdater.cs"
    "$PSScriptRoot\WindowChrome.cs"
    "$PSScriptRoot\WorkspaceStore.cs", $versionInfo
)
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Desktop client compilation failed.' }
Compress-Archive -Path $release -DestinationPath "$build/Prompt-Manager-Windows-x64.zip" -Force
Write-Output "$release/Prompt Manager.exe"
Write-Output "$build/Prompt-Manager-Windows-x64.zip"
