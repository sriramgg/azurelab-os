@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    where py >nul 2>&1
    if errorlevel 1 (
        python -m venv .venv
    ) else (
        py -3 -m venv .venv
    )
    if errorlevel 1 goto :failure
)
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :failure
echo.
echo AzureLab OS is starting. Open http://127.0.0.1:8000 after startup completes.
echo Press Ctrl+C to stop the server.
".venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
if errorlevel 1 goto :failure
exit /b 0
:failure
echo Startup failed. Check Python installation, dependencies, and whether port 8000 is already in use.
pause
exit /b 1
