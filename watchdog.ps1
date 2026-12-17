<#
.SYNOPSIS
    EXNESS 24/7 Watchdog cho laptop treo o nha (Lap 2).
    - Chong Windows tu dong Sleep (SetThreadExecutionState).
    - Tu dong ghi nho Wi-Fi hien tai; neu mat mang se tu ep ket noi lai Wi-Fi khi modem mo lai.
    - Khi mang vua phuc hoi (tu MAT -> CO LAI), tu dong restart Backend de lam sach ket noi Turso/WebSocket.
    - Tu dong kiem tra GitHub moi 5 phut: co commit moi se tu git pull, cai thu vien neu can va restart Backend.
    - Tu dong canh giu Backend (8000) + Frontend (5173), bi vang/treo se tu bat lai.
#>

$root = $PSScriptRoot
$backendPath = Join-Path $root "backend"
$frontendPath = Join-Path $root "frontend"
$uvicornExe = Join-Path $backendPath "venv\Scripts\uvicorn.exe"
$pipExe = Join-Path $backendPath "venv\Scripts\pip.exe"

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

function Get-CurrentWifiProfile {
    try {
        $line = (netsh wlan show interfaces 2>$null) | Select-String '^\s*Profile\s*:\s*(.+)$' | Select-Object -First 1
        if ($line) { return $line.Matches[0].Groups[1].Value.Trim() }
    } catch {}
    return ""
}

function Test-InternetOk {
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $iar = $tcp.BeginConnect("1.1.1.1", 443, $null, $null)
        $ok = $iar.AsyncWaitHandle.WaitOne(4000, $false)
        if ($ok -and $tcp.Connected) {
            $tcp.EndConnect($iar)
            $tcp.Close()
            return $true
        }
        $tcp.Close()
        return $false
    } catch {
        return $false
    }
}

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
    Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -match 'vite.*--port 5173'
    } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    Start-Process powershell `
        -ArgumentList "-NoExit", "-Command", "Set-Location '$frontendPath'; npm run dev" `
        -WindowStyle Minimized | Out-Null
}

function Invoke-GitAutoUpdate {
    try {
        Push-Location $root
        $env:GIT_TERMINAL_PROMPT = "0"
        git fetch origin main --quiet 2>$null
        if ($LASTEXITCODE -ne 0) { return }

        $localSha = (git rev-parse HEAD 2>$null).Trim()
        $remoteSha = (git rev-parse origin/main 2>$null).Trim()
        if (-not $localSha -or -not $remoteSha -or $localSha -eq $remoteSha) {
            return
        }

        $changedFiles = git diff --name-only "$localSha..$remoteSha" 2>$null
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Phat hien code moi tren GitHub! Dang tu dong git pull..." -ForegroundColor Magenta
        git pull --ff-only origin main
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Khong the fast-forward git pull (co thay doi cuc bo)." -ForegroundColor Red
            return
        }

        $changedText = ($changedFiles -join "`n")
        if ($changedText -match 'backend/requirements\.txt') {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Cap nhat thu vien Python (requirements.txt)..." -ForegroundColor Yellow
            & $pipExe install -r (Join-Path $backendPath "requirements.txt") --quiet
        }
        if ($changedText -match 'frontend/package\.json') {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Cap nhat thu vien Frontend (npm install)..." -ForegroundColor Yellow
            Push-Location $frontendPath
            npm install --silent
            Pop-Location
        }
        if ($changedText -match 'backend/') {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Khoi dong lai Backend de ap dung code moi..." -ForegroundColor Green
            Start-BackendProc
            Start-Sleep -Seconds 10
        }
        if ($changedText -match 'frontend/vite\.config\.ts|frontend/package\.json') {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Khoi dong lai Frontend de ap dung cau hinh moi..." -ForegroundColor Green
            Start-FrontendProc
            Start-Sleep -Seconds 4
        }
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Da cap nhat code moi nhat thanh cong ($($remoteSha.Substring(0,7)))!" -ForegroundColor Green
    } catch {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Loi kiem tra GitHub: $_" -ForegroundColor DarkYellow
    } finally {
        Pop-Location
    }
}

$savedWifi = Get-CurrentWifiProfile

# Show LAN / Tailscale URLs for remote viewing from Lap 1 or phone
Write-Host "=================================================================" -ForegroundColor Green
Write-Host " EXNESS 24/7 WATCHDOG (ANTI-SLEEP + AUTO-WIFI + AUTO-GIT-PULL)" -ForegroundColor Green
Write-Host "=================================================================" -ForegroundColor Green
if ($savedWifi) {
    Write-Host "Wi-Fi da ghi nho: $savedWifi" -ForegroundColor Yellow
}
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
if (-not (Test-HttpOk "http://127.0.0.1:8000/api/bots/overview")) {
    Start-BackendProc
    Start-Sleep -Seconds 10
}
if (-not (Test-HttpOk "http://127.0.0.1:5173")) {
    Start-FrontendProc
    Start-Sleep -Seconds 4
}

$beFailCount = 0
$feFailCount = 0
$wasOffline = $false
$cycleCount = 0

try {
    while ($true) {
        $cycleCount++

        # Re-assert anti-sleep every cycle
        [PowerKeepAwake]::SetThreadExecutionState(
            [PowerKeepAwake]::ES_CONTINUOUS -bor [PowerKeepAwake]::ES_SYSTEM_REQUIRED
        ) | Out-Null

        # Check Internet & auto-reconnect Wi-Fi if dropped
        $netOk = Test-InternetOk
        if (-not $netOk) {
            $wasOffline = $true
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] MAT MANG! Dang thu ket noi lai Wi-Fi..." -ForegroundColor Red
            if ($savedWifi) {
                netsh wlan connect name="$savedWifi" 2>$null | Out-Null
            }
            Start-Sleep -Seconds 30
            continue
        } elseif ($wasOffline) {
            $wasOffline = $false
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] MANG DA CO LAI! Khoi dong lai Backend de lam sach ket noi Turso..." -ForegroundColor Green
            Start-BackendProc
            $beFailCount = 0
            Start-Sleep -Seconds 15
        } else {
            if (-not $savedWifi) { $savedWifi = Get-CurrentWifiProfile }
        }

        # Every 5 minutes (~5 cycles), check GitHub for new commits and auto-pull
        if ($cycleCount % 5 -eq 0) {
            Invoke-GitAutoUpdate
        }

        $beOk = Test-HttpOk "http://127.0.0.1:8000/api/bots/overview"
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
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] OK | Net: UP | Backend: UP | Frontend: UP | Keep-Awake: ON" -ForegroundColor DarkGreen
        }

        Start-Sleep -Seconds 60
    }
} finally {
    # Restore normal Windows sleep policy on exit
    [PowerKeepAwake]::SetThreadExecutionState([PowerKeepAwake]::ES_CONTINUOUS) | Out-Null
}
