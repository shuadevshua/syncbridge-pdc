@echo off
title SyncBridge PDC 3D UI Launcher
echo Starting FastAPI WebSocket Bridge (http://127.0.0.1:8000)...
start "SyncBridge FastAPI Bridge" cmd /k "cd /d "%~dp0" && python ui_bridge\api.py"

echo Starting Vite 3D Frontend (http://localhost:5173)...
start "SyncBridge Vite 3D UI" cmd /k "cd /d "%~dp0frontend" && npm run dev"

timeout /t 3 /nobreak >nul
start http://localhost:5173
echo Done! Both servers are running.
