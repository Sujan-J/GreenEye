@echo off
title GreenEye + Phone HTTPS Tunnel
cd /d "%~dp0"

where cloudflared >nul 2>&1
if errorlevel 1 (
    echo cloudflared not found. Installing via winget...
    winget install Cloudflare.cloudflared
)

echo Starting GreenEye Backend + AI Service in background window...
start "GreenEye Server" cmd /k "cd /d ""%~dp0"" && node backend\server.js"

echo Waiting 4 seconds for server startup...
timeout /t 4 /nobreak >nul

echo Starting Cloudflare HTTPS Tunnel for iPhone / Android access...
cloudflared tunnel --url http://localhost:5000
pause
