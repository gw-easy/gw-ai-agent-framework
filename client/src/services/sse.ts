/**
 * SSE (Server-Sent Events) 客户端解析工具
 *
 * 配合 server/src/api/chat.ts 的 /api/chat/stream 端点使用，
 * 通过 fetch + ReadableStream 逐块解析 SSE 事件。
 */

export interface StreamChunk {
  type: 'content' | 'tool_call' | 'done' | 'error';
  delta?: string;
  content?: string;
  toolCall?: {
    id?: string;
    name?: string;
    arguments?: string;
    complete?: boolean;
  };
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason?: string;
  error?: string;
  raw?: any;
}

export interface StreamOptions {
  signal?: AbortSignal;
  onChunk?: (chunk: StreamChunk) => void;
  onError?: (err: Error) => void;
  onDone?: () => void;
}

/**
 * 发起 SSE 请求并通过回调处理每个 chunk
 *
 * 使用示例：
 *   await streamChat('/api/chat/stream', body, {
 *     onChunk: (chunk) => console.log(chunk),
 *     onError: (err) => console.error(err),
 *   });
 */
export async function streamChat(
  url: string,
  body: any,
  options: StreamOptions = {}
): Promise<void> {
  const { signal, onChunk, onError, onDone } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };

  // 附加 API Key
  try {
    const key = localStorage.getItem('agent_api_key');
    if (key) {
      headers['Authorization'] = `Bearer ${key}`;
    }
  } catch {
    /* ignore */
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onError?.(new Error(`请求失败: ${msg}`));
    throw err;
  }

  if (!response.ok) {
    const text = await response.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* ignore */ }
    const message = parsed?.message || `HTTP ${response.status}`;
    const err = new Error(message);
    onError?.(err);
    throw err;
  }

  if (!response.body) {
    const err = new Error('浏览器不支持 ReadableStream');
    onError?.(err);
    throw err;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE 使用 \n\n 分割事件
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';

      for (const part of parts) {
        const lines = part.split(/\r?\n/);
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('data:')) {
            dataStr += line.slice(5).trim();
          }
        }

        if (!dataStr || dataStr === '[DONE]') continue;

        try {
          const chunk = JSON.parse(dataStr);
          // 跳过心跳/连接建立事件
          if (chunk.type === 'connected') continue;
          onChunk?.(chunk);
        } catch (parseErr) {
          console.warn('[SSE] Failed to parse chunk:', parseErr);
        }
      }
    }
    onDone?.();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 如果是用户主动 abort，不视为错误
    if (signal?.aborted || msg.includes('abort') || msg.includes('Abort')) {
      onDone?.();
      return;
    }
    onError?.(new Error(msg));
    throw err;
  }
}
