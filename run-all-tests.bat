@echo off
REM ========================================
REM MCP 真实连接功能 - 一键测试脚本
REM ========================================

echo.
echo ========================================
echo    MCP 真实连接功能 - 一键测试
echo ========================================
echo.

REM 检查 Node.js
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [错误] 未找到 Node.js，请先安装 Node.js
    pause
    exit /b 1
)

echo [1/4] 检查 Node.js...
node --version
echo.

REM 运行后端 API 测试
echo [2/4] 运行后端 API 测试...
echo.
call node test-mcp.js
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [警告] 后端 API 测试失败，请检查后端服务是否运行
    echo.
)

echo.
echo ----------------------------------------
echo.

REM 运行协议通信测试
echo [3/4] 运行协议通信测试...
echo.
call node test-mcp-protocol.js
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [警告] 协议通信测试失败
    echo.
)

echo.
echo ----------------------------------------
echo.

REM 运行前端验证
echo [4/4] 运行前端页面验证...
echo.
call node check-frontend.js
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [警告] 前端验证失败，请检查前端服务是否运行
    echo.
)

echo.
echo ========================================
echo    测试完成！
echo ========================================
echo.
echo 查看详细报告:
echo   - MCP_TEST_REPORT.md (完整测试报告)
echo   - MCP_TESTING_GUIDE.md (手动测试指南)
echo   - MCP_REAL_CONNECTION_GUIDE.md (使用指南)
echo.
echo 下一步:
echo   1. 打开浏览器访问: http://localhost:5173/mcp
echo   2. 创建 MCP Server 配置
echo   3. 点击"连接"按钮测试真实连接
echo.

pause
