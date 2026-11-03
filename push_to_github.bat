@echo off
set "PATH=%LOCALAPPDATA%\Programs\Git\cmd;%PATH%"
echo ========================================================
echo         Pushing NexCure-AI to GitHub Repository
echo ========================================================
echo.
echo Remote URL: https://github.com/ShivzPlaz/health-companion-ai.git
echo Branch: main
echo.
git push -u origin main
if %ERRORLEVEL% EQU 0 (
    echo.
    echo ========================================================
    echo  [SUCCESS] Code successfully pushed to GitHub!
    echo  View repository: https://github.com/ShivzPlaz/health-companion-ai
    echo ========================================================
) else (
    echo.
    echo [NOTE] If asked for password, use your GitHub Personal Access Token.
)
echo.
pause
