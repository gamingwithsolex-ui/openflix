param(
    [string[]]$Abis = @("arm64-v8a", "x86_64"),
    [switch]$SkipTests
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$env:PATH = "$env:USERPROFILE\.cargo\bin;" + $env:PATH
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = (Split-Path (Split-Path (Get-Command java).Source))
}

Set-Location $Root
if (-not $SkipTests) {
    Write-Output "=== Running Rust workspace unit & integration tests ==="
    cargo test --workspace --no-fail-fast
    if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
}

Write-Output "=== Building Rust native Android libraries (debug) ==="
& "$PSScriptRoot\build-rust.ps1" -Profile "debug" -Abis $Abis

Set-Location "$Root\android"
Write-Output "=== Assembling Debug APK ==="
.\gradlew.bat assembleDebug --no-daemon
if ($LASTEXITCODE -ne 0) { throw "assembleDebug failed" }

Write-Output "=== Building Rust native Android libraries (release) ==="
& "$PSScriptRoot\build-rust.ps1" -Profile "release" -Abis $Abis

Set-Location "$Root\android"
Write-Output "=== Assembling Release APK ==="
.\gradlew.bat assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { throw "assembleRelease failed" }

$DistDir = "$Root\dist"
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

$DebugApk = "$Root\android\app\build\outputs\apk\debug\app-debug.apk"
$ReleaseApk = "$Root\android\app\build\outputs\apk\release\app-release.apk"

Copy-Item $DebugApk "$DistDir\CINOVA-v1.4.2-native-debug.apk" -Force
Copy-Item $ReleaseApk "$DistDir\CINOVA-v1.4.2-native-release.apk" -Force

Get-ChildItem $DistDir -File | Select-Object FullName, Length | Format-Table -AutoSize
