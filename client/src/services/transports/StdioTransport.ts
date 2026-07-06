/**
 * Stdio Transport - 通过后端代理实现 stdio 传输
 *
 * 由于浏览器无法直接访问本地进程，此传输层通过 HTTP API 与后端通信，
 * 后端再使用 Node.js 的 child_process 模块启动和管理子进程。
 */

import { Transport, JsonRpcRequest, JsonRpcResponse, JsonRpcNotification, parseMessage, serializeMessage } from '../MCPProtocol';
import api from '../api';

export interface StdioTransportConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

// 轮询参数：有消息时快速拉取，空闲时指数退避
const POLL_INTERVAL_ACTIVE = 100;   // 有消息时：100ms
const POLL_INTERVAL_IDLE_MIN = 500; // 空闲最小：500ms
const POLL_INTERVAL_IDLE_MAX = 5000; // 空闲最大：5s
const POLL_BACKOFF_FACTOR = 1.5;

export class StdioTransport implements Transport {
  private config: StdioTransportConfig;
  private connected = false;
  private destroyed = false;
  private serverId: string | null = null;
  private messageHandler?: (message: JsonRpcResponse | JsonRpcNotification) => void;
  private errorHandler?: (error: Error) => void;
  private closeHandler?: () => void;
  private requestCounter = 0;
  private pendingRequests = new Map<number | string, {
    resolve: (response: JsonRpcResponse) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
  }>();

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private currentPollInterval = POLL_INTERVAL_IDLE_MIN;

  constructor(config: StdioTransportConfig) {
    this.config = config;
  }

  /**
   * 连接到服务器（通过后端代理）
   */
  async connect(): Promise<void> {
    if (this.connected) {
      return;
    }

    try {
      this.serverId = this.generateServerId();

      const response = await api.post('/api/mcp/proxy/connect', {
        serverId: this.serverId,
        config: this.config
      });

      if (!response.data.success) {
        throw new Error(response.data.error || 'Failed to start MCP server');
      }

      this.connected = true;
      this.destroyed = false;

      this.startPolling();

      console.log(`[StdioTransport] Connected to ${this.config.command}`);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.errorHandler?.(err);
      throw err;
    }
  }

  /**
   * 断开连接
   */
  async disconnect(): Promise<void> {
    if (!this.connected && !this.pollTimer) {
      return;
    }

    // 先立即停止轮询，避免发送新的请求
    this.stopPolling();

    try {
      if (this.serverId) {
        await api.post('/api/mcp/proxy/disconnect', {
          serverId: this.serverId
        });
      }
    } catch (error) {
      console.warn('[StdioTransport] Failed to notify backend disconnect:', error);
    }

    this.rejectAllPending('Connection closed');
    this.connected = false;
    this.closeHandler?.();

    console.log('[StdioTransport] Disconnected');
  }

  /**
   * 彻底销毁实例（释放所有资源，不能再使用）
   */
  destroy(): void {
    this.stopPolling();
    this.rejectAllPending('Transport destroyed');
    this.connected = false;
    this.destroyed = true;
    this.messageHandler = undefined;
    this.errorHandler = undefined;
    this.closeHandler = undefined;
  }

  /**
   * 发送请求并等待响应
   */
  async send(request: JsonRpcRequest, timeout = 30000): Promise<JsonRpcResponse> {
    if (!this.connected) {
      throw new Error('Not connected');
    }
    if (this.destroyed) {
      throw new Error('Transport destroyed');
    }

    return new Promise((resolve, reject) => {
      const requestId = request.id;
      const timeoutId = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error(`Request timeout: ${request.method}`));
      }, timeout);

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timeout: timeoutId
      });

      if (!this.serverId) {
        clearTimeout(timeoutId);
        this.pendingRequests.delete(requestId);
        reject(new Error('Server ID not set'));
        return;
      }

      api.post('/api/mcp/proxy/send', {
        serverId: this.serverId,
        request
      }).catch(err => {
        clearTimeout(timeoutId);
        this.pendingRequests.delete(requestId);
        reject(err);
      });
    });
  }

  /**
   * 发送通知（不需要响应）
   */
  notify(notification: JsonRpcNotification): void {
    if (!this.connected || this.destroyed) {
      return;
    }

    if (!this.serverId) {
      console.error('[StdioTransport] Server ID not set');
      return;
    }

    api.post('/api/mcp/proxy/notify', {
      serverId: this.serverId,
      notification
    }).catch(err => {
      console.error('[StdioTransport] Failed to send notification:', err);
    });
  }

  onMessage(handler: (message: JsonRpcResponse | JsonRpcNotification) => void): void {
    this.messageHandler = handler;
  }

  onError(handler: (error: Error) => void): void {
    this.errorHandler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  isConnected(): boolean {
    return this.connected;
  }

  private generateServerId(): string {
    return `stdio-${this.config.command.replace(/[^a-zA-Z0-9]/g, '-')}-${Date.now()}`;
  }

  /**
   * 启动轮询（使用 setTimeout 链式调度，便于动态调整间隔）
   */
  private startPolling(): void {
    if (this.destroyed || !this.connected) return;
    if (this.pollTimer) return;

    this.scheduleNextPoll(this.currentPollInterval);
  }

  /**
   * 停止轮询
   */
  private stopPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.currentPollInterval = POLL_INTERVAL_IDLE_MIN;
  }

  /**
   * 调度下一次轮询
   */
  private scheduleNextPoll(delay: number): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollOnce();
    }, delay);
  }

  /**
   * 执行一次轮询
   */
  private async pollOnce(): Promise<void> {
    if (this.destroyed || !this.connected || !this.serverId) {
      return;
    }

    try {
      const response = await api.get('/api/mcp/proxy/messages', {
        params: { serverId: this.serverId },
        // 短超时，避免阻塞轮询循环
        timeout: 5000,
      });

      if (this.destroyed || !this.connected) return;

      const messages: string[] = response.data.messages || [];

      if (messages.length > 0) {
        // 有消息：重置为活跃间隔
        this.currentPollInterval = POLL_INTERVAL_ACTIVE;

        for (const messageStr of messages) {
          try {
            const message = parseMessage(messageStr);

            if ('id' in message && message.id !== undefined) {
              const pending = this.pendingRequests.get(message.id);
              if (pending) {
                clearTimeout(pending.timeout);
                pending.resolve(message as JsonRpcResponse);
                this.pendingRequests.delete(message.id);
              }
            }

            this.messageHandler?.(message as JsonRpcResponse | JsonRpcNotification);
          } catch (parseError) {
            console.error('[StdioTransport] Failed to parse message:', parseError);
          }
        }
      } else {
        // 无消息：指数退避，节省资源
        const next = Math.min(
          this.currentPollInterval * POLL_BACKOFF_FACTOR,
          POLL_INTERVAL_IDLE_MAX
        );
        this.currentPollInterval = next;
      }
    } catch (error) {
      // 轮询失败（如网络抖动），维持当前退避间隔继续
      // 只有在明确的 404/410 场景下才停止
      const err = error as any;
      const status = err?.response?.status;
      if (status === 404 || status === 410) {
        console.warn('[StdioTransport] Server no longer exists, stopping poll');
        this.stopPolling();
        return;
      }
      // 其他错误：加速退避
      this.currentPollInterval = Math.min(
        this.currentPollInterval * POLL_BACKOFF_FACTOR,
        POLL_INTERVAL_IDLE_MAX
      );
    }

    // 继续下一轮
    if (!this.destroyed && this.connected) {
      this.scheduleNextPoll(this.currentPollInterval);
    }
  }

  /**
   * 拒绝所有待处理的请求
   */
  private rejectAllPending(reason: string): void {
    this.pendingRequests.forEach(({ reject, timeout }) => {
      clearTimeout(timeout);
      reject(new Error(reason));
    });
    this.pendingRequests.clear();
  }
}
