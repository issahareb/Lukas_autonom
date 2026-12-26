@echo off
rem SPDX-License-Identifier: AGPL-3.0-only
setlocal
cd /d "%~dp0" || exit /b 1
where py.exe >nul 2>nul
if errorlevel 1 (
  python.exe -B desktop.py
) else (
  py.exe -3 -B desktop.py
)
if errorlevel 1 echo Demo nicht abgeschlossen. Bitte Windows und Python 3.11+ ^(64 Bit^) pruefen.
pause
