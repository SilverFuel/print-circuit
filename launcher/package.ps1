# Build the single-file Windows release. This runs on the maintainer's PC / CI only.
[CmdletBinding()]
param([string]$Archive)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'dist'
$version = '24.24.0'
$folder = "node-v$version-win-x64"
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
$expected = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
[void][IO.Directory]::CreateDirectory($out)
if (!$Archive) {
    $Archive = Join-Path $out "$folder.zip"
    if (!(Test-Path -LiteralPath $Archive)) {
        Invoke-WebRequest -Uri "https://nodejs.org/dist/v$version/$folder.zip" -OutFile $Archive -UseBasicParsing
    }
}
if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $expected) {
    throw 'The official Node.js Windows x64 archive checksum did not match.'
}

# No recursive folder copies. Local settings, certificates, Studio artwork
# and test fixtures are deliberately outside the distribution.
$files = @(
    'server.mjs','studio.mjs','monitor.mjs','telemetry.mjs','lan.mjs','LICENSE.md',
    'launcher/artwork.mjs','launcher/check.mjs',
    'public/index.html','public/mark.svg','public/printer.svg','public/board.css','public/style.css'
)
foreach ($name in 'alerts','app','help','notices','oled','order','sample','search','store') {
    $files += "public/$name.js"
}
foreach ($name in 'care','hotend','motion','planner','records','supplies','workshop') {
    $files += "public/$name.js","public/$name.css"
}

function Add-BundleFile([string]$Name, [IO.Stream]$Stream) {
    try {
        $entry = $bundle.CreateEntry($Name,[IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = [DateTimeOffset]'2000-01-01T00:00:00Z'
        $dest = $entry.Open()
        try { $Stream.CopyTo($dest) } finally { $dest.Dispose() }
    } finally { $Stream.Dispose() }
}

$zipPath = Join-Path $out 'payload.zip'
$manifest = Join-Path $out 'files.txt'
$exe = Join-Path $out 'PrintCircuit.exe'
$upstream = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try {
    $sink = [IO.File]::Create($zipPath)
    $bundle = [IO.Compression.ZipArchive]::new($sink,[IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-BundleFile 'node.exe' ($upstream.GetEntry("$folder/node.exe").Open())
        Add-BundleFile 'NODE-LICENSE.txt' ($upstream.GetEntry("$folder/LICENSE").Open())
        foreach ($file in $files) {
            Add-BundleFile $file ([IO.File]::OpenRead((Join-Path $root $file)))
        }
    } finally { $bundle.Dispose() }
} finally { $upstream.Dispose() }

$packed = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
    $rows = foreach ($entry in $packed.Entries) {
        $stream = $entry.Open()
        try {
            $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
            "$hash $($entry.FullName)"
        } finally { $stream.Dispose() }
    }
    [IO.File]::WriteAllLines($manifest,[string[]]$rows,[Text.Encoding]::ASCII)
} finally { $packed.Dispose() }

Push-Location $out
try {
    & $compiler /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /define:PACKAGED `
        /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll `
        /resource:payload.zip,payload /resource:files.txt,files "/win32icon:$PSScriptRoot\Printroom.ico" `
        /out:PrintCircuit.exe "$PSScriptRoot\Printroom.cs" "$PSScriptRoot\Bundle.cs"
    if ($LASTEXITCODE) { throw 'Could not compile the Windows download.' }
} finally { Pop-Location }

Write-Output "Built $exe with Node.js $version for Windows x64."
(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
