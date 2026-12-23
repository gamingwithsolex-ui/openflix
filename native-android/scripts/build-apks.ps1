param(
    [string[]]$Abis = @("arm64-v8a"),
    [switch]$SkipTests,
    [switch]$DebugOnly
)

$ErrorActionPreference = "Stop"
$MaxApkBytes = 25 * 1024 * 1024 # 25 MiB Cloudflare Workers static asset limit
$Root = Split-Path -Parent $PSScriptRoot
$AndroidDir = "$Root\android"
$KeystorePropsPath = "$AndroidDir\keystore.properties"
$VersionPropsPath = "$Root\app-version.properties"

$env:PATH = "$env:USERPROFILE\.cargo\bin;" + $env:PATH
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = (Split-Path (Split-Path (Get-Command java).Source))
}

function Read-PropsFile([string]$Path) {
    $map = @{}
    foreach ($rawLine in (Get-Content -Path $Path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -le 0) { continue }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        $map[$k] = $v
    }
    return $map
}

function Resolve-KeystorePath([string]$RawPath, [string]$BaseDir) {
    if ([System.IO.Path]::IsPathRooted($RawPath)) {
        return $RawPath
    }
    return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $RawPath))
}

function Get-KeystoreCertSha256([string]$KsPath, [string]$Alias, [string]$PassEnvName) {
    $out = & keytool -list -v -keystore $KsPath -alias $Alias "-storepass:env" $PassEnvName 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to read public certificate SHA-256 from keystore for alias '$Alias'."
    }
    $line = $out | Select-String -Pattern "SHA256:\s*([0-9A-Fa-f:]+)" | Select-Object -First 1
    if (-not $line) {
        throw "Could not parse SHA-256 fingerprint for alias '$Alias'."
    }
    return ($line.Matches[0].Groups[1].Value -replace ":", "").ToLowerInvariant()
}

function Get-ApkSignerCertSha256s([string]$ApkSignerPath, [string]$ApkPath, [int]$MinSdk) {
    $out = & $ApkSignerPath verify --print-certs --min-sdk-version $MinSdk $ApkPath 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "apksigner verify failed for min-sdk-version $MinSdk`:`n$($out -join "`n")"
    }
    $digests = @()
    foreach ($m in ($out | Select-String -Pattern "SHA-256 digest:\s*([0-9A-Fa-f]+)")) {
        $digests += $m.Matches[0].Groups[1].Value.ToLowerInvariant()
    }
    return $digests
}

if (-not (Test-Path $VersionPropsPath)) {
    throw "Missing version file: $VersionPropsPath"
}
$VersionProps = Read-PropsFile $VersionPropsPath
$VersionName = $VersionProps["versionName"]
$VersionCode = $VersionProps["versionCode"]
if (-not $VersionName -or -not $VersionCode) {
    throw "versionName and versionCode must be set in $VersionPropsPath"
}
$AbiList = ($Abis | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join ","
if (-not $AbiList) {
    throw "At least one ABI must be provided."
}

$KsProps = $null
$HasRotation = $false
if (-not $DebugOnly) {
    if (-not (Test-Path $KeystorePropsPath)) {
        throw "Release build requires $KeystorePropsPath (copy keystore.properties.example and configure your release keystore). Debug fallback is disabled."
    }
    $KsProps = Read-PropsFile $KeystorePropsPath
    foreach ($reqKey in @("storeFile", "storePassword", "keyAlias", "keyPassword")) {
        if (-not $KsProps[$reqKey]) {
            throw "keystore.properties is missing required field: $reqKey"
        }
    }
    $NewKsPath = Resolve-KeystorePath $KsProps["storeFile"] $AndroidDir
    if (-not (Test-Path $NewKsPath)) {
        throw "Release keystore file not found (check storeFile in keystore.properties)."
    }

    $RotationKeys = @("oldStoreFile", "oldStorePassword", "oldKeyAlias", "oldKeyPassword", "signingLineageFile")
    $PresentRot = @($RotationKeys | Where-Object { $KsProps[$_] })
    if ($PresentRot.Count -gt 0 -and $PresentRot.Count -lt $RotationKeys.Count) {
        $MissingRot = $RotationKeys | Where-Object { -not $KsProps[$_] }
        throw "Partial v3 rotation config in keystore.properties. Missing: $($MissingRot -join ', ')"
    }
    $HasRotation = ($PresentRot.Count -eq $RotationKeys.Count)
    if ($HasRotation) {
        $OldKsPath = Resolve-KeystorePath $KsProps["oldStoreFile"] $AndroidDir
        $LineagePath = Resolve-KeystorePath $KsProps["signingLineageFile"] $AndroidDir
        if (-not (Test-Path $OldKsPath)) { throw "Old keystore file not found (check oldStoreFile)." }
        if (-not (Test-Path $LineagePath)) { throw "Signing lineage file not found (check signingLineageFile)." }
    }
}

$ApkSigner = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Filter "apksigner.bat" -Recurse -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
if (-not $DebugOnly -and -not $ApkSigner) {
    throw "apksigner.bat not found under $env:ANDROID_HOME\build-tools"
}

Write-Output "=== CINOVA v$VersionName (Build $VersionCode) · ABIs: $AbiList ==="

Set-Location $Root
if (-not $SkipTests) {
    Write-Output "=== Running Rust workspace unit & integration tests ==="
    cargo test --workspace --no-fail-fast
    if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
}

Write-Output "=== Building Rust native Android libraries (debug) ==="
& "$PSScriptRoot\build-rust.ps1" -Profile "debug" -Abis $Abis

Set-Location $AndroidDir
Write-Output "=== Assembling Debug APK (-PcinovaAbis=$AbiList) ==="
.\gradlew.bat assembleDebug "-PcinovaAbis=$AbiList" --no-daemon
if ($LASTEXITCODE -ne 0) { throw "assembleDebug failed" }

$DistDir = "$Root\dist"
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
$DebugApk = "$AndroidDir\app\build\outputs\apk\debug\app-debug.apk"
$OutDebugApk = "$DistDir\CINOVA-v$VersionName-native-debug.apk"
Copy-Item $DebugApk $OutDebugApk -Force

if ($DebugOnly) {
    Get-Item $OutDebugApk | Select-Object FullName, Length | Format-Table -AutoSize
    exit 0
}

Set-Location $Root
Write-Output "=== Building Rust native Android libraries (release) ==="
& "$PSScriptRoot\build-rust.ps1" -Profile "release" -Abis $Abis

Set-Location $AndroidDir
Write-Output "=== Assembling Release APK (-PcinovaAbis=$AbiList) ==="
.\gradlew.bat assembleRelease "-PcinovaAbis=$AbiList" --no-daemon
if ($LASTEXITCODE -ne 0) { throw "assembleRelease failed" }

$ReleaseApk = "$AndroidDir\app\build\outputs\apk\release\app-release.apk"
if (-not (Test-Path $ReleaseApk)) {
    throw "Expected release APK not found: $ReleaseApk"
}

try {
    $env:CINOVA_NEW_STORE_PASS = $KsProps["storePassword"]
    $env:CINOVA_NEW_KEY_PASS = $KsProps["keyPassword"]

    $NewCertSha256 = Get-KeystoreCertSha256 $NewKsPath $KsProps["keyAlias"] "CINOVA_NEW_STORE_PASS"
    $OldCertSha256 = $null

    if ($HasRotation) {
        Write-Output "=== Signing Release APK with default v3/v3.1 rotation (old key API 24-32, new key API 33+) ==="
        $env:CINOVA_OLD_STORE_PASS = $KsProps["oldStorePassword"]
        $env:CINOVA_OLD_KEY_PASS = $KsProps["oldKeyPassword"]
        $OldCertSha256 = Get-KeystoreCertSha256 $OldKsPath $KsProps["oldKeyAlias"] "CINOVA_OLD_STORE_PASS"

        $RotatedTemp = "$AndroidDir\app\build\outputs\apk\release\app-release-rotated.apk"
        & $ApkSigner.FullName sign `
            --min-sdk-version 24 `
            --v1-signing-enabled true `
            --v2-signing-enabled true `
            --v3-signing-enabled true `
            --lineage $LineagePath `
            --ks $OldKsPath `
            --ks-key-alias $KsProps["oldKeyAlias"] `
            --ks-pass env:CINOVA_OLD_STORE_PASS `
            --key-pass env:CINOVA_OLD_KEY_PASS `
            --next-signer `
            --ks $NewKsPath `
            --ks-key-alias $KsProps["keyAlias"] `
            --ks-pass env:CINOVA_NEW_STORE_PASS `
            --key-pass env:CINOVA_NEW_KEY_PASS `
            --out $RotatedTemp `
            $ReleaseApk
        if ($LASTEXITCODE -ne 0) {
            throw "apksigner v3 rotated signing failed with exit code $LASTEXITCODE"
        }
        Move-Item -Path $RotatedTemp -Destination $ReleaseApk -Force
    }

    Write-Output "=== Verifying Release APK size (<= 25 MiB) ==="
    $ApkSize = (Get-Item $ReleaseApk).Length
    if ($ApkSize -gt $MaxApkBytes) {
        throw "Release APK exceeds 25 MiB limit: $ApkSize bytes (max $MaxApkBytes bytes)."
    }

    Write-Output "=== Verifying Release APK signature (API 24-32 and API 33+) ==="
    $Digests24 = Get-ApkSignerCertSha256s $ApkSigner.FullName $ReleaseApk 24
    $Digests33 = Get-ApkSignerCertSha256s $ApkSigner.FullName $ReleaseApk 33
    $Verify24Full = & $ApkSigner.FullName verify --print-certs -v --min-sdk-version 24 --max-sdk-version 32 $ReleaseApk 2>&1
    if ($LASTEXITCODE -ne 0) { throw "apksigner verify (API 24-32) failed:`n$($Verify24Full -join "`n")" }
    $Verify33Full = & $ApkSigner.FullName verify --print-certs -v --min-sdk-version 33 $ReleaseApk 2>&1
    if ($LASTEXITCODE -ne 0) { throw "apksigner verify (API 33+) failed:`n$($Verify33Full -join "`n")" }

    if ($HasRotation) {
        $v24Str = ($Verify24Full -join "`n")
        $v33Str = ($Verify33Full -join "`n")
        if ($v24Str -notmatch $OldCertSha256) {
            throw "Rotated release APK does NOT verify with the old key on API 24-32 (Android 7.0-12L updates would fail)."
        }
        if ($v33Str -notmatch $NewCertSha256) {
            throw "Rotated release APK does NOT use the new release key on API 33+ (Android 13+)."
        }
    } elseif (-not ($Digests24 -contains $NewCertSha256) -or -not ($Digests33 -contains $NewCertSha256)) {
        throw "Release APK is NOT signed with the expected new release key on API 24+."
    }

    Write-Output "Signature OK | API 24-32 certs: $($Digests24 -join ', ') | API 33+ certs: $($Digests33 -join ', ')"
} finally {
    Remove-Item Env:CINOVA_NEW_STORE_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_NEW_KEY_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_OLD_STORE_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_OLD_KEY_PASS -ErrorAction SilentlyContinue
}

$OutReleaseApk = "$DistDir\CINOVA-v$VersionName-native-release.apk"
Copy-Item $ReleaseApk $OutReleaseApk -Force

Get-ChildItem $DistDir -File | Select-Object FullName, Length | Format-Table -AutoSize
