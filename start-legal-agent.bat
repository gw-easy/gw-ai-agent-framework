@echo off
chcp 65001 >nul
echo ========================================
echo   Lawyer Agent - Quick Start
echo ========================================
echo.

REM Check if dependencies are installed
if not exist "node_modules" (
    echo [INFO] First run, installing dependencies...
    call install.bat
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed
        pause
        exit /b 1
    )
    echo.
)

REM Create environment files
if not exist "client\.env" (
    echo [INFO] Creating client environment config...
    copy client\.env.example client\.env >nul
)

if not exist "server\.env" (
    echo [INFO] Creating server environment config...
    copy server\.env.example server\.env >nul
)

echo [OK] Preparation complete!
echo.
echo [START] Starting Lawyer Agent...
echo.
echo Frontend: http://localhost:5173
echo Backend:  http://localhost:3000
echo.
echo [NOTE] Two terminal windows will open:
echo   - Backend server (port 3000)
echo   - Frontend dev server (port 5173)
echo.
echo Press Ctrl+C in each window to stop
echo.

REM Start backend and frontend in separate windows
start "Backend Server" cmd /c "cd /d %~dp0server ^&^& npm run dev"
timeout /t 3 /nobreak >nul
start "Frontend Server" cmd /c "cd /d %~dp0client ^&^& npm run dev"

echo.
echo [OK] Services started!
echo.
echo Please visit: http://localhost:5173/chat
echo.
pause
