@echo off
title GreenEye - AI Anti-Littering Surveillance System
cd /d "%~dp0"
echo Starting GreenEye (Backend + AI Service)...
start "" http://localhost:5000
node backend\server.js
pause
