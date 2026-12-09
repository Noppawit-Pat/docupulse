[CmdletBinding()]
param(
    [string]$AppDir = "",
    [string]$DataDir = "",
    [string]$BackupDir = "",
    [int]$RetentionDays = 30,
    [string]$OffsiteDir = ""
)

$ErrorActionPreference = "Stop"

if (-not $AppDir) {
    $AppDir = Split-Path -Parent $PSScriptRoot
}

function Read-DotEnvValue {
    param([string]$EnvFile, [string]$Key)
    if (-not (Test-Path $EnvFile)) { return $null }
    foreach ($line in Get-Content -Path $EnvFile -Encoding UTF8) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        $idx = $trimmed.IndexOf("=")
        if ($idx -lt 1) { continue }
        $k = $trimmed.Substring(0, $idx).Trim()
        if ($k -ne $Key) { continue }
        $v = $trimmed.Substring($idx + 1).Trim()
        if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        return $v
    }
    return $null
}

$ResolvedAppDir = (Resolve-Path $AppDir).Path
$EnvPath = Join-Path $ResolvedAppDir ".env"

if (-not $DataDir) {
    $envDataDir = if ($env:DATA_DIR) { $env:DATA_DIR } else { Read-DotEnvValue -EnvFile $EnvPath -Key "DATA_DIR" }
    if ($envDataDir) {
        if ([System.IO.Path]::IsPathRooted($envDataDir)) {
            $DataDir = $envDataDir
        } else {
            $DataDir = [System.IO.Path]::GetFullPath((Join-Path $ResolvedAppDir $envDataDir))
        }
    } else {
        $DataDir = Join-Path $ResolvedAppDir "data"
    }
}

if (-not $BackupDir) {
    $BackupDir = Join-Path $DataDir "backups"
}

if (-not $OffsiteDir -and $env:DOCUPULSE_OFFSITE_BACKUP_DIR) {
    $OffsiteDir = $env:DOCUPULSE_OFFSITE_BACKUP_DIR
}

$DbFile = Join-Path (Join-Path $DataDir "db") "docupulse.db"
if (-not (Test-Path $DbFile)) {
    throw "[backup-windows] ERROR: SQLite database not found at '$DbFile'."
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    throw "[backup-windows] ERROR: Node.js ('node') was not found in PATH."
}

$BackupCliPath = Join-Path $ResolvedAppDir "scripts\backup-cli.mjs"
if (-not (Test-Path $BackupCliPath)) {
    throw "[backup-windows] ERROR: Backup helper not found at '$BackupCliPath'."
}

New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

$BangkokTz = [System.TimeZoneInfo]::FindSystemTimeZoneById("SE Asia Standard Time")
$BangkokNow = [System.TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $BangkokTz)
$Timestamp = $BangkokNow.ToString("yyyyMMdd-HHmmss")

$BackupFileName = "docupulse-backup-$Timestamp.zip"
$BackupFile = Join-Path $BackupDir $BackupFileName
$TmpFile = "$BackupFile.tmp"

Write-Host "[backup-windows] Creating atomic SQLite VACUUM INTO + uploads .zip backup..."
try {
    & $NodeCmd.Source $BackupCliPath --data-dir $DataDir --out $TmpFile
    if ($LASTEXITCODE -ne 0) {
        throw "backup-cli.mjs exited with code $LASTEXITCODE"
    }
    if (-not (Test-Path $TmpFile) -or (Get-Item $TmpFile).Length -le 0) {
        throw "Backup archive is empty; aborting."
    }

    Move-Item -Force -Path $TmpFile -Destination $BackupFile
    $SizeBytes = (Get-Item $BackupFile).Length
    Write-Host "[backup-windows] Created backup: $BackupFile ($SizeBytes bytes)" -ForegroundColor Green
} finally {
    if (Test-Path $TmpFile) {
        Remove-Item -Force -Path $TmpFile -ErrorAction SilentlyContinue
    }
}

Write-Host "[backup-windows] Pruning backups older than $RetentionDays days in $BackupDir..."
$Cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupDir -Filter "docupulse-backup-*.zip" -File |
    Where-Object { $_.LastWriteTime -lt $Cutoff } |
    Remove-Item -Force

if ($OffsiteDir) {
    Write-Host "[backup-windows] Copying backup to offsite target '$OffsiteDir'..."
    New-Item -ItemType Directory -Path $OffsiteDir -Force | Out-Null
    $OffsiteTarget = Join-Path $OffsiteDir $BackupFileName
    $OffsiteTmp = "$OffsiteTarget.tmp"
    try {
        Copy-Item -Force -Path $BackupFile -Destination $OffsiteTmp
        Move-Item -Force -Path $OffsiteTmp -Destination $OffsiteTarget
        Get-ChildItem -Path $OffsiteDir -Filter "docupulse-backup-*.zip" -File |
            Where-Object { $_.LastWriteTime -lt $Cutoff } |
            Remove-Item -Force
        Write-Host "[backup-windows] Offsite backup synced: $OffsiteTarget" -ForegroundColor Green
    } finally {
        if (Test-Path $OffsiteTmp) {
            Remove-Item -Force -Path $OffsiteTmp -ErrorAction SilentlyContinue
        }
    }
}

Write-Host "[backup-windows] Completed successfully." -ForegroundColor Cyan
