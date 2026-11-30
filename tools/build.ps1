param([switch]$TestNative)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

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
$destination = Join-Path $root 'GameBox.exe'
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
