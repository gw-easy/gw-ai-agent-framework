/**
 * SSE Transport - Server-Sent Events 传输实现
 * 
 * 使用 EventSource 接收服务器推送的消息，
 * 使用 HTTP POST 发送请求到服务器。
 */

import { Transport, JsonRpcRequest, JsonRpcResponse, JsonRpcNotification, parseMessage } from '../MCPProtocol';
import axios from 'axios';
import { getStoredAPIKey } from '../api';
import { EventSource } from 'eventsource';

export interface SSETransportConfig {
  url: string;
  headers?: Record<string, string>;
}

export class SSETransport implements Transport {
  private config: SSETransportConfig;
  private eventSource?: EventSource;
  private connected = false;
  private messageHandler?: (message: JsonRpcResponse | JsonRpcNotification) => void;
  private errorHandler?: (error: Error) => void;
  private closeHandler?: () => void;
  private pendingRequests = new Map<number | string, {
    resolve: (response: JsonRpcResponse) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
  }>();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectDelay = 1000; // ms

  constructor(config: SSETransportConfig) {
    this.config = config;
  }

  /**
   * 连接到服务器
   */
  async connect(): Promise<void> {
    if (this.connected) {
      return;
    }

    try {
      // 创建 EventSource 连接
      // 注意：浏览器原生 EventSource 不支持自定义 headers
      // 如果需要 headers，需要使用后端代理或 polyfill
      this.eventSource = new EventSource(this.config.url);

      // 监听消息事件
      this.eventSource.onmessage = (event: MessageEvent) => {
        try {
          const message = parseMessage(event.data);
          
          // 如果是响应，处理待处理的请求
          if ('id' in message && message.id !== undefined) {
            const pending = this.pendingRequests.get(message.id);
            if (pending) {
              clearTimeout(pending.timeout);
              pending.resolve(message as JsonRpcResponse);
              this.pendingRequests.delete(message.id);
            }
          }
          
          // 调用消息处理器
          this.messageHandler?.(message as JsonRpcResponse | JsonRpcNotification);
        } catch (error) {
          console.error('[SSETransport] Failed to parse message:', error);
        }
      };

      // 监听错误事件
      this.eventSource.onerror = (error: any) => {
        console.error('[SSETransport] EventSource error:', error);
        
        if (this.connected) {
          // 尝试重连
          this.handleReconnect();
        } else {
          const err = new Error('Failed to establish SSE connection');
          this.errorHandler?.(err);
        }
      };

      // 等待连接建立
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Connection timeout'));
        }, 10000);

        this.eventSource!.onopen = () => {
          clearTimeout(timeout);
          this.connected = true;
          this.reconnectAttempts = 0;
          console.log('[SSETransport] Connected');
          resolve(void 0);
        };
      });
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
    if (!this.connected) {
      return;
    }

    // 关闭 EventSource
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = undefined;
    }

    // 拒绝所有待处理的请求
    this.pendingRequests.forEach(({ reject }) => {
      reject(new Error('Connection closed'));
    });
    this.pendingRequests.clear();

    this.connected = false;
    this.closeHandler?.();
    
    console.log('[SSETransport] Disconnected');
  }

  /**
   * 发送请求并等待响应
   */
  async send(request: JsonRpcRequest, timeout = 30000): Promise<JsonRpcResponse> {
    if (!this.connected) {
      throw new Error('Not connected');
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

      // 通过 HTTP POST 发送请求
      const headers = { ...this.config.headers };
      const key = getStoredAPIKey();
      if (key) headers['Authorization'] = `Bearer ${key}`;
      axios.post(this.config.url, request, { headers }).catch(err => {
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
    if (!this.connected) {
      throw new Error('Not connected');
    }

    // 通过 HTTP POST 发送通知
    const headers = { ...this.config.headers };
    const key = getStoredAPIKey();
    if (key) headers['Authorization'] = `Bearer ${key}`;
    axios.post(this.config.url, notification, { headers }).catch(err => {
      console.error('[SSETransport] Failed to send notification:', err);
    });
  }

  /**
   * 设置消息处理器
   */
  onMessage(handler: (message: JsonRpcResponse | JsonRpcNotification) => void): void {
    this.messageHandler = handler;
  }

  /**
   * 设置错误处理器
   */
  onError(handler: (error: Error) => void): void {
    this.errorHandler = handler;
  }

  /**
   * 设置关闭处理器
   */
  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  /**
   * 是否已连接
   */
  isConnected(): boolean {
    return this.connected;
  }

  /**
   * 处理重连逻辑
   */
  private handleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error('[SSETransport] Max reconnect attempts reached');
      this.errorHandler?.(new Error('Max reconnect attempts reached'));
      return;
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);
    
    console.log(`[SSETransport] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    
    setTimeout(() => {
      if (!this.connected) {
        this.connect().catch(err => {
          console.error('[SSETransport] Reconnect failed:', err);
        });
      }
    }, delay);
  }
}
