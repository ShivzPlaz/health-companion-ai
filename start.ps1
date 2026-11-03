Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "       GPS SOS Tracking & Health Companion Stack        " -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

$rootDir = $PSScriptRoot
$backendDir = Join-Path $rootDir "backend"

Write-Host "▶ Starting Backend (FastAPI on http://localhost:8000)..." -ForegroundColor Green
$backendProcess = Start-Process -FilePath "cmd.exe" -ArgumentList "/k cd /d `"$backendDir`" && .venv\Scripts\uvicorn.exe main:app --host 0.0.0.0 --port 8000 --reload" -PassThru

Start-Sleep -Seconds 2

Write-Host "▶ Starting Frontend (Vite on http://localhost:8080)..." -ForegroundColor Green
$frontendProcess = Start-Process -FilePath "cmd.exe" -ArgumentList "/k cd /d `"$rootDir`" && npm run dev" -PassThru

Write-Host ""
Write-Host "Both services are running:" -ForegroundColor Yellow
Write-Host " - GPS SOS Tracker: http://localhost:8080/gps-tracker" -ForegroundColor Cyan
Write-Host " - Emergency Center: http://localhost:8080/emergency" -ForegroundColor Cyan
Write-Host " - Backend API: http://localhost:8000/docs" -ForegroundColor Cyan
Write-Host ""

