[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$OpenFirewall,
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"

$AppRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
Set-Location $AppRoot

function Load-DotEnv {
    param([string]$EnvPath)
    if (-not (Test-Path $EnvPath)) { return }
    foreach ($line in Get-Content -Path $EnvPath -Encoding UTF8) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        $idx = $trimmed.IndexOf("=")
        if ($idx -lt 1) { continue }
        $key = $trimmed.Substring(0, $idx).Trim()
        $val = $trimmed.Substring($idx + 1).Trim()
        if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        [Environment]::SetEnvironmentVariable($key, $val, "Process")
    }
}

function Resolve-AppDataDir {
    $rawDataDir = if ($env:DATA_DIR) { $env:DATA_DIR } else { "./data" }
    if ([System.IO.Path]::IsPathRooted($rawDataDir)) {
        return $rawDataDir
    }
    return [System.IO.Path]::GetFullPath((Join-Path $AppRoot $rawDataDir))
}

function Find-CaddyExecutable {
    $candidates = @(
        (Join-Path $AppRoot "deploy\caddy.exe"),
        (Join-Path $AppRoot "caddy.exe")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) { return $candidate }
    }
    $cmd = Get-Command caddy -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Get-LanIpv4Addresses {
    $ips = @()
    try {
        $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object {
                $_.IPAddress -notlike "127.*" -and
                $_.IPAddress -notlike "169.254.*" -and
                $_.AddressState -eq "Preferred"
            } |
            Select-Object -ExpandProperty IPAddress -Unique
    } catch {
        $ips = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
            Where-Object {
                $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and
                $_.IPAddressToString -notlike "127.*" -and
                $_.IPAddressToString -notlike "169.254.*"
            } |
            Select-Object -ExpandProperty IPAddressToString -Unique
    }
    return @($ips)
}

Write-Host "=== DocuPulse Windows LAN HTTPS Launcher ===" -ForegroundColor Cyan

$EnvFile = Join-Path $AppRoot ".env"
if (-not (Test-Path $EnvFile)) {
    Write-Host "[ERROR] Missing '.env' file in '$AppRoot'." -ForegroundColor Red
    Write-Host "Copy '.env.example' to '.env' and generate 64-char hex keys first:" -ForegroundColor Yellow
    Write-Host '  Copy-Item .env.example .env'
    Write-Host '  node -e "console.log(require(''crypto'').randomBytes(32).toString(''hex''))"'
    if (-not $CheckOnly) { exit 1 }
} else {
    Load-DotEnv -EnvPath $EnvFile
}

$ResolvedDataDir = Resolve-AppDataDir
if ($AppRoot -match 'OneDrive' -or $ResolvedDataDir -match 'OneDrive') {
    Write-Host ""
    Write-Host "[WARNING] OneDrive sync path detected!" -ForegroundColor Yellow
    Write-Host "  App Path : $AppRoot" -ForegroundColor Yellow
    Write-Host "  Data Dir : $ResolvedDataDir" -ForegroundColor Yellow
    Write-Host "  Running live SQLite WAL databases inside a OneDrive-synced folder can cause file locking and sync conflicts." -ForegroundColor Yellow
    Write-Host "  For production, install DocuPulse in a non-OneDrive directory (e.g. C:\Apps\DocuPulse) or set DATA_DIR=C:\DocuPulseData in .env." -ForegroundColor Yellow
    Write-Host ""
}

if ($env:SESSION_SECRET -like "replace-with-*" -or $env:FILE_ENCRYPTION_KEY -like "replace-with-*") {
    Write-Host "[WARNING] Default placeholder secrets detected in '.env'. Replace SESSION_SECRET and FILE_ENCRYPTION_KEY before production use!" -ForegroundColor Yellow
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    Write-Host "[ERROR] Node.js ('node') is required (v22+ recommended) and was not found in PATH." -ForegroundColor Red
    exit 1
}

$StandaloneDir = Join-Path $AppRoot ".next\standalone"
$StandaloneServer = Join-Path $StandaloneDir "server.js"

if (-not $CheckOnly) {
    if (-not $SkipBuild -or -not (Test-Path $StandaloneServer)) {
        Write-Host "[1/4] Building Next.js standalone production bundle..." -ForegroundColor Cyan
        & npm run build
        if ($LASTEXITCODE -ne 0) {
            throw "npm run build failed with exit code $LASTEXITCODE"
        }
    }

    if (-not (Test-Path $StandaloneServer)) {
        throw "Expected standalone server not found at '$StandaloneServer'. Run 'npm run build' first."
    }

    Write-Host "[2/4] Syncing .next/static and public/ assets into standalone runtime..." -ForegroundColor Cyan
    $StandaloneNextStatic = Join-Path $StandaloneDir ".next\static"
    $SourceStatic = Join-Path $AppRoot ".next\static"
    if (Test-Path $SourceStatic) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $StandaloneNextStatic) -Force | Out-Null
        if (Test-Path $StandaloneNextStatic) { Remove-Item -Recurse -Force $StandaloneNextStatic }
        Copy-Item -Recurse -Force -Path $SourceStatic -Destination $StandaloneNextStatic
    }

    $StandalonePublic = Join-Path $StandaloneDir "public"
    $SourcePublic = Join-Path $AppRoot "public"
    if (Test-Path $SourcePublic) {
        if (Test-Path $StandalonePublic) { Remove-Item -Recurse -Force $StandalonePublic }
        Copy-Item -Recurse -Force -Path $SourcePublic -Destination $StandalonePublic
    }
}

$RuleName = "DocuPulse HTTPS (TCP 443)"
$ExistingRule = Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue
if ($OpenFirewall) {
    if (-not $ExistingRule) {
        try {
            New-NetFirewallRule `
                -DisplayName $RuleName `
                -Direction Inbound `
                -Protocol TCP `
                -LocalPort 443 `
                -Action Allow `
                -Profile Private,Domain | Out-Null
            Write-Host "[Firewall] Created inbound Windows Firewall rule: '$RuleName'" -ForegroundColor Green
        } catch {
            Write-Host "[Firewall] Unable to add TCP 443 rule (Administrator privileges required). Run in an elevated PowerShell:" -ForegroundColor Yellow
            Write-Host '  New-NetFirewallRule -DisplayName "DocuPulse HTTPS (TCP 443)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Private,Domain'
        }
    } else {
        Write-Host "[Firewall] Inbound rule '$RuleName' is already present." -ForegroundColor Green
    }
} elseif (-not $ExistingRule) {
    Write-Host "[Firewall] Note: TCP 443 rule '$RuleName' not found. Re-run with -OpenFirewall (as Administrator) or run:" -ForegroundColor Yellow
    Write-Host '  New-NetFirewallRule -DisplayName "DocuPulse HTTPS (TCP 443)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Private,Domain'
}

$CaddyExe = Find-CaddyExecutable
if (-not $CaddyExe) {
    Write-Host ""
    Write-Host "[ERROR] 'caddy.exe' was not found in '$AppRoot\deploy\caddy.exe', '$AppRoot\caddy.exe', or PATH." -ForegroundColor Red
    Write-Host "Install Caddy for Windows using one of:" -ForegroundColor Yellow
    Write-Host "  1) winget install CaddyServer.Caddy"
    Write-Host "  2) Download caddy_windows_amd64.exe from https://caddyserver.com/download and save it as:"
    Write-Host "     $AppRoot\deploy\caddy.exe"
    if (-not $CheckOnly) { exit 1 }
}

$LanIps = Get-LanIpv4Addresses
$CaddyRootCert = Join-Path $env:APPDATA "Caddy\pki\authorities\local\root.crt"

Write-Host ""
Write-Host "=== LAN Access & Certificate Trust Info ===" -ForegroundColor Cyan
Write-Host "  Localhost URL : https://localhost"
Write-Host "  Hostname URL  : https://$($env:COMPUTERNAME.ToLowerInvariant())"
foreach ($ip in $LanIps) {
    Write-Host "  LAN IP URL    : https://$ip" -ForegroundColor Green
}
Write-Host ""
$CaddyDisplay = if ($CaddyExe) { $CaddyExe } else { 'caddy.exe' }
Write-Host "Caddy Internal Root CA (trust once on LAN client devices):" -ForegroundColor Yellow
Write-Host "  Cert Path     : $CaddyRootCert"
Write-Host "  Host Trust    : `"$CaddyDisplay`" trust"
Write-Host "  Windows Client: Double-click root.crt -> Local Machine -> Trusted Root Certification Authorities"
Write-Host "  iOS / iPadOS  : Install profile -> Settings -> General -> About -> Certificate Trust Settings"
Write-Host "  Android       : Settings -> Security -> Encryption & credentials -> Install CA certificate"
Write-Host ""

if ($CheckOnly) {
    Write-Host "[CheckOnly] Pre-flight check complete." -ForegroundColor Cyan
    exit 0
}

$CaddyfilePath = Join-Path $AppRoot "deploy\Caddyfile"
if (-not (Test-Path $CaddyfilePath)) {
    throw "Caddyfile not found at '$CaddyfilePath'."
}

$env:NODE_ENV = "production"
$env:PORT = "3000"
$env:HOSTNAME = "127.0.0.1"
$env:TZ = if ($env:TZ) { $env:TZ } else { "Asia/Bangkok" }
$env:DATA_DIR = $ResolvedDataDir
$env:COOKIE_SECURE = "true"

Write-Host "[3/4] Starting DocuPulse Next.js server on 127.0.0.1:3000 (DATA_DIR=$ResolvedDataDir)..." -ForegroundColor Cyan
$NodeProcess = Start-Process -FilePath $NodeCmd.Source `
    -ArgumentList @($StandaloneServer) `
    -WorkingDirectory $AppRoot `
    -PassThru `
    -NoNewWindow

try {
    $healthy = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($NodeProcess.HasExited) {
            throw "DocuPulse Node server exited unexpectedly with code $($NodeProcess.ExitCode)."
        }
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 2
            if ($resp.status -eq "ok") {
                $healthy = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $healthy) {
        throw "Timed out waiting for http://127.0.0.1:3000/api/health to report status=ok."
    }

    Write-Host "[4/4] Starting Caddy HTTPS reverse proxy (:443 -> 127.0.0.1:3000)..." -ForegroundColor Green
    Write-Host "Press Ctrl+C to stop both Caddy and DocuPulse." -ForegroundColor Gray
    & $CaddyExe run --config $CaddyfilePath --adapter caddyfile
} finally {
    if ($NodeProcess -and -not $NodeProcess.HasExited) {
        Write-Host "Stopping DocuPulse Node server (PID $($NodeProcess.Id))..." -ForegroundColor Yellow
        Stop-Process -Id $NodeProcess.Id -Force -ErrorAction SilentlyContinue
    }
}
