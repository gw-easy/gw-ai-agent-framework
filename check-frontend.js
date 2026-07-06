#!/usr/bin/env node
/**
 * 前端功能快速验证脚本
 * 
 * 检查前端页面是否可以正常访问和交互
 */

const http = require('http');

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

function log(color, message) {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

async function checkPage(url, name) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      let data = '';
      
      res.on('data', (chunk) => {
        data += chunk;
      });
      
      res.on('end', () => {
        if (res.statusCode === 200 && data.includes('<!DOCTYPE html>')) {
          log('green', `✅ ${name} - 可访问 (${url})`);
          resolve(true);
        } else {
          log('red', `❌ ${name} - 无法访问 (${url})`);
          resolve(false);
        }
      });
    });
    
    req.on('error', (error) => {
      log('red', `❌ ${name} - 连接失败: ${error.message}`);
      resolve(false);
    });
    
    req.setTimeout(5000, () => {
      req.destroy();
      log('red', `❌ ${name} - 超时`);
      resolve(false);
    });
  });
}

async function runFrontendCheck() {
  log('yellow', '\n========================================');
  log('yellow', '   前端功能快速验证');
  log('yellow', '========================================\n');

  const pages = [
    { url: 'http://localhost:5173', name: '首页' },
    { url: 'http://localhost:5173/specs', name: 'Spec 管理' },
    { url: 'http://localhost:5173/skills', name: 'Skills 管理' },
    { url: 'http://localhost:5173/mcp', name: 'MCP 管理' },
    { url: 'http://localhost:5173/chat', name: '聊天界面' }
  ];

  let passed = 0;
  let failed = 0;

  for (const page of pages) {
    const result = await checkPage(page.url, page.name);
    if (result) {
      passed++;
    } else {
      failed++;
    }
  }

  log('yellow', '\n========================================');
  log('yellow', '   验证结果');
  log('yellow', '========================================\n');

  log('green', `✅ 可访问: ${passed}/${pages.length}`);
  
  if (failed > 0) {
    log('red', `❌ 不可访问: ${failed}/${pages.length}\n`);
    log('yellow', '提示: 请确保前端开发服务器正在运行\n');
    log('blue', '启动命令: npm run dev:client\n');
  } else {
    log('green', '\n🎉 所有页面都可正常访问！\n');
  }

  // 检查后端 API
  log('cyan', '检查后端 API...\n');
  const apiResult = await checkPage('http://localhost:3000/api/mcp/servers', 'MCP API');
  
  if (apiResult) {
    log('green', '✅ 后端 API 正常\n');
  } else {
    log('red', '❌ 后端 API 异常\n');
    log('blue', '启动命令: npm run dev:server\n');
  }

  // 总结
  log('yellow', '========================================');
  log('yellow', '   下一步操作建议');
  log('yellow', '========================================\n');

  if (passed === pages.length && apiResult) {
    log('green', '✅ 前后端服务都正常运行！\n');
    log('cyan', '您现在可以:\n');
    log('blue', '1. 打开浏览器访问: http://localhost:5173/mcp');
    log('blue', '2. 创建 MCP Server 配置');
    log('blue', '3. 点击"连接"按钮测试真实连接');
    log('blue', '4. 查看详细的使用指南: MCP_TESTING_GUIDE.md\n');
  } else {
    log('yellow', '⚠️  部分服务未运行，请先启动相关服务\n');
  }
}

runFrontendCheck().catch(error => {
  log('red', `检查出错: ${error.message}`);
  console.error(error);
});
