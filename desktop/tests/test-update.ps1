param([Parameter(Mandatory=$true)][string]$Package, [switch]$TestRelaunch)
$ErrorActionPreference = 'Stop'
$Package = (Resolve-Path -LiteralPath $Package).Path
$desktop = Split-Path $PSScriptRoot -Parent
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('pm-updater-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture | Out-Null
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$old = Join-Path $fixture 'old.exe'
& $csc /nologo /platform:x64 "/out:$old" "$PSScriptRoot\OldClient.cs"
if ($LASTEXITCODE) { throw 'Fixture compile failed' }
$runner = Join-Path $fixture 'tests.exe'
& $csc /nologo /platform:x64 /codepage:65001 /main:UpdaterTests "/out:$runner" /reference:System.Web.Extensions.dll `
    /reference:System.IO.Compression.dll /reference:System.Windows.Forms.dll "$PSScriptRoot\UpdaterTests.cs" `
    "$desktop\OfficialRelease.cs" "$desktop\WindowsPayload.cs" "$desktop\UpdateWorker.cs"
if ($LASTEXITCODE) { throw 'Test compile failed' }
$root = Join-Path $fixture '用户 chosen path'
$siblingExe = Join-Path (Split-Path $Package -Parent) 'Prompt Manager\Prompt Manager.exe'
$version = (Get-Item -LiteralPath $siblingExe).VersionInfo.ProductVersion
& $runner $Package $root $old $version
if ($LASTEXITCODE) { throw "Native tests failed in $fixture" }
if ((Get-Content -LiteralPath "$root\Prompt Manager.exe" -Stream Zone.Identifier -Raw) -notmatch 'ZoneId=3') {
    throw 'Missing Internet zone mark'
}
Write-Output "PASS Internet zone mark retained in $root"
$worker = Join-Path (Split-Path $Package -Parent) 'UpdateWorker.exe'
$parent = Join-Path $root 'Prompt Manager.exe'
Copy-Item -LiteralPath $old -Destination $parent -Force
$hash = (Get-FileHash -LiteralPath $Package).Hash
& $parent $worker $version $hash $Package ready
if ($LASTEXITCODE) { throw 'Older parent failed to hand off verified ZIP' }
& $parent $worker $version ('0' * 64) $Package rejected
if ($LASTEXITCODE) { throw 'Worker accepted incorrect digest' }
Write-Output 'PASS worker preflight, cancellation and digest mismatch from older client'
if (!$TestRelaunch) { return }
# This interactive case keeps the Internet zone on the fixture. Windows may
# ask the tester to approve launching the locally compiled marker executable.
# Build the same worker against a unique instance mutex. The registered install
# path check also applies here: this disposable directory is never registered.
$workerCode = [IO.File]::ReadAllText("$desktop\UpdateWorker.cs")
$productionMutex = 'Local\PromptBench.Desktop'
if (!$workerCode.Contains($productionMutex)) { throw 'Cannot isolate worker mutex' }
$testWorkerSource = Join-Path $fixture 'UpdateWorker.cs'
[IO.File]::WriteAllText($testWorkerSource, $workerCode.Replace($productionMutex, ('Local\PM.Test.' + [Guid]::NewGuid())))
$testWorker = Join-Path $fixture 'worker.exe'
& $csc /nologo /platform:x64 /codepage:65001 "/out:$testWorker" /reference:System.Web.Extensions.dll `
    /reference:System.IO.Compression.dll /reference:System.Windows.Forms.dll $testWorkerSource `
    "$desktop\OfficialRelease.cs" "$desktop\WindowsPayload.cs"
if ($LASTEXITCODE) { throw 'Isolated worker compile failed' }
$markerExe = Join-Path $fixture 'marker.exe'
& $csc /nologo /target:winexe /platform:x64 "/out:$markerExe" "$PSScriptRoot\RelaunchMarker.cs"
if ($LASTEXITCODE) { throw 'Marker compile failed' }
$markerPackage = Join-Path $fixture 'marker.zip'
Copy-Item -LiteralPath $Package -Destination $markerPackage
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($markerPackage, [IO.Compression.ZipArchiveMode]::Update)
try {
    $entry = $zip.Entries | Where-Object { $_.FullName.Replace('\','/') -ceq 'Prompt Manager/Prompt Manager.exe' }
    $entry.Delete()
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $markerExe, 'Prompt Manager/Prompt Manager.exe') | Out-Null
} finally { $zip.Dispose() }
$markerHash = (Get-FileHash -LiteralPath $markerPackage).Hash
$sentinel = Join-Path $root 'workspace.sqlite3'
$sentinelHash = (Get-FileHash -LiteralPath $sentinel).Hash
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = $parent
$start.Arguments = '"{0}" 0.0.2 {1} "{2}" install' -f $testWorker,$markerHash,$markerPackage
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$oldProcess = [Diagnostics.Process]::Start($start)
try {
    $reply = $oldProcess.StandardOutput.ReadLineAsync()
    if (!$reply.Wait(35000) -or !$reply.Result) { throw 'Worker preflight did not acknowledge fixture' }
    $workerProcess = [Diagnostics.Process]::GetProcessById([int]$reply.Result)
    try {
        $null = $workerProcess.Handle
        $oldProcess.StandardInput.WriteLine('continue')
        if (!$oldProcess.WaitForExit(10000) -or $oldProcess.ExitCode -ne 0) { throw 'Old client did not exit cleanly' }
        Write-Output "Waiting for Windows to launch the fixture. If prompted, verify the path: $parent"
        if (!$workerProcess.WaitForExit(300000)) { throw 'Timed out waiting for worker exit or Windows launch consent' }
        if ($workerProcess.ExitCode -ne 0) { throw "Worker exit code: $($workerProcess.ExitCode)" }
    } finally { $workerProcess.Dispose() }
} finally { $oldProcess.Dispose() }
$marker = Join-Path $root 'relaunched.txt'
$timer = [Diagnostics.Stopwatch]::StartNew()
while (!(Test-Path -LiteralPath $marker) -and $timer.Elapsed.TotalSeconds -lt 30) { Start-Sleep -Milliseconds 100 }
if (!(Test-Path -LiteralPath $marker)) { throw "Updated executable did not write $marker" }
$observed = [IO.File]::ReadAllLines($marker)
if ($observed.Count -ne 5 -or $observed[0] -ne $parent -or $observed[1] -ne '0.0.2' -or $observed[2] -ne $root -or
    [int]$observed[3] -le 0 -or $observed[4] -cne 'preserve me' -or
    (Get-FileHash -LiteralPath $sentinel).Hash -ne $sentinelHash -or
    (Get-FileHash -LiteralPath $parent).Hash -ne (Get-FileHash -LiteralPath $markerExe).Hash) {
    throw "Relaunch or workspace mismatch in $root"
}
Write-Output "PASS actual install, old client and worker exit, v0.0.2 shell relaunch and original workspace sentinel: $marker"
