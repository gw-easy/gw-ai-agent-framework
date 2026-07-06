import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';

/**
 * 加载 .env：按优先级尝试多个候选路径，兼容不同启动方式：
 *   - 开发模式 (tsx watch src/index.ts):  __dirname == src/
 *   - 生产模式 (node dist/index.js):       __dirname == dist/
 *   - 从项目根目录直接启动                   cwd == <root>
 *   - 从 server/ 目录启动                   cwd == server/
 */
function loadEnv(): { path: string | null; parsed: Record<string, string> | null } {
  const candidates = [
    path.resolve(__dirname, '../.env'),     // 开发：src/.. == server/.env
    path.resolve(__dirname, '../../.env'),  // 生产：dist/../.. == server/.env
    path.resolve(process.cwd(), '.env'),    // cwd 下
    path.resolve(process.cwd(), 'server', '.env'), // cwd/server/.env
  ];

  const tried = new Set<string>();
  for (const p of candidates) {
    if (tried.has(p)) continue;
    tried.add(p);
    if (fs.existsSync(p)) {
      const result = dotenv.config({ path: p });
      if (result.error) {
        console.warn(`[env] dotenv 解析 ${p} 失败:`, result.error.message);
        continue;
      }
      console.log(`[env] 已加载: ${p}`);
      return { path: p, parsed: result.parsed ?? null };
    }
  }
  console.warn('[env] 未找到任何 .env 文件（将仅使用系统环境变量）');
  return { path: null, parsed: null };
}

const envInfo = loadEnv();

// 若未配置 DASHSCOPE_API_KEY，在启动日志里给一个醒目的提示
if (!process.env.DASHSCOPE_API_KEY) {
  console.warn('[env] ⚠  DASHSCOPE_API_KEY 为空，LLM 相关请求将失败。' +
    '请在 server/.env 中设置，或在 Spec 的 model.apiKey 字段填写。');
} else {
  const k = process.env.DASHSCOPE_API_KEY;
  const masked = k.length <= 8 ? `${k.slice(0, 2)}***` : `${k.slice(0, 4)}...${k.slice(-4)}`;
  console.log(`[env] DASHSCOPE_API_KEY 已加载: ${masked} (${k.length} chars)`);
}

// 导入路由
import specRoutes from './api/spec';
import skillsRoutes from './api/skills';
import mcpRoutes from './api/mcp';
import chatRoutes from './api/chat';
import authRoutes from './api/auth';
import { waitForInit as waitForChatInit } from './services/database';
import { ensureInit as ensureAuthInit } from './services/auth';
import { requireAuth } from './middleware/auth';

const app: Application = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// 静态文件服务 - Skills目录
const skillsPath = path.join(__dirname, '../../skills');
if (!fs.existsSync(skillsPath)) {
  fs.mkdirSync(skillsPath, { recursive: true });
}
app.use('/skills', express.static(skillsPath));

// API路由
app.use('/api/auth', authRoutes);

// 以下路由需要 API Key 认证
app.use('/api/spec', requireAuth(), specRoutes);
app.use('/api/skills', requireAuth(), skillsRoutes);
app.use('/api/mcp', requireAuth(), mcpRoutes);
app.use('/api/chat', requireAuth(), chatRoutes);

// 健康检查
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 生产环境下，Express 同时服务前端构建产物
const clientDistPath = path.join(__dirname, '../../client/dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(clientDistPath)) {
  // 先让 /api 等 API 路由优先匹配（已注册）
  app.use(express.static(clientDistPath, {
    index: 'index.html',
    maxAge: '1h',
  }));
  // SPA fallback：所有非 API 的 GET 请求，返回 index.html，交给前端路由处理
  app.get('*', (req: Request, res: Response) => {
    if (req.path.startsWith('/api') || req.path === '/health') {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
  console.log('[Server] Production mode: serving client dist from', clientDistPath);
}

// 未授权错误处理中间件
app.use((err: Error, _req: Request, res: Response, _next: any) => {
  console.error('Error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// 启动服务器
async function startServer() {
  // 等待 SQLite 初始化完成，确保首个 API 调用不会竞态
  await waitForChatInit();
  await ensureAuthInit();

  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    console.log(`📁 Skills directory: ${skillsPath}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export default app;
