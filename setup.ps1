$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

Write-Host "=== EXNESS Algo Terminal - First-Time Setup ===" -ForegroundColor Cyan

# 1. Check Python & Node
Write-Host "[1/4] Kiem tra Python va Node.js..." -ForegroundColor Yellow
python --version
node --version
npm --version

# 2. Backend Python venv + dependencies
Write-Host "[2/4] Cai dat moi truong Backend (Python venv)..." -ForegroundColor Yellow
$backendPath = Join-Path $root "backend"
Push-Location $backendPath
if (-not (Test-Path "venv")) {
    python -m venv venv
}
.\venv\Scripts\python.exe -m pip install --upgrade pip
.\venv\Scripts\pip.exe install -r requirements.txt

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Da tao file backend\.env tu .env.example. Hay dan GEMINI_API_KEY vao file nay!" -ForegroundColor Magenta
}
Pop-Location

# 3. Frontend npm install
Write-Host "[3/4] Cai dat thu vien Frontend (npm install)..." -ForegroundColor Yellow
$frontendPath = Join-Path $root "frontend"
Push-Location $frontendPath
npm install
Pop-Location

# 4. Done
Write-Host "[4/4] Hoan tat cai dat!" -ForegroundColor Green
Write-Host "Buoc tiep theo:" -ForegroundColor Cyan
Write-Host "  1. Mo file backend\.env va dan GEMINI_API_KEY cua ban (hoac copy tu may cu)."
Write-Host "  2. (Neu dung MT5) Mo MetaTrader 5, dang nhap Exness Demo va bat nut 'Algo Trading'."
Write-Host "  3. Chay lenh: .\start.ps1"
