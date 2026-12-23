@echo off
rem Restarts the VoiceLink background task. Asks for administrator rights.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -Verb RunAs -FilePath '%~f0'" & exit /b)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ". '%~dp0scripts\stop.ps1'; Start-ScheduledTask -TaskName VoiceLink; Write-Host 'VoiceLink restarted.'"
timeout /t 3 >nul
