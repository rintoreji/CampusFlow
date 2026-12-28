@echo off
setlocal
python "%~dp0launch.py"
if errorlevel 1 (
    echo.
    echo CampusFlow could not start. Keep this message for troubleshooting.
    pause
)
