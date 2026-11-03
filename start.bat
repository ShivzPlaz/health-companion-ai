@echo off
echo ========================================================
echo       GPS SOS Tracking ^& Health Companion Stack
echo ========================================================
echo.
echo [1/2] Starting FastAPI Backend on http://localhost:8000 ...
start "Health Companion Backend" cmd /k "cd /d %~dp0backend && .venv\Scripts\uvicorn.exe main:app --host 0.0.0.0 --port 8000 --reload"

timeout /t 2 /nobreak >nul

echo [2/2] Starting React + Vite Frontend on http://localhost:8080 ...
start "Health Companion Frontend" cmd /k "cd /d %~dp0 && npm run dev"

echo.
echo Both services have been launched:
echo - GPS SOS Dashboard: http://localhost:8080/gps-tracker
echo - Emergency Command Center: http://localhost:8080/emergency
echo - Backend API Docs: http://localhost:8000/docs
echo.
pause

