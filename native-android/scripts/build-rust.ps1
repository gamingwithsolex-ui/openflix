param(
    [ValidateSet("debug", "release")]
    [string]$Profile = "release",
    [string[]]$Abis = @("arm64-v8a", "x86_64")
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:LOCALAPPDATA\Android\Sdk\build-tools\36.0.0;" + $env:PATH
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:ANDROID_NDK_HOME = "$env:ANDROID_HOME\ndk\28.2.13676358"
$env:ANDROID_NDK = $env:ANDROID_NDK_HOME
$env:ANDROID_JAR = "$env:ANDROID_HOME\platforms\android-36\android.jar"
$env:ANDROID_PLATFORM = "android-36"
$env:ANDROID_BUILD_TOOLS_VERSION = "36.0.0"
$env:ANDROID_D8_JAR = "$env:ANDROID_HOME\build-tools\36.0.0\lib\d8.jar"
if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = (Split-Path (Split-Path (Get-Command java).Source))
}

Set-Location $Root
$jniLibsDir = "$Root\android\app\src\main\jniLibs"
if (Test-Path $jniLibsDir) {
    Remove-Item $jniLibsDir -Recurse -Force
}
$ndkArgs = @("ndk")
foreach ($abi in $Abis) {
    $ndkArgs += @("-t", $abi)
}
$ndkArgs += @("-P", "24", "-o", "android\app\src\main\jniLibs", "build", "-p", "cinova-app", "--lib")
if ($Profile -eq "release") {
    $ndkArgs += "--release"
}

Write-Output ("Running: cargo " + ($ndkArgs -join " "))
& cargo @ndkArgs
if ($LASTEXITCODE -ne 0) {
    throw "cargo ndk failed with exit code $LASTEXITCODE"
}

Get-ChildItem "$Root\android\app\src\main\jniLibs" -Recurse -File |
    Select-Object FullName, Length |
    Format-Table -AutoSize
