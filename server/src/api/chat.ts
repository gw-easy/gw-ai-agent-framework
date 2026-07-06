import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import {
  callLLM,
  streamLLM,
  testLLMApiKey,
  ChatMessage as LLMChatMessage,
  ToolDefinition,
  ModelConfig,
  StreamChunk,
} from '../services/llm';
import {
  listMessagesBySpec,
  replaceMessagesBySpec,
  appendMessage,
  clearMessagesBySpec,
  getStorageType,
  ChatMessage as DBChatMessage,
} from '../services/database';

const router = Router();
// spec.ts 使用的路径是 <root>/data/specs，这里保持一致，避免加载不到 spec 配置
const specsDir = path.resolve(__dirname, '../../../data/specs');

interface ChatRequestBody {
  specId?: string;
  model?: ModelConfig;
  messages: LLMChatMessage[];
  tools?: ToolDefinition[];
}

function loadSpecModelConfig(specId: string): ModelConfig | null {
  const specPath = path.join(specsDir, `${specId}.json`);
  if (!fs.existsSync(specPath)) {
    console.warn(`[chat] Spec file not found: ${specPath}`);
    return null;
  }
  try {
    const content = fs.readFileSync(specPath, 'utf-8');
    const spec = JSON.parse(content);
    const model = (spec?.model as ModelConfig) || null;
    if (!model) {
      console.warn(`[chat] Spec ${specId} has no model config`);
      return null;
    }
    console.log(`[chat] Loaded model config for spec ${specId}:`, {
      provider: model.provider,
      model: model.model,
      hasApiKey: !!(model.apiKey && model.apiKey.trim()),
      hasBaseUrl: !!(model.baseUrl && model.baseUrl.trim()),
      baseUrl: model.baseUrl ? model.baseUrl.replace(/\/$/, '') : null,
    });
    return model;
  } catch (err) {
    console.error('[chat] Failed to load spec:', err);
    return null;
  }
}

router.post('/', async (req: Request, res: Response) => {
  try {
    const body = req.body as ChatRequestBody;

    let modelConfig: ModelConfig | null = body.model || null;
    if (!modelConfig && body.specId) {
      modelConfig = loadSpecModelConfig(body.specId);
    }

    if (!modelConfig) {
      res.status(400).json({
        error: 'Missing model configuration',
        message: '必须提供 model 字段或有效的 specId',
      });
      return;
    }

    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'Missing messages', message: 'messages 不能为空' });
      return;
    }

    const tools = Array.isArray(body.tools) ? body.tools : [];

    const result = await callLLM(modelConfig, messages, tools);
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[chat] Error:', message);
    const statusCode = /未配置|Missing|not found/.test(message) ? 400 : 500;
    res.status(statusCode).json({
      error: 'LLM 调用失败',
      message,
    });
  }
});

/**
 * POST /api/chat/stream —— 流式聊天（SSE）
 * body: { specId?, model?, messages, tools? }
 *
 * 返回格式（SSE，每条事件为 JSON 对象）：
 *   { type: 'content', delta: '你', content: '你好' }
 *   { type: 'tool_call', toolCall: { id, name, arguments, complete } }
 *   { type: 'done', content, usage }
 *   { type: 'error', error }
 */
router.post('/stream', async (req: Request, res: Response) => {
  // 设置 SSE 头
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // 禁止 Nginx 缓冲
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type');

  // 立即 flush headers，发送第一个心跳保持连接
  try { (res as any).flushHeaders?.(); } catch { /* ignore */ }
  // 设置 socket 为 noDelay 模式，禁用 Nagle 算法，降低小包延迟
  try { (req.socket as any)?.setNoDelay?.(true); } catch { /* ignore */ }

  // 发送一个初始心跳，确保客户端能立即建立 SSE 连接
  res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);

  const send = (chunk: StreamChunk) => {
    try {
      const data = `data: ${JSON.stringify(chunk)}\n\n`;
      res.write(data);
      // 立即刷新响应（如果底层支持）
      if (typeof (res as any).flush === 'function') {
        try { (res as any).flush(); } catch { /* ignore */ }
      }
    } catch {
      /* ignore write error */
    }
  };

  try {
    const body = req.body as ChatRequestBody;

    let modelConfig: ModelConfig | null = body.model || null;
    if (!modelConfig && body.specId) {
      modelConfig = loadSpecModelConfig(body.specId);
    }

    if (!modelConfig) {
      send({ type: 'error', error: 'Missing model configuration' });
      res.end();
      return;
    }

    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      send({ type: 'error', error: 'messages 不能为空' });
      res.end();
      return;
    }

    const tools = Array.isArray(body.tools) ? body.tools : [];

    // 客户端断开时停止生成
    req.on('close', () => {
      console.log('[chat/stream] client disconnected');
      res.end();
    });

    let chunkCount = 0;
    let lastContent = '';
    let lastToolCalls: any[] = [];

    for await (const chunk of streamLLM(modelConfig, messages, tools)) {
      chunkCount++;
      if (chunk.type === 'content') {
        lastContent = chunk.content || '';
        // 首个 content 日志
        if (chunkCount === 1 || chunk.delta?.length && chunkCount % 20 === 0) {
          console.log(`[chat/stream] chunk#${chunkCount} contentLen=${lastContent.length}`);
        }
      } else if (chunk.type === 'tool_call' && chunk.toolCall?.complete) {
        lastToolCalls.push(chunk.toolCall);
        console.log(`[chat/stream] chunk#${chunkCount} tool_call: ${chunk.toolCall.name}`);
      } else if (chunk.type === 'done') {
        console.log(`[chat/stream] chunk#${chunkCount} DONE contentLen=${lastContent.length}`);
      }
      send(chunk);
    }

    console.log(`[chat/stream] total chunks=${chunkCount}`);

    // 流结束
    send({
      type: 'done',
      content: lastContent,
      raw: { toolCalls: lastToolCalls },
    });
    res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[chat/stream] Error:', message);
    try {
      send({ type: 'error', error: message });
    } catch {
      /* ignore */
    }
    res.end();
  }
});

/**
 * GET /api/chat/history?specId=xxx&limit=200
 * 获取指定 Spec 的历史对话（按时间升序）
 */
router.get('/history', (req: Request, res: Response) => {
  try {
    const specId = String(req.query.specId || '').trim();
    const limit = Math.min(parseInt(String(req.query.limit || '200'), 10) || 200, 1000);

    if (!specId) {
      res.status(400).json({ error: 'Missing specId' });
      return;
    }

    const rows = listMessagesBySpec(specId, limit);
    const messages: DBChatMessage[] = rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      timestamp: r.timestamp,
    }));

    res.json({ specId, messages, storage: getStorageType() });
  } catch (err) {
    console.error('[chat/history GET] Error:', err);
    res.status(500).json({ error: 'Failed to load history' });
  }
});

/**
 * PUT /api/chat/history
 * 全量替换指定 Spec 的历史（用于初始化时批量保存）
 * body: { specId, messages: ChatMessage[] }
 */
router.put('/history', (req: Request, res: Response) => {
  try {
    const { specId, messages } = req.body as { specId?: string; messages?: DBChatMessage[] };
    if (!specId) {
      res.status(400).json({ error: 'Missing specId' });
      return;
    }
    if (!Array.isArray(messages)) {
      res.status(400).json({ error: 'messages must be an array' });
      return;
    }

    replaceMessagesBySpec(specId, messages);
    res.json({ ok: true, specId, count: messages.length });
  } catch (err) {
    console.error('[chat/history PUT] Error:', err);
    res.status(500).json({ error: 'Failed to save history' });
  }
});

/**
 * POST /api/chat/history/message
 * 追加单条消息到指定 Spec 的历史
 * body: { specId, message: ChatMessage }
 */
router.post('/history/message', (req: Request, res: Response) => {
  try {
    const { specId, message } = req.body as { specId?: string; message?: DBChatMessage };
    if (!specId) {
      res.status(400).json({ error: 'Missing specId' });
      return;
    }
    if (!message || !message.id || !message.role || !message.timestamp) {
      res.status(400).json({ error: 'Invalid message' });
      return;
    }

    appendMessage(specId, message);
    res.json({ ok: true, specId, id: message.id });
  } catch (err) {
    console.error('[chat/history POST] Error:', err);
    res.status(500).json({ error: 'Failed to append message' });
  }
});

/**
 * DELETE /api/chat/history?specId=xxx
 * 清空指定 Spec 的全部历史
 */
router.delete('/history', (req: Request, res: Response) => {
  try {
    const specId = String(req.query.specId || '').trim();
    if (!specId) {
      res.status(400).json({ error: 'Missing specId' });
      return;
    }
    clearMessagesBySpec(specId);
    res.json({ ok: true, specId });
  } catch (err) {
    console.error('[chat/history DELETE] Error:', err);
    res.status(500).json({ error: 'Failed to clear history' });
  }
});

/**
 * GET /api/chat/history/status
 * 数据库存储状态（用于前端诊断）
 */
router.get('/history/status', (_req: Request, res: Response) => {
  res.json({ storage: getStorageType() });
});

/**
 * POST /api/chat/test-key
 * 测试给定的 ModelConfig 是否可用（发起最小真实请求）
 * Body: { provider, model, apiKey?, baseUrl? }
 */
router.post('/test-key', async (req: Request, res: Response) => {
  try {
    const config: ModelConfig = req.body || {};
    if (!config.model) {
      res.status(400).json({ ok: false, hints: ['缺少 model 字段'] });
      return;
    }
    const result = await testLLMApiKey(config);
    // 无论成功失败都返回 200，由前端根据 ok 判断
    res.json(result);
  } catch (err: any) {
    res.status(500).json({
      ok: false,
      serverMessage: err?.message || String(err),
      hints: ['服务端异常，请查看 server 日志'],
    });
  }
});

export default router;
