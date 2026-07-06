#!/usr/bin/env node
/**
 * 诊断 MCP Server 启动问题
 */

const { spawn } = require('child_process');
const path = require('path');

console.log('\n🔍 MCP Server 启动诊断\n');

// 测试 1: 检查 npx 是否可用
console.log('测试 1: 检查 npx 命令');
try {
  const npxTest = spawn('npx', ['--version']);
  
  npxTest.stdout.on('data', (data) => {
    console.log(`   ✅ npx 版本: ${data.toString().trim()}`);
  });
  
  npxTest.stderr.on('data', (data) => {
    console.log(`   ⚠️  npx stderr: ${data.toString().trim()}`);
  });
  
  npxTest.on('close', (code) => {
    if (code === 0) {
      console.log('   ✅ npx 命令可用\n');
      testNpxWithArgs();
    } else {
      console.log(`   ❌ npx 命令失败，退出码: ${code}\n`);
      console.log('   建议: 确保 Node.js 已正确安装并添加到 PATH\n');
    }
  });
  
  npxTest.on('error', (error) => {
    console.log(`   ❌ npx 命令找不到: ${error.message}\n`);
    console.log('   建议:');
    console.log('   1. 检查 Node.js 是否已安装');
    console.log('   2. 检查 npx 是否在 PATH 中');
    console.log('   3. 尝试运行: where npx\n');
  });
} catch (error) {
  console.log(`   ❌ 错误: ${error.message}\n`);
}

// 测试 2: 使用正确的参数格式测试 npx
function testNpxWithArgs() {
  console.log('测试 2: 测试 npx 带参数的调用');
  
  // 正确的参数格式（数组）
  const correctArgs = [
    '-y',
    '@modelcontextprotocol/server-filesystem',
    '--help'
  ];
  
  console.log(`   命令: npx`);
  console.log(`   参数: ${JSON.stringify(correctArgs)}\n`);
  
  const proc = spawn('npx', correctArgs, {
    stdio: ['pipe', 'pipe', 'pipe']
  });
  
  let stdout = '';
  let stderr = '';
  
  proc.stdout.on('data', (data) => {
    stdout += data.toString();
  });
  
  proc.stderr.on('data', (data) => {
    stderr += data.toString();
  });
  
  proc.on('close', (code) => {
    if (code === 0 || stdout.includes('Usage') || stdout.includes('help')) {
      console.log('   ✅ npx 可以正常执行命令\n');
      testWrongArgsFormat();
    } else {
      console.log(`   ⚠️  npx 执行结果: 退出码 ${code}`);
      if (stderr) {
        console.log(`   错误输出: ${stderr.substring(0, 200)}\n`);
      }
      testWrongArgsFormat();
    }
  });
  
  proc.on('error', (error) => {
    console.log(`   ❌ 执行失败: ${error.message}\n`);
    testWrongArgsFormat();
  });
  
  // 设置超时
  setTimeout(() => {
    proc.kill();
    console.log('   ⏱️  超时，终止进程\n');
    testWrongArgsFormat();
  }, 10000);
}

// 测试 3: 模拟错误的参数格式
function testWrongArgsFormat() {
  console.log('测试 3: 模拟错误的参数格式（所有参数作为一个字符串）');
  
  // 错误的参数格式（整个作为一个参数）
  const wrongArgs = [
    '"-y", "@modelcontextprotocol/server-filesystem", "D:\\test"'
  ];
  
  console.log(`   命令: npx`);
  console.log(`   参数: ${JSON.stringify(wrongArgs)} ← 这是错误的！\n`);
  
  const proc = spawn('npx', wrongArgs, {
    stdio: ['pipe', 'pipe', 'pipe']
  });
  
  proc.on('error', (error) => {
    console.log(`   ❌ 预期错误: ${error.code}\n`);
    console.log('   这证明了参数必须是数组，而不是单个字符串\n');
    showSolution();
  });
  
  proc.on('close', (code) => {
    console.log(`   退出码: ${code}（应该非零）\n`);
    showSolution();
  });
  
  setTimeout(() => {
    proc.kill();
    showSolution();
  }, 5000);
}

// 显示解决方案
function showSolution() {
  console.log('========================================');
  console.log('   解决方案');
  console.log('========================================\n');
  
  console.log('问题原因:');
  console.log('1. 参数格式错误 - 所有参数被当作一个字符串传递');
  console.log('2. npx 可能不在 PATH 中\n');
  
  console.log('修复方法:\n');
  
  console.log('方法 1: 在前端界面正确输入参数');
  console.log('--------');
  console.log('在"参数"文本框中，每行输入一个参数:');
  console.log('');
  console.log('-y');
  console.log('@modelcontextprotocol/server-filesystem');
  console.log('D:\\AI_file\\agent-test\\document');
  console.log('');
  console.log('不要这样写:');
  console.log('-y, @modelcontextprotocol/server-filesystem, D:\\...  ← 错误！\n');
  
  console.log('方法 2: 使用绝对路径调用 npx');
  console.log('--------');
  console.log('如果 npx 不在 PATH 中，可以使用完整路径:');
  console.log('');
  console.log('命令: C:\\Program Files\\nodejs\\npx.cmd');
  console.log('或: C:\\Program Files\\nodejs\\npx.exe\n');
  
  console.log('方法 3: 全局安装后直接使用');
  console.log('--------');
  console.log('先全局安装:');
  console.log('npm install -g @modelcontextprotocol/server-filesystem');
  console.log('');
  console.log('然后配置:');
  console.log('命令: mcp-server-filesystem');
  console.log('参数: D:\\AI_file\\agent-test\\document\n');
  
  console.log('验证步骤:');
  console.log('1. 打开命令行');
  console.log('2. 运行: where npx');
  console.log('3. 如果找到，复制完整路径');
  console.log('4. 在 MCP 配置中使用该路径作为命令\n');
}
