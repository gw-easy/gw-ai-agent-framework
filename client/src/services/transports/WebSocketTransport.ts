/**
 * WebSocket Transport - WebSocket 传输实现
 * 
 * 使用 WebSocket 进行双向通信，支持实时消息推送和请求响应。
 */

import { Transport, JsonRpcRequest, JsonRpcResponse, JsonRpcNotification, parseMessage, serializeMessage } from '../MCPProtocol';

export interface WebSocketTransportConfig {
  url: string;
  headers?: Record<string, string>;
  reconnectInterval?: number;
  maxReconnectAttempts?: number;
}

export class WebSocketTransport implements Transport {
  private config: WebSocketTransportConfig;
  private ws?: WebSocket;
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
  private heartbeatInterval?: NodeJS.Timeout;
  private lastHeartbeat = Date.now();

  constructor(config: WebSocketTransportConfig) {
    this.config = {
      reconnectInterval: config.reconnectInterval || 3000,
      maxReconnectAttempts: config.maxReconnectAttempts || 10,
      ...config
    };
  }

  /**
   * 连接到服务器
   */
  async connect(): Promise<void> {
    if (this.connected) {
      return;
    }

    return new Promise((resolve, reject) => {
      try {
        // 创建 WebSocket 连接
        this.ws = new WebSocket(this.config.url);

        // 设置二进制类型为 JSON
        this.ws.binaryType = 'blob';

        // 连接成功
        this.ws.onopen = () => {
          console.log('[WebSocketTransport] Connected');
          this.connected = true;
          this.reconnectAttempts = 0;
          
          // 启动心跳检测
          this.startHeartbeat();
          
          resolve();
        };

        // 接收消息
        this.ws.onmessage = (event: MessageEvent) => {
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
            console.error('[WebSocketTransport] Failed to parse message:', error);
          }
        };

        // 错误处理
        this.ws.onerror = (error: Event) => {
          console.error('[WebSocketTransport] WebSocket error:', error);
          const err = new Error('WebSocket connection error');
          this.errorHandler?.(err);
          reject(err);
        };

        // 连接关闭
        this.ws.onclose = (event: CloseEvent) => {
          console.log('[WebSocketTransport] Connection closed:', event.code, event.reason);
          this.connected = false;
          this.stopHeartbeat();
          
          // 拒绝所有待处理的请求
          this.pendingRequests.forEach(({ reject }) => {
            reject(new Error('Connection closed'));
          });
          this.pendingRequests.clear();
          
          this.closeHandler?.();
          
          // 尝试重连（如果不是主动关闭）
          if (event.code !== 1000) {
            this.handleReconnect();
          }
        };

        // 超时处理
        setTimeout(() => {
          if (!this.connected) {
            reject(new Error('WebSocket connection timeout'));
          }
        }, 10000);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        this.errorHandler?.(err);
        reject(err);
      }
    });
  }

  /**
   * 断开连接
   */
  async disconnect(): Promise<void> {
    if (!this.connected || !this.ws) {
      return;
    }

    // 停止心跳
    this.stopHeartbeat();

    // 关闭 WebSocket（正常关闭）
    this.ws.close(1000, 'Client disconnecting');
    this.ws = undefined;
    
    this.connected = false;
    
    console.log('[WebSocketTransport] Disconnected');
  }

  /**
   * 发送请求并等待响应
   */
  async send(request: JsonRpcRequest, timeout = 30000): Promise<JsonRpcResponse> {
    if (!this.connected || !this.ws) {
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

      try {
        const message = serializeMessage(request);
        this.ws!.send(message);
      } catch (error) {
        clearTimeout(timeoutId);
        this.pendingRequests.delete(requestId);
        reject(error);
      }
    });
  }

  /**
   * 发送通知（不需要响应）
   */
  notify(notification: JsonRpcNotification): void {
    if (!this.connected || !this.ws) {
      throw new Error('Not connected');
    }

    try {
      const message = serializeMessage(notification);
      this.ws.send(message);
    } catch (error) {
      console.error('[WebSocketTransport] Failed to send notification:', error);
    }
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
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  /**
   * 启动心跳检测
   */
  private startHeartbeat(): void {
    this.lastHeartbeat = Date.now();
    
    this.heartbeatInterval = setInterval(() => {
      if (!this.connected) {
        this.stopHeartbeat();
        return;
      }

      // 检查上次心跳时间
      const now = Date.now();
      if (now - this.lastHeartbeat > 30000) {
        console.warn('[WebSocketTransport] Heartbeat timeout, reconnecting...');
        this.handleReconnect();
      } else {
        // 发送 ping 消息
        try {
          this.ws?.send(JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: Date.now() }));
          this.lastHeartbeat = now;
        } catch (error) {
          console.error('[WebSocketTransport] Failed to send heartbeat:', error);
        }
      }
    }, 10000); // 每 10 秒检查一次
  }

  /**
   * 停止心跳检测
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = undefined;
    }
  }

  /**
   * 处理重连逻辑
   */
  private handleReconnect(): void {
    if (this.reconnectAttempts >= this.config.maxReconnectAttempts!) {
      console.error('[WebSocketTransport] Max reconnect attempts reached');
      this.errorHandler?.(new Error('Max reconnect attempts reached'));
      return;
    }

    this.reconnectAttempts++;
    const delay = this.config.reconnectInterval! * Math.pow(2, this.reconnectAttempts - 1);
    
    console.log(`[WebSocketTransport] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    
    setTimeout(() => {
      if (!this.connected) {
        this.connect().catch(err => {
          console.error('[WebSocketTransport] Reconnect failed:', err);
        });
      }
    }, delay);
  }
}
