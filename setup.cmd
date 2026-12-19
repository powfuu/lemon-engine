@echo off
rem Lemon Engine - one-click Windows setup. Double-click this file.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-setup.ps1" %*
echo.
pause
