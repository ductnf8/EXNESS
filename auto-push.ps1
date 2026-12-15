param(
    [string]$Message = ""
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$remote = git remote 2>$null
if (-not $remote) {
    Write-Host "Chua cau hinh Git remote (origin). Hay chay: git remote add origin <URL_REPO>" -ForegroundColor Red
    exit 1
}

$changes = git status --porcelain
if (-not $changes) {
    Write-Host "Khong co thay doi nao moi de push." -ForegroundColor Gray
    exit 0
}

if ([string]::IsNullOrWhiteSpace($Message)) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $Message = "chore: auto-sync $ts"
}

git add -A
git commit -m $Message
git push origin HEAD

Write-Host "Da push code thanh cong len GitHub!" -ForegroundColor Green
