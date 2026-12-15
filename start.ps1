$root = $PSScriptRoot
Write-Host "Starting EXNESS Algo Terminal (Backend + Frontend)..." -ForegroundColor Yellow

$backendPath = Join-Path $root "backend"
$frontendPath = Join-Path $root "frontend"

if (-not (Test-Path (Join-Path $backendPath "venv\Scripts\uvicorn.exe"))) {
    Write-Host "Chua thay moi truong Python venv. Hay chay .\setup.ps1 truoc!" -ForegroundColor Red
    exit 1
}

$backendJob = Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$backendPath'; .\venv\Scripts\uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload" -PassThru
$frontendJob = Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$frontendPath'; npm run dev" -PassThru

Write-Host "Backend:  http://127.0.0.1:8000" -ForegroundColor Green
Write-Host "Frontend: http://localhost:5173" -ForegroundColor Cyan
