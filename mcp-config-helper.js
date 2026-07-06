#!/usr/bin/env node
/**
 * MCP Server 配置助手
 * 
 * 帮助用户生成正确的 MCP Server 配置
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question) {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      resolve(answer.trim());
    });
  });
}

async function main() {
  console.log('\n========================================');
  console.log('   MCP Server 配置助手');
  console.log('========================================\n');

  // 1. 选择服务器类型
  console.log('请选择 MCP Server 类型:');
  console.log('1. Filesystem Server (文件系统访问)');
  console.log('2. Git Server (Git 仓库操作)');
  console.log('3. GitHub Server (GitHub API)');
  console.log('4. 自定义 Server');
  
  const type = await ask('\n请输入选项 (1-4): ');

  let config = {};

  switch (type) {
    case '1':
      config = await createFilesystemConfig();
      break;
    case '2':
      config = await createGitConfig();
      break;
    case '3':
      config = await createGitHubConfig();
      break;
    case '4':
      config = await createCustomConfig();
      break;
    default:
      console.log('无效的选项');
      rl.close();
      return;
  }

  // 显示配置
  console.log('\n========================================');
  console.log('   生成的配置');
  console.log('========================================\n');
  console.log(JSON.stringify(config, null, 2));

  // 询问是否保存
  const save = await ask('\n是否保存到文件? (y/n): ');
  if (save.toLowerCase() === 'y') {
    const filename = `${config.id}.json`;
    const filepath = path.join(__dirname, 'data', 'mcp-servers', filename);
    
    // 确保目录存在
    const dir = path.dirname(filepath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    fs.writeFileSync(filepath, JSON.stringify(config, null, 2));
    console.log(`✅ 配置已保存到: ${filepath}`);
  }

  console.log('\n下一步:');
  console.log('1. 刷新浏览器页面');
  console.log('2. 访问 http://localhost:5173/mcp');
  console.log('3. 点击"连接"按钮测试连接\n');

  rl.close();
}

async function createFilesystemConfig() {
  console.log('\n--- Filesystem Server 配置 ---\n');
  
  const id = await ask('Server ID (例如: filesystem-server): ') || 'filesystem-server';
  const name = await ask('名称 (例如: Filesystem Server): ') || 'Filesystem Server';
  const description = await ask('描述: ') || '访问本地文件系统';
  
  console.log('\n提示: 选择一个您想让 MCP Server 访问的目录');
  console.log('示例: C:\\Users\\gw\\Documents 或 D:\\Projects\n');
  
  const directory = await ask('目录路径: ');
  
  if (!directory) {
    console.log('❌ 目录路径不能为空');
    return createFilesystemConfig();
  }

  // 验证目录是否存在
  if (!fs.existsSync(directory)) {
    const create = await ask(`目录不存在，是否创建? (y/n): `);
    if (create.toLowerCase() === 'y') {
      fs.mkdirSync(directory, { recursive: true });
      console.log(`✅ 目录已创建: ${directory}`);
    } else {
      console.log('❌ 请提供存在的目录路径');
      return createFilesystemConfig();
    }
  }

  return {
    id,
    name,
    description,
    transport: 'stdio',
    command: 'npx',
    args: [
      '-y',
      '@modelcontextprotocol/server-filesystem',
      directory
    ],
    env: {},
    enabled: true
  };
}

async function createGitConfig() {
  console.log('\n--- Git Server 配置 ---\n');
  
  const id = await ask('Server ID (例如: git-server): ') || 'git-server';
  const name = await ask('名称 (例如: Git Server): ') || 'Git Server';
  const description = await ask('描述: ') || 'Git 仓库操作';

  return {
    id,
    name,
    description,
    transport: 'stdio',
    command: 'npx',
    args: [
      '-y',
      '@modelcontextprotocol/server-git'
    ],
    env: {},
    enabled: true
  };
}

async function createGitHubConfig() {
  console.log('\n--- GitHub Server 配置 ---\n');
  
  const id = await ask('Server ID (例如: github-server): ') || 'github-server';
  const name = await ask('名称 (例如: GitHub Server): ') || 'GitHub Server';
  const description = await ask('描述: ') || 'GitHub API 集成';
  
  const token = await ask('GitHub Personal Access Token (可选): ');

  const config = {
    id,
    name,
    description,
    transport: 'stdio',
    command: 'npx',
    args: [
      '-y',
      '@modelcontextprotocol/server-github'
    ],
    env: {},
    enabled: true
  };

  if (token) {
    config.env.GITHUB_PERSONAL_ACCESS_TOKEN = token;
  }

  return config;
}

async function createCustomConfig() {
  console.log('\n--- 自定义 Server 配置 ---\n');
  
  const id = await ask('Server ID: ');
  const name = await ask('名称: ');
  const description = await ask('描述: ');
  const command = await ask('命令 (例如: node, python, npx): ');
  const argsStr = await ask('参数 (用空格分隔，例如: -y package-name): ');
  
  const args = argsStr ? argsStr.split(/\s+/).filter(a => a) : [];

  return {
    id,
    name,
    description,
    transport: 'stdio',
    command,
    args,
    env: {},
    enabled: true
  };
}

main().catch(error => {
  console.error('错误:', error.message);
  rl.close();
  process.exit(1);
});
