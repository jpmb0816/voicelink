@echo off
setlocal
cd /d "%~dp0"
title VoiceLink Qwen Server
set NODE_OPTIONS=
set NODE_PATH=
"%~dp0node.exe" "%~dp0server.js"
if errorlevel 1 pause
