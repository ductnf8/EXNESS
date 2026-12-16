<#
.SYNOPSIS
    EXNESS 24/7 Watchdog cho laptop treo o nha (Lap 2).
    - Chong Windows tu dong Sleep (SetThreadExecutionState).
    - Tu dong bat va canh giu Backend (8000) + Frontend (5173).
    - Neu Backend/Frontend bi vang hoac treo, tu dong khoi dong lai.
#>

$root = $PSScriptRoot
$backendPath = Join-Path $root "backend"
$frontendPath = Join-Path $root "frontend"
$uvicornExe = Join-Path $backendPath "venv\Scripts\uvicorn.exe"

if (-not (Test-Path $uvicornExe)) {
    Write-Host "Chua thay Python venv. Hay chay .\setup.ps1 truoc!" -ForegroundColor Red
    exit 1
}

# 1. Prevent Windows Sleep while this watchdog is running (screen may still turn off to save power)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PowerKeepAwake {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern uint SetThreadExecutionState(uint esFlags);
    public const uint ES_CONTINUOUS       = 0x80000000;
    public const uint ES_SYSTEM_REQUIRED  = 0x00000001;
}
"@
[PowerKeepAwake]::SetThreadExecutionState(
    [PowerKeepAwake]::ES_CONTINUOUS -bor [PowerKeepAwake]::ES_SYSTEM_REQUIRED
) | Out-Null

function Test-HttpOk([string]$Url) {
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
        return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400)
    } catch {
        return $false
    }
}

function Start-BackendProc {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Khoi dong Backend (port 8000)..." -ForegroundColor Yellow
    Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -match 'uvicorn\.exe.*app\.main:app'
    } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    Start-Process -FilePath $uvicornExe `
        -ArgumentList "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
        -WorkingDirectory $backendPath `
        -WindowStyle Minimized | Out-Null
}

function Start-FrontendProc {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Khoi dong Frontend (port 5173)..." -ForegroundColor Cyan
    Start-Process powershell `
        -ArgumentList "-NoExit", "-Command", "Set-Location '$frontendPath'; npm run dev" `
        -WindowStyle Minimized | Out-Null
}

# Show LAN / Tailscale URLs for remote viewing from Lap 1 or phone
Write-Host "====================================================" -ForegroundColor Green
Write-Host " EXNESS 24/7 WATCHDOG DANG CHAY (CHONG SLEEP: BAT)" -ForegroundColor Green
Write-Host "====================================================" -ForegroundColor Green
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -ExpandProperty IPAddress -Unique
Write-Host "Local:  http://localhost:5173" -ForegroundColor Cyan
foreach ($ip in $ips) {
    Write-Host "Remote: http://${ip}:5173" -ForegroundColor Cyan
}
Write-Host "Giu cua so nay mo (co the thu nho). Nhan Ctrl+C de dung." -ForegroundColor Gray
Write-Host ""

# Initial launch if not already up
if (-not (Test-HttpOk "http://127.0.0.1:8000/docs")) {
    Start-BackendProc
    Start-Sleep -Seconds 10
}
if (-not (Test-HttpOk "http://127.0.0.1:5173")) {
    Start-FrontendProc
    Start-Sleep -Seconds 4
}

$beFailCount = 0
$feFailCount = 0

try {
    while ($true) {
        # Re-assert anti-sleep every cycle
        [PowerKeepAwake]::SetThreadExecutionState(
            [PowerKeepAwake]::ES_CONTINUOUS -bor [PowerKeepAwake]::ES_SYSTEM_REQUIRED
        ) | Out-Null

        $beOk = Test-HttpOk "http://127.0.0.1:8000/docs"
        $feOk = Test-HttpOk "http://127.0.0.1:5173"

        if ($beOk) {
            $beFailCount = 0
        } else {
            $beFailCount++
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] CANH BAO: Backend khong phan hoi (lan $beFailCount/2)" -ForegroundColor Red
            if ($beFailCount -ge 2) {
                Start-BackendProc
                $beFailCount = 0
                Start-Sleep -Seconds 15
            }
        }

        if ($feOk) {
            $feFailCount = 0
        } else {
            $feFailCount++
            if ($feFailCount -ge 2) {
                Start-FrontendProc
                $feFailCount = 0
            }
        }

        if ($beOk -and $feOk) {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] OK | Backend: UP | Frontend: UP | Keep-Awake: ON" -ForegroundColor DarkGreen
        }

        Start-Sleep -Seconds 60
    }
} finally {
    # Restore normal Windows sleep policy on exit
    [PowerKeepAwake]::SetThreadExecutionState([PowerKeepAwake]::ES_CONTINUOUS) | Out-Null
}
