@echo off
set ARDUINO_CLI=%LOCALAPPDATA%\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe

if not exist "%ARDUINO_CLI%" (
    echo Arduino CLI not found in default path. Please open arduino\gps_sos_tracker\gps_sos_tracker.ino in Arduino IDE to upload.
    exit /b 1
)

set PORT=%1
if "%PORT%"=="" (
    echo ========================================================
    echo             Arduino Sketch Uploader
    echo ========================================================
    echo Usage: upload_arduino.bat COM_PORT
    echo Example: upload_arduino.bat COM3
    echo.
    echo Detected serial ports:
    "%ARDUINO_CLI%" board list
    exit /b 1
)

echo Compiling and uploading to %PORT%...
"%ARDUINO_CLI%" compile --fqbn arduino:avr:uno "%~dp0arduino\gps_sos_tracker" --upload -p %PORT%
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [SUCCESS] Sketch uploaded successfully!
    echo NOTE: Close Arduino IDE Serial Monitor before running the Python backend.
) else (
    echo.
    echo [ERROR] Upload failed. Check the COM port and ensure no other program is using it.
)

