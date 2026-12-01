param([switch]$TestNative, [switch]$VerifyRelease, [string]$ExecutablePath)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function Get-GameBoxFileHash([string]$path) {
    $stream = [IO.File]::OpenRead((Get-Item -LiteralPath $path).FullName)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $algorithm.Dispose() }
}

function Get-GameBoxSourceHash {
    $names = @('build.bat', 'tools/build.ps1', 'src-tauri/build.rs', 'src-tauri/Cargo.toml',
        'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json')
    foreach ($tree in @('ui', 'src-tauri/src', 'src-tauri/icons', 'src-tauri/capabilities')) {
        foreach ($file in Get-ChildItem -LiteralPath $tree -File -Recurse) {
            $names += $file.FullName.Substring($root.Length + 1).Replace('\', '/')
        }
    }
    [Array]::Sort($names, [StringComparer]::Ordinal)
    $rows = foreach ($name in $names) {
        $hash = Get-GameBoxFileHash $name
        "$name $hash"
    }
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes([string]::Join([char]10, [string[]]$rows))
        return [BitConverter]::ToString($algorithm.ComputeHash($bytes)).Replace('-', '')
    } finally { $algorithm.Dispose() }
}

function Assert-GameBoxBuild([string]$file, [string]$hash) {
    $binary = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($file))
    if (!$binary.Contains("GameBoxSource/v1:$hash")) {
        throw "GameBox.exe does not match the current project sources. Rebuild before testing."
    }
}

$sourceHash = Get-GameBoxSourceHash
$destination = Join-Path $root 'GameBox.exe'
if ($VerifyRelease) {
    if (!$ExecutablePath) { $ExecutablePath = $destination }
    $file = (Get-Item -LiteralPath $ExecutablePath).FullName
    Assert-GameBoxBuild $file $sourceHash
    $fileHash = Get-GameBoxFileHash $file
    if ($fileHash -ne (Get-GameBoxFileHash $destination)) {
        throw 'Test executable differs from the current root GameBox.exe.'
    }
    Write-Output "Verified build $sourceHash / EXE SHA256 $fileHash"
    exit 0
}
$env:GAMEBOX_SOURCE_FINGERPRINT = $sourceHash

$target = 'x86_64-pc-windows-msvc'
$toolchain = "stable-$target"
if (-not (Get-Command rustup -ErrorAction SilentlyContinue)) {
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
}

# A normal Visual Studio installation is detected by Rust. This checkout also
# supports a project-local copy of the x64 C++ tools and an installed Windows SDK.
$vcRoot = Join-Path $root '.build-tools\msvc'
$vcBin = Join-Path $vcRoot 'bin\Hostx64\x64'
if (Test-Path -LiteralPath (Join-Path $vcBin 'link.exe')) {
    $kitsKey = 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots'
    $sdkRoot = (Get-ItemProperty -LiteralPath $kitsKey).KitsRoot10
    $sdk = Get-ChildItem -Directory -LiteralPath (Join-Path $sdkRoot 'Lib') |
        Sort-Object { [version]$_.Name } -Descending |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'um\x64\kernel32.lib') } |
        Select-Object -First 1
    if (-not $sdk) { throw 'Windows SDK x64 libraries are required.' }
    $sdkInclude = Join-Path $sdkRoot "Include\$($sdk.Name)"
    $sdkBin = Join-Path $sdkRoot "bin\$($sdk.Name)\x64"
    $env:PATH = "$vcBin;$sdkBin;$env:PATH"
    $env:LIB = "$(Join-Path $vcRoot 'lib\x64');$($sdk.FullName)\um\x64;$($sdk.FullName)\ucrt\x64;$env:LIB"
    $env:INCLUDE = "$vcRoot\include;$sdkInclude\ucrt;$sdkInclude\shared;$sdkInclude\um;$sdkInclude\winrt;$env:INCLUDE"
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $vcBin 'link.exe'
    $env:CC = Join-Path $vcBin 'cl.exe'
    $env:CXX = $env:CC
    $env:AR = Join-Path $vcBin 'lib.exe'
    $env:RC = Join-Path $sdkBin 'rc.exe'
}

# The MSVC target statically links the official WebView2 loader.
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = "$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS -C target-feature=+crt-static".Trim()
$targetDir = Join-Path $root 'src-tauri\target'
$cargoArgs = @('--locked','--release','--target',$target,'--target-dir',$targetDir,'--manifest-path','src-tauri/Cargo.toml')
if ($TestNative) {
    & rustup run $toolchain cargo test @cargoArgs
    exit $LASTEXITCODE
}
& rustup run $toolchain cargo build @cargoArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$source = Join-Path $targetDir "$target\release\gamebox.exe"
$inspector = Get-Command dumpbin.exe -ErrorAction SilentlyContinue
if ($inspector) {
    $dependencies = & $inspector.Source /nologo /dependents $source
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify the release dependencies.' }
    if ($dependencies -match '^\s*WebView2Loader\.dll\s*$') {
        throw 'The release requires an external WebView2Loader.dll. The single-file build failed.'
    }
}
if ((Get-GameBoxSourceHash) -ne $sourceHash) { throw 'Sources changed during compilation. Rebuild before testing.' }
Assert-GameBoxBuild $source $sourceHash
$staged = Join-Path $root ('GameBox.' + [guid]::NewGuid().ToString('N') + '.new')
try {
    [IO.File]::Copy($source, $staged)
    if ([IO.File]::Exists($destination)) {
        [IO.File]::Replace($staged, $destination, [System.Management.Automation.Language.NullString]::Value)
    } else {
        [IO.File]::Move($staged, $destination)
    }
    Write-Host "Built $destination"
} finally {
    if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
}
