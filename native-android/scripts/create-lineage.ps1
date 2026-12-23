$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$AndroidDir = "$Root\android"
$KeystorePropsPath = "$AndroidDir\keystore.properties"
$AndroidHome = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }

function Read-PropsFile([string]$Path) {
    $map = @{}
    foreach ($rawLine in (Get-Content -Path $Path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -le 0) { continue }
        $map[$line.Substring(0, $idx).Trim()] = $line.Substring($idx + 1).Trim()
    }
    return $map
}

function Resolve-PathSafe([string]$RawPath, [string]$BaseDir) {
    if ([System.IO.Path]::IsPathRooted($RawPath)) { return $RawPath }
    return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $RawPath))
}

if (-not (Test-Path $KeystorePropsPath)) {
    throw "Missing $KeystorePropsPath"
}

$Props = Read-PropsFile $KeystorePropsPath
$Required = @("storeFile", "storePassword", "keyAlias", "keyPassword", "oldStoreFile", "oldStorePassword", "oldKeyAlias", "oldKeyPassword", "signingLineageFile")
foreach ($k in $Required) {
    if (-not $Props[$k]) {
        throw "keystore.properties is missing required field: $k"
    }
}

$NewKs = Resolve-PathSafe $Props["storeFile"] $AndroidDir
$OldKs = Resolve-PathSafe $Props["oldStoreFile"] $AndroidDir
$LineageOut = Resolve-PathSafe $Props["signingLineageFile"] $AndroidDir

if (-not (Test-Path $NewKs)) { throw "New release keystore not found." }
if (-not (Test-Path $OldKs)) { throw "Old debug keystore not found." }

$LineageDir = Split-Path -Parent $LineageOut
if ($LineageDir -and -not (Test-Path $LineageDir)) {
    New-Item -ItemType Directory -Force -Path $LineageDir | Out-Null
}

$ApkSigner = Get-ChildItem "$AndroidHome\build-tools" -Filter "apksigner.bat" -Recurse -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
if (-not $ApkSigner) {
    throw "apksigner.bat not found under $AndroidHome\build-tools"
}

try {
    $env:CINOVA_OLD_STORE_PASS = $Props["oldStorePassword"]
    $env:CINOVA_OLD_KEY_PASS = $Props["oldKeyPassword"]
    $env:CINOVA_NEW_STORE_PASS = $Props["storePassword"]
    $env:CINOVA_NEW_KEY_PASS = $Props["keyPassword"]

    & $ApkSigner.FullName rotate `
        --out $LineageOut `
        --old-signer `
            --ks $OldKs `
            --ks-key-alias $Props["oldKeyAlias"] `
            --ks-pass env:CINOVA_OLD_STORE_PASS `
            --key-pass env:CINOVA_OLD_KEY_PASS `
        --new-signer `
            --ks $NewKs `
            --ks-key-alias $Props["keyAlias"] `
            --ks-pass env:CINOVA_NEW_STORE_PASS `
            --key-pass env:CINOVA_NEW_KEY_PASS

    if ($LASTEXITCODE -ne 0) {
        throw "apksigner rotate failed with exit code $LASTEXITCODE"
    }
    $Info = Get-Item $LineageOut
    Write-Output "Lineage created successfully: $($Info.FullName) ($($Info.Length) bytes)"
} finally {
    Remove-Item Env:CINOVA_OLD_STORE_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_OLD_KEY_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_NEW_STORE_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:CINOVA_NEW_KEY_PASS -ErrorAction SilentlyContinue
}
