export interface ModelConfig {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
}

/**
 * API Key 健康检查结果
 */
export interface ApiKeyHealthResult {
  ok: boolean;
  keyPresent: boolean;
  keyMasked: string;
  keyLength: number;
  provider: string;
  baseUrl: string;
  model: string;
  httpStatus?: number;
  serverMessage?: string;
  latencyMs?: number;
  hints: string[];
}

/**
 * 测试给定的 ModelConfig 是否可用（发起一个最小的真实请求）
 */
export async function testLLMApiKey(config: ModelConfig): Promise<ApiKeyHealthResult> {
  const apiKey = resolveApiKey(config);
  const baseUrl = resolveBaseUrl(config);
  const url = resolveChatCompletionUrl(baseUrl);
  const hints: string[] = [];

  const result: ApiKeyHealthResult = {
    ok: false,
    keyPresent: !!apiKey,
    keyMasked:
      apiKey.length <= 8
        ? `${apiKey.slice(0, 2)}***`
        : `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`,
    keyLength: apiKey.length,
    provider: config.provider || 'dashscope',
    baseUrl,
    model: config.model,
    hints,
  };

  if (!apiKey) {
    hints.push('未配置 API Key：请在 server/.env 中设置 DASHSCOPE_API_KEY，或在 Spec 的 model.apiKey 字段填写');
    return result;
  }

  const payload: Record<string, any> = {
    model: config.model,
    messages: [{ role: 'user', content: 'hi' }],
    max_tokens: 1,
    temperature: 0,
  };

  const start = Date.now();
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
    result.latencyMs = Date.now() - start;
    result.httpStatus = resp.status;

    const text = await resp.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* ignore */ }

    if (resp.ok) {
      result.ok = true;
      result.serverMessage = parsed?.choices?.[0]?.message?.content ?? 'ok';
      return result;
    }

    result.serverMessage = parsed?.message || parsed?.error?.message || text.slice(0, 300);

    if (resp.status === 401 || resp.status === 403) {
      hints.push('API Key 无效或权限不足：请确认 Key 类型为 DashScope API Key（非 AccessKey），且已开通模型权限');
    } else if (resp.status === 404) {
      hints.push('Base URL 或模型名称不正确：请核对 DashScope 控制台的模型 ID');
    } else if (resp.status === 429) {
      hints.push('调用频率超限，请稍后再试');
    } else if (resp.status >= 500) {
      hints.push('DashScope 服务端暂时异常，请稍后重试');
    }
    return result;
  } catch (err: any) {
    result.latencyMs = Date.now() - start;
    result.serverMessage = err?.message || String(err);
    hints.push('网络请求失败：请检查 baseUrl 是否可访问、网络是否通畅');
    return result;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id?: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, any>;
  };
}

export interface StreamChunk {
  type: 'content' | 'tool_call' | 'done' | 'error';
  // 当 type === 'content' 时，表示这一步增量文本
  delta?: string;
  // 累计内容（到目前为止的全部 content）
  content?: string;
  // 当 type === 'tool_call' 时
  toolCall?: {
    id?: string;
    name?: string;
    arguments?: string;
    // 是否为完整的 tool_call（参数已全部接收）
    complete?: boolean;
  };
  // 当 type === 'done' 时
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason?: string;
  // 错误信息
  error?: string;
  raw?: any;
}

export interface StreamContext {
  accumulatedContent: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  currentToolCall: { id: string; name: string; argumentsBuffer: string } | null;
  pendingTools: Map<
    string,
    { id: string; name: string; argumentsBuffer: string; nameReady: boolean }
  >;
}

export interface LLMResult {
  content: string;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: any;
  }>;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

interface QwenChatResponse {
  id: string;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: string;
        function: { name: string; arguments: string };
      }>;
    };
    finish_reason: string;
  }>;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    total_tokens?: number;
  };
}

const DEFAULT_DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

/**
 * 根据 baseUrl 推断 chat completion 的完整 URL
 *
 * 场景分析：
 *  1. 默认 DashScope 官方地址：https://dashscope.aliyuncs.com/compatible-mode/v1
 *     → 拼接 /chat/completions
 *  2. 用户提供 MaaS endpoint：https://xxx.maas.aliyuncs.com/api/v1
 *     → 需要改用 /compatible-mode/v1/chat/completions（替换 /api/v1 前缀）
 *  3. 纯 host：https://xxx.maas.aliyuncs.com
 *     → 拼接 /compatible-mode/v1/chat/completions
 *  4. 其他 OpenAI 兼容地址（如 https://api.deepseek.com/v1）
 *     → 拼接 /chat/completions
 */
function resolveChatCompletionUrl(baseUrl: string): string {
  const lower = baseUrl.toLowerCase();
  // 默认 DashScope 官方地址
  if (lower.includes('dashscope.aliyuncs.com')) {
    // 去掉可能的 /compatible-mode/v1 后缀，直接用官方完整路径
    return 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
  }
  // MaaS endpoint：需要做路径转换
  if (lower.includes('maas.aliyuncs.com')) {
    // 如果 baseUrl 已经是 /compatible-mode/... 结尾
    if (lower.includes('/compatible-mode')) {
      return `${baseUrl}/chat/completions`;
    }
    // 去掉 baseUrl 的 /api/v1 等前缀，直接追加 MaaS 兼容路径
    const stripped = baseUrl.replace(/\/(api|openapi|v1|v2)\/v\d+\/?$/i, '');
    return `${stripped}/compatible-mode/v1/chat/completions`;
  }
  // 其他 OpenAI 兼容地址
  return `${baseUrl}/chat/completions`;
}

function resolveBaseUrl(config: ModelConfig): string {
  if (config.baseUrl && config.baseUrl.trim()) {
    return config.baseUrl.replace(/\/$/, '');
  }
  const provider = (config.provider || '').toString().toLowerCase();
  if (provider === 'qwen' || provider === 'dashscope') {
    return DEFAULT_DASHSCOPE_BASE_URL;
  }
  return DEFAULT_DASHSCOPE_BASE_URL;
}

function resolveApiKey(config: ModelConfig): string {
  if (config.apiKey && config.apiKey.trim()) {
    return config.apiKey.trim();
  }
  const provider = (config.provider || '').toString().toLowerCase();
  if (provider === 'qwen' || provider === 'dashscope') {
    return process.env.DASHSCOPE_API_KEY || '';
  }
  return (
    process.env.DASHSCOPE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  );
}

export async function callLLM(
  config: ModelConfig,
  messages: ChatMessage[],
  tools: ToolDefinition[] = []
): Promise<LLMResult> {
  const apiKey = resolveApiKey(config);
  const baseUrl = resolveBaseUrl(config);

  if (!apiKey) {
    throw new Error(
      '未配置 LLM API Key。请在 server/.env 中设置 DASHSCOPE_API_KEY，或在 Spec 的 model.apiKey 字段中填写。'
    );
  }

  // 根据 baseUrl 推断最终的 chat completion URL
  const url = resolveChatCompletionUrl(baseUrl);

  const payload: Record<string, any> = {
    model: config.model,
    messages,
    temperature: config.temperature ?? 0.7,
    top_p: config.topP ?? 0.9,
  };

  if (config.maxTokens) {
    payload.max_tokens = config.maxTokens;
  }
  if (config.frequencyPenalty !== undefined) {
    payload.frequency_penalty = config.frequencyPenalty;
  }
  if (config.presencePenalty !== undefined) {
    payload.presence_penalty = config.presencePenalty;
  }

  const hasTools = Array.isArray(tools) && tools.length > 0;
  if (hasTools) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  const maskedKey = apiKey.length <= 8
    ? `${apiKey.slice(0, 2)}***`
    : `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`;

  console.log(`[LLM] → POST ${url}`);
  console.log(`[LLM]   model=${config.model}  provider=${config.provider}`);
  console.log(`[LLM]   apiKey=${maskedKey}  (${apiKey.length} chars)`);
  console.log(`[LLM]   messages=${messages.length}  tools=${tools.length}`);
  console.log(`[LLM]   payload keys: ${Object.keys(payload).join(', ')}`);
  console.log(`[LLM]   first user/system message length: ${
    messages.find((m) => m.role === 'user' || m.role === 'system')?.content?.toString().length || 0
  } chars`);

  const startTime = Date.now();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    const elapsed = Date.now() - startTime;

    const text = await response.text();
    console.log(`[LLM] ← HTTP ${response.status} (${elapsed}ms)`);

    if (!response.ok) {
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* ignore */
      }
      const serverMsg =
        (parsed && (parsed.message || parsed.error?.message || parsed.error)) || null;

      // 构造更清晰的错误提示，便于定位
      let userMessage = serverMsg || `LLM 请求失败 (HTTP ${response.status})`;
      let hint = '';

      if (response.status === 401 || response.status === 403) {
        hint = '（可能原因：API Key 无效或权限不足）';
      } else if (response.status === 404) {
        hint = `（可能原因：Base URL 不正确或模型 "${config.model}" 不存在）`;
      } else if (response.status === 400) {
        hint = '（可能原因：请求参数不合法，如 model 名称错误、max_tokens 超出等）';
      } else if (response.status === 429) {
        hint = '（可能原因：请求频率超限，请稍后重试）';
      } else if (response.status >= 500) {
        hint = '（可能原因：上游模型服务异常，请稍后重试）';
      }

      console.error(`[LLM] ✗ ${userMessage} ${hint}`);
      console.error(`[LLM]   完整响应: ${text.slice(0, 800)}`);
      throw new Error(`${userMessage}${hint}`);
    }

    let data: QwenChatResponse;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`LLM 响应解析失败：${text.slice(0, 200)}`);
    }

    const choice = data.choices && data.choices[0];
    const message = choice?.message;
    console.log(`[LLM] ✓ success (${elapsed}ms) contentLen=${message?.content?.length || 0} toolCalls=${message?.tool_calls?.length || 0}`);

    const toolCalls: LLMResult['toolCalls'] = [];
    if (message?.tool_calls && Array.isArray(message.tool_calls)) {
      for (const tc of message.tool_calls) {
        let parsedArgs: any = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}');
        } catch {
          parsedArgs = tc.function.arguments || {};
        }
        toolCalls.push({
          id: tc.id,
          name: tc.function.name,
          arguments: parsedArgs,
        });
      }
    }

    return {
      content: message?.content ?? '',
      toolCalls,
      usage: data.usage
        ? {
            promptTokens: data.usage.input_tokens,
            completionTokens: data.usage.output_tokens,
            totalTokens: data.usage.total_tokens ?? (data.usage.input_tokens + data.usage.output_tokens),
          }
        : undefined,
    };
  } catch (err) {
    const elapsed = Date.now() - startTime;
    // 已经是 LLM 请求过程中抛出的带提示错误，直接上抛
    if (err instanceof Error) {
      console.error(`[LLM] ✗ Failed after ${elapsed}ms: ${err.message}`);
      // 如果已经带了"可能原因"提示，直接抛
      if (err.message.includes('可能原因') || err.message.includes('HTTP')) {
        throw err;
      }
    }
    console.error('[LLM] Failed to call model:', err);
    throw new Error(
      `调用 LLM 失败: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * 流式调用 LLM，通过 SSE (Server-Sent Events) 解析增量输出
 *
 * 使用方式：
 *   for await (const chunk of streamLLM(config, messages, tools)) {
 *     // chunk.type === 'content' | 'tool_call' | 'done' | 'error'
 *   }
 */
export async function* streamLLM(
  config: ModelConfig,
  messages: ChatMessage[],
  tools: ToolDefinition[] = []
): AsyncGenerator<StreamChunk> {
  const apiKey = resolveApiKey(config);
  const baseUrl = resolveBaseUrl(config);

  if (!apiKey) {
    yield { type: 'error', error: '未配置 LLM API Key' };
    return;
  }

  const url = resolveChatCompletionUrl(baseUrl);

  const payload: Record<string, any> = {
    model: config.model,
    messages,
    temperature: config.temperature ?? 0.7,
    top_p: config.topP ?? 0.9,
    stream: true,
    // 禁用长文本思维链（如果模型支持），加速首个 token 到达
    // 对于 qwen3.7-plus 等思考模型，关闭深度思考可以显著降低首 token 延迟
    enable_thinking: false,
    incremental_output: true,
  };

  if (config.maxTokens) payload.max_tokens = config.maxTokens;
  if (config.frequencyPenalty !== undefined) payload.frequency_penalty = config.frequencyPenalty;
  if (config.presencePenalty !== undefined) payload.presence_penalty = config.presencePenalty;

  const hasTools = Array.isArray(tools) && tools.length > 0;
  if (hasTools) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  const maskedKey = apiKey.length <= 8
    ? `${apiKey.slice(0, 2)}***`
    : `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`;

  console.log(`[LLM/Stream] → POST ${url}`);
  console.log(`[LLM/Stream]   model=${config.model}  apiKey=${maskedKey}`);
  console.log(`[LLM/Stream]   messages=${messages.length}  tools=${tools.length}`);

  const ctx: StreamContext = {
    accumulatedContent: '',
    toolCalls: [],
    currentToolCall: null,
    pendingTools: new Map(),
  };

  const startTime = Date.now();
  let firstByteTime: number | null = null;

  // 设置 Node.js fetch 的 highWaterMark，减小缓冲
  // 注意：undici 不直接支持，但我们可以在 headers 中设置
  const fetchOptions: any = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    },
    body: JSON.stringify(payload),
    // undici dispatcher 选项：减小响应缓冲
    dispatcher: undefined,
  };

  // Node.js 20+ fetch 默认开启了 body 缓冲，需要通过 undici 的 dispatcher 禁用
  // 但为了兼容性，我们仅设置 signal 支持，不强制 dispatcher
  // 可通过环境变量 NODE_STREAM_HTTP_MAX__SIZE 等调整（这里不强制）

  let response: Response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[LLM/Stream] ✗ Network error: ${msg}`);
    yield { type: 'error', error: `网络请求失败: ${msg}` };
    return;
  }

  if (!response.ok) {
    const text = await response.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* ignore */ }
    const serverMsg = (parsed && (parsed.message || parsed.error?.message)) || `HTTP ${response.status}`;
    const hint = response.status === 404 ? '（可能原因：Base URL 不正确或模型不存在）' :
      response.status === 401 || response.status === 403 ? '（可能原因：API Key 无效或权限不足）' : '';
    console.error(`[LLM/Stream] ✗ ${serverMsg} ${hint}`);
    yield { type: 'error', error: `${serverMsg}${hint}` };
    return;
  }

  if (!response.body) {
    yield { type: 'error', error: '流式响应体为空' };
    return;
  }

  const ttfb = Date.now() - startTime;
  console.log(`[LLM/Stream] ← HTTP ${response.status} TTFB=${ttfb}ms (streaming started)`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    let chunkIndex = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      // 记录首字节到达时间
      if (firstByteTime === null && value && value.byteLength > 0) {
        firstByteTime = Date.now();
        console.log(`[LLM/Stream] ↑ first byte received at ${firstByteTime - startTime}ms`);
      }

      buffer += decoder.decode(value, { stream: true });

      // SSE 使用 \n\n 分割事件
      const parts = buffer.split(/\r?\n\r?\n/);
      // 最后一段可能不完整，保留到下次
      buffer = parts.pop() || '';

      for (const part of parts) {
        const lines = part.split(/\r?\n/);
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('data:')) {
            dataStr += line.slice(5).trim();
          }
        }

        if (!dataStr) continue;
        if (dataStr === '[DONE]') continue;

        try {
          const event = JSON.parse(dataStr);
          const chunk = parseStreamEvent(event, ctx);
          if (chunk) {
            chunkIndex++;
            // 第一个 content chunk 打时间戳
            if (chunk.type === 'content' && chunk.content && chunkIndex === 1) {
              console.log(`[LLM/Stream] ↑ first content chunk at ${Date.now() - startTime}ms contentLen=${chunk.content.length}`);
            }
            yield chunk;
            // 遇到错误或 done 则终止
            if (chunk.type === 'error' || chunk.type === 'done') {
              console.log(`[LLM/Stream] ✓ finished ${chunkIndex} chunks in ${Date.now() - startTime}ms`);
              return;
            }
          }
        } catch (parseErr) {
          console.warn('[LLM/Stream] Failed to parse SSE event:', parseErr);
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[LLM/Stream] ✗ Stream error: ${msg}`);
    yield { type: 'error', error: msg };
  }

  // 流自然结束
  if (ctx.accumulatedContent || ctx.toolCalls.length > 0) {
    yield {
      type: 'done',
      content: ctx.accumulatedContent,
      raw: { toolCalls: ctx.toolCalls },
    };
  }
  console.log(`[LLM/Stream] ✓ stream end (${Date.now() - startTime}ms)`);
}

/**
 * 解析单个 SSE 事件，增量累积 content 和 tool_call
 */
function parseStreamEvent(event: any, ctx: StreamContext): StreamChunk | null {
  const choice = event?.choices?.[0];
  if (!choice) return null;

  const delta = choice.delta || choice.message || {};
  const finishReason = choice.finish_reason;

  // 0. 跳过 reasoning_content（思维链内容，不显示给用户）
  if (delta.reasoning_content && !delta.content && !delta.tool_calls) {
    return null;
  }

  // 1. 处理 content 增量
  if (delta.content) {
    const deltaContent = delta.content;
    ctx.accumulatedContent += deltaContent;
    return {
      type: 'content',
      delta: deltaContent,
      content: ctx.accumulatedContent,
      raw: event,
    };
  }

  // 2. 处理 tool_calls 增量
  if (delta.tool_calls && Array.isArray(delta.tool_calls)) {
    const tc = delta.tool_calls[0];
    if (!tc) return null;

    const index = tc.index ?? 0;
    const toolId = tc.id || tc.function?.name || `tc-${index}`;

    // 初始化或获取 pending tool buffer
    if (!ctx.pendingTools.has(toolId)) {
      ctx.pendingTools.set(toolId, {
        id: toolId,
        name: tc.function?.name || '',
        argumentsBuffer: '',
        nameReady: !!tc.function?.name,
      });
    }
    const pending = ctx.pendingTools.get(toolId)!;

    // 增量累积 name
    if (tc.function?.name && !pending.nameReady) {
      pending.name += tc.function.name;
      pending.nameReady = true;
    }

    // 增量累积 arguments（可能是 JSON 字符串片段）
    if (tc.function?.arguments) {
      pending.argumentsBuffer += tc.function.arguments;
    }

    // 判断是否完成：finish_reason 存在，或 id 完整且 arguments 是一个完整的 JSON
    let complete = false;
    if (finishReason === 'tool_calls' || finishReason === 'function_call') {
      complete = true;
    } else if (pending.argumentsBuffer) {
      // 尝试解析 JSON 看是否完整
      try {
        JSON.parse(pending.argumentsBuffer);
        // 解析成功，说明 arguments 完整，但需要等 finish_reason 确认
        // 继续累积，不立即标记 complete
      } catch {
        // 还未完整，继续等待
      }
    }

    if (complete) {
      let parsedArgs: any = pending.argumentsBuffer;
      try {
        parsedArgs = JSON.parse(pending.argumentsBuffer || '{}');
      } catch {
        // 保持原字符串
      }
      ctx.toolCalls.push({
        id: pending.id,
        name: pending.name,
        arguments: typeof parsedArgs === 'string' ? parsedArgs : JSON.stringify(parsedArgs),
      });
      ctx.pendingTools.delete(toolId);

      return {
        type: 'tool_call',
        toolCall: {
          id: pending.id,
          name: pending.name,
          arguments: pending.argumentsBuffer,
          complete: true,
        },
        raw: event,
      };
    }

    // 还未完成的 tool_call，返回中间状态（便于前端实时展示）
    return {
      type: 'tool_call',
      toolCall: {
        id: pending.id,
        name: pending.name,
        arguments: pending.argumentsBuffer,
        complete: false,
      },
      raw: event,
    };
  }

  // 3. 完成事件
  if (finishReason === 'stop' || finishReason === 'end_turn') {
    const usage = event?.usage;
    return {
      type: 'done',
      content: ctx.accumulatedContent,
      usage: usage ? {
        promptTokens: usage.input_tokens,
        completionTokens: usage.output_tokens,
        totalTokens: usage.total_tokens ?? (usage.input_tokens + usage.output_tokens),
      } : undefined,
      finishReason,
      raw: event,
    };
  }

  // 4. 处理 finish_reason 为 tool_calls 的情况（已经在上面处理过）
  if (finishReason === 'tool_calls' || finishReason === 'function_call') {
    // tool_calls 已在上面处理
    return null;
  }

  return null;
}
