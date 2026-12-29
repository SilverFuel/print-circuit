# Use a private temp folder, hide machine Node and never open the user's browser.
param([string]$File = (Join-Path $PSScriptRoot '../dist/PrintCircuit.exe'))
$ErrorActionPreference = 'Stop'
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ("Print Circuit test " + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($sandbox)
$exe = Join-Path $sandbox 'PrintCircuit.exe'
Copy-Item -LiteralPath $File -Destination $exe
$start = [Diagnostics.ProcessStartInfo]::new($exe, '--self-test')
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardError = $true
$start.WorkingDirectory = $sandbox
foreach ($key in 'TEMP','TMP','APPDATA','LOCALAPPDATA','ProgramFiles') {
    $start.EnvironmentVariables[$key] = $sandbox
}
$start.EnvironmentVariables['PATH'] = "$env:WINDIR\System32;$env:WINDIR"
try {
    foreach ($pass in 1..2) {
        $process = [Diagnostics.Process]::Start($start)
        try {
            if (!$process.WaitForExit(60000)) { throw "Print Circuit timed out on pass $pass." }
            if ($process.ExitCode -ne 0) {
                throw "Print Circuit package check failed on pass $pass. $($process.StandardError.ReadToEnd())"
            }
        } finally { $process.Dispose() }
        $cache = Get-ChildItem -LiteralPath (Join-Path $sandbox 'Print Circuit') -Directory
        if (@($cache).Count -ne 1) { throw 'Expected one version of the app.' }
        $index = Join-Path $cache.FullName 'public/index.html'
        if ($pass -eq 1) {
            if (Test-Path -LiteralPath (Join-Path $cache.FullName 'public/images')) { throw 'Unexpected local art.' }
            if (Test-Path -LiteralPath (Join-Path $cache.FullName 'retired.json')) { throw 'Unexpected local data.' }
            [IO.File]::WriteAllText($index,'Test an interrupted extraction.')
        }
    }
    Write-Output 'Bundled Node, dashboard, missing Studio and cache repair passed without a system Node path.'
} finally {
    $target = (Resolve-Path -LiteralPath $sandbox).Path
    if ($target -eq [IO.Path]::GetFullPath($sandbox) -and
        [IO.Path]::GetDirectoryName($target) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
        [IO.Path]::GetFileName($target) -match '^Print Circuit test [a-f0-9]{32}$' -and
        !((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        # The runner can hold node.exe briefly after the child exits.
        # Only retry a sharing violation. A persistent lock still fails the test.
        for ($attempt = 1; $attempt -le 10; $attempt++) {
            try {
                Remove-Item -LiteralPath $target -Force -Recurse -ErrorAction Stop
                break
            } catch [IO.IOException] {
                if (($_.Exception.HResult -band 0xffff) -ne 32 -or $attempt -eq 10) { throw }
                Start-Sleep -Milliseconds 300
            }
        }
    }
}
