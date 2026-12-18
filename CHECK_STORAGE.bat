@echo off
setlocal
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 (
  python -u windows.py check
) else (
  py -3 -u windows.py check
)
if errorlevel 1 (
  echo See the error above and docs/troubleshooting.md.
  pause
  exit /b 1
)
pause
