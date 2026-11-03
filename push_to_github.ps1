$gitDir = "$env:LOCALAPPDATA\Programs\Git\cmd"
if (Test-Path "$gitDir\git.exe") {
    $env:Path = "$gitDir;$env:Path"
}

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "         Pushing NexCure-AI to GitHub Repository        " -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "Remote URL: https://github.com/ShivzPlaz/health-companion-ai.git" -ForegroundColor Yellow
Write-Host "Branch: main" -ForegroundColor Yellow
Write-Host ""

git push -u origin main
