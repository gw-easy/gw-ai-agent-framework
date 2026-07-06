@echo off
echo 🚀 AI Agent Framework - Installation Script
echo ===========================================
echo.

REM 检查Node.js
echo Checking Node.js version...
node --version >nul 2>&1
if errorlevel 1 (
    echo ❌ Error: Node.js is not installed
    exit /b 1
)
echo ✅ Node.js found
echo.

REM 安装根目录依赖
echo Installing root dependencies...
call npm install
echo.

REM 安装shared依赖
echo Installing shared package dependencies...
cd shared
call npm install
cd ..
echo.

REM 安装client依赖
echo Installing client dependencies...
cd client
call npm install
cd ..
echo.

REM 安装server依赖
echo Installing server dependencies...
cd server
call npm install
cd ..
echo.

REM 创建必要的目录
echo Creating required directories...
if not exist "data\specs" mkdir "data\specs"
if not exist "skills" mkdir "skills"
echo.

echo ✅ Installation complete!
echo.
echo Next steps:
echo   1. Copy environment files:
echo      copy client\.env.example client\.env
echo      copy server\.env.example server\.env
echo.
echo   2. Start development servers:
echo      npm run dev
echo.
echo   3. Open http://localhost:5173 in your browser
echo.
pause
