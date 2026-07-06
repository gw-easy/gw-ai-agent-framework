@echo off
REM ========================================
REM 验证 MCP Proxy 路径修复
REM ========================================

echo.
echo ========================================
echo    验证 MCP Proxy 路径修复
echo ========================================
echo.

echo [1/2] 测试后端 API 端点...
echo.
call node test-mcp-proxy-paths.js

echo.
echo ----------------------------------------
echo.

echo [2/2] 检查前端代码...
echo.
findstr /C:"/api/mcp/proxy" client\src\services\transports\StdioTransport.ts
if %ERRORLEVEL% EQU 0 (
    echo.
    echo ✅ 前端代码已更新为正确的路径
) else (
    echo.
    echo ❌ 未找到正确的路径，可能修复失败
)

echo.
echo ========================================
echo    验证完成
echo ========================================
echo.
echo 下一步:
echo   1. 刷新浏览器页面 (Ctrl+F5 强制刷新)
echo   2. 访问 http://localhost:5173/mcp
echo   3. 尝试连接 MCP Server
echo   4. 应该不会再出现 404 错误
echo.

pause
