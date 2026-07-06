/**
 * MCP Proxy Service - 后端代理服务
 * 
 * 用于管理本地 MCP Server 进程（stdio 传输），
 * 处理前端请求并转发到子进程，将响应返回给前端。
 */

import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import os from 'os';

/**
 * 在 Windows 上解析命令，确保使用正确的可执行文件
 */
function resolveCommand(command: string): string {
  // 如果已经是完整路径，直接返回
  if (command.includes('\\') || command.includes('/')) {
    return command;
  }
  
  // 在 Windows 上，如果是 npx/npm/node 等命令，尝试添加 .cmd 扩展名
  if (os.platform() === 'win32') {
    const commonCommands = ['npx', 'npm', 'node', 'yarn'];
    if (commonCommands.includes(command.toLowerCase())) {
      // 尝试使用 .cmd 版本
      return `${command}.cmd`;
    }
  }
  
  return command;
}

export interface MCPServerInstance {
  serverId: string;
  process: ChildProcess;
  messageQueue: string[];
  pendingRequests: Map<number | string, (response: any) => void>;
  connected: boolean;
  error?: Error;
  initResponse?: any; // 保存 initialize 响应
}

class MCPProxyService extends EventEmitter {
  private servers = new Map<string, MCPServerInstance>();

  /**
   * 启动 MCP Server 进程
   */
  async startServer(
    serverId: string,
    command: string,
    args: string[] = [],
    env?: Record<string, string>,
    cwd?: string
  ): Promise<void> {
    if (this.servers.has(serverId)) {
      throw new Error(`Server ${serverId} is already running`);
    }

    console.log(`[MCPProxy] Starting server: ${command} ${args.join(' ')}`);

    // 解析命令（Windows 兼容性）
    const resolvedCommand = resolveCommand(command);
    console.log(`[MCPProxy] Resolved command: ${resolvedCommand}`);

    // 合并环境变量
    const mergedEnv = {
      ...process.env,
      ...env
    };

    // 在 Windows 上执行 .cmd/.bat 文件时需要 shell: true
    const isWindows = os.platform() === 'win32';
    const needsShell = isWindows && (
      resolvedCommand.endsWith('.cmd') || 
      resolvedCommand.endsWith('.bat') ||
      resolvedCommand.endsWith('.ps1')
    );

    console.log(`[MCPProxy] Using shell: ${needsShell}`);

    // 启动子进程
    const childProcess = spawn(resolvedCommand, args, {
      env: mergedEnv,
      cwd: cwd || process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: needsShell  // Windows 上执行 .cmd 文件需要 shell
    });

    const instance: MCPServerInstance = {
      serverId,
      process: childProcess,
      messageQueue: [],
      pendingRequests: new Map(),
      connected: false,
    };

    this.servers.set(serverId, instance);

    // 监听 stdout（读取 JSON-RPC 消息）
    let buffer = '';
    childProcess.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      
      // 按行分割消息（JSON-RPC over stdio 使用换行符分隔）
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // 保留最后一个不完整的行
      
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        
        try {
          const message = JSON.parse(trimmedLine);
          
          // 如果是响应，解析对应的待处理请求
          if (message.id !== undefined && instance.pendingRequests.has(message.id)) {
            const resolve = instance.pendingRequests.get(message.id)!;
            instance.pendingRequests.delete(message.id);
            resolve(message);
          }
          
          // 无论是否有 pending request，都加入消息队列（供前端轮询）
          instance.messageQueue.push(trimmedLine);
        } catch (error) {
          console.error('[MCPProxy] Failed to parse message:', trimmedLine, error);
        }
      }
    });

    // 监听 stderr（错误日志）
    childProcess.stderr.on('data', (chunk: Buffer) => {
      console.error(`[MCPProxy:${serverId}]`, chunk.toString());
    });

    // 监听进程退出
    childProcess.on('close', (code: number | null, signal: string | null) => {
      console.log(`[MCPProxy:${serverId}] Process exited with code ${code}, signal ${signal}`);
      instance.connected = false;
      
      // 如果进程在连接前就退出了，拒绝所有待处理的请求
      if (!instance.connected) {
        instance.pendingRequests.forEach((_, requestId) => {
          const pending = instance.pendingRequests.get(requestId);
          if (pending) {
            pending(new Error(`Process exited prematurely with code ${code}, signal ${signal}`));
          }
        });
        instance.pendingRequests.clear();
      }
      
      this.emit('serverClosed', serverId, code, signal);
    });

    // 监听进程错误
    childProcess.on('error', (error: Error) => {
      console.error(`[MCPProxy:${serverId}] Process error:`, error);
      instance.error = error;
      instance.connected = false;
      this.emit('serverError', serverId, error);
    });

    // 等待一小段时间让进程完全启动（特别是 npx 需要下载包）
    await new Promise(resolve => setTimeout(resolve, 2000));
    console.log(`[MCPProxy:${serverId}] Waiting for server to be ready...`);

    // 等待进程启动并发送 initialize 请求
    await new Promise((resolve, reject) => {
      // 增加超时时间到 30 秒，因为 npx 下载需要时间
      const timeout = setTimeout(() => {
        // 清理待处理的请求
        instance.pendingRequests.delete(initRequest.id);
        reject(new Error('Server startup timeout (30s). The process may have exited or not responding. Check if the command is correct and the package can be downloaded.'));
      }, 30000);

      // 发送初始化请求来测试连接
      const initRequest = {
        jsonrpc: '2.0',
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: {
            name: 'vue-agent-framework',
            version: '1.0.0'
          }
        },
        id: Date.now()
      };

      instance.pendingRequests.set(initRequest.id, (response) => {
        clearTimeout(timeout);
        if (response.error) {
          reject(new Error(response.error.message));
        } else {
          instance.connected = true;
          instance.initResponse = response; // 保存初始化响应
          console.log(`[MCPProxy:${serverId}] Server initialized successfully`);
          resolve(void 0);
        }
      });

      // 发送初始化请求
      try {
        childProcess.stdin?.write(JSON.stringify(initRequest) + '\n');
      } catch (writeError) {
        clearTimeout(timeout);
        reject(new Error(`Failed to write to stdin: ${writeError instanceof Error ? writeError.message : String(writeError)}`));
      }
    });
  }

  /**
   * 停止 MCP Server 进程
   */
  async stopServer(serverId: string): Promise<void> {
    const instance = this.servers.get(serverId);
    if (!instance) {
      return;
    }

    console.log(`[MCPProxy] Stopping server: ${serverId}`);

    // 发送 shutdown 通知
    const shutdownNotification = {
      jsonrpc: '2.0',
      method: 'notifications/shutdown',
      params: {}
    };

    try {
      instance.process.stdin?.write(JSON.stringify(shutdownNotification) + '\n');
    } catch (error) {
      console.error('[MCPProxy] Failed to send shutdown notification:', error);
    }

    // 等待进程优雅退出
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        // 强制终止
        instance.process.kill('SIGKILL');
        resolve(void 0);
      }, 3000);

      instance.process.once('close', () => {
        clearTimeout(timeout);
        resolve(void 0);
      });
    });

    // 清理资源
    this.servers.delete(serverId);
    console.log(`[MCPProxy] Server stopped: ${serverId}`);
  }

  /**
   * 发送请求到 MCP Server
   */
  async sendRequest(
    serverId: string,
    request: any,
    timeout = 30000
  ): Promise<any> {
    const instance = this.servers.get(serverId);
    if (!instance) {
      throw new Error(`Server ${serverId} not found`);
    }

    if (!instance.connected) {
      throw new Error(`Server ${serverId} is not connected`);
    }

    return new Promise((resolve, reject) => {
      const requestId = request.id || Date.now();
      request.id = requestId;

      const timeoutId = setTimeout(() => {
        instance.pendingRequests.delete(requestId);
        reject(new Error(`Request timeout: ${request.method}`));
      }, timeout);

      instance.pendingRequests.set(requestId, (response) => {
        clearTimeout(timeoutId);
        if (response.error) {
          reject(new Error(response.error.message));
        } else {
          resolve(response);
        }
      });

      try {
        instance.process.stdin?.write(JSON.stringify(request) + '\n');
      } catch (error) {
        clearTimeout(timeoutId);
        instance.pendingRequests.delete(requestId);
        reject(error);
      }
    });
  }

  /**
   * 发送通知到 MCP Server（不需要响应）
   */
  async sendNotification(serverId: string, notification: any): Promise<void> {
    const instance = this.servers.get(serverId);
    if (!instance) {
      throw new Error(`Server ${serverId} not found`);
    }

    if (!instance.connected) {
      throw new Error(`Server ${serverId} is not connected`);
    }

    try {
      instance.process.stdin?.write(JSON.stringify(notification) + '\n');
    } catch (error) {
      console.error('[MCPProxy] Failed to send notification:', error);
      throw error;
    }
  }

  /**
   * 获取待处理的消息队列
   */
  getPendingMessages(serverId: string): string[] {
    const instance = this.servers.get(serverId);
    if (!instance) {
      return [];
    }

    const messages = [...instance.messageQueue];
    instance.messageQueue = []; // 清空队列
    return messages;
  }

  /**
   * 检查服务器是否运行
   */
  isServerRunning(serverId: string): boolean {
    const instance = this.servers.get(serverId);
    return instance?.connected || false;
  }

  /**
   * 获取所有运行的服务器
   */
  getRunningServers(): string[] {
    return Array.from(this.servers.keys()).filter(id => this.isServerRunning(id));
  }

  /**
   * 获取初始化响应
   */
  getInitResponse(serverId: string): any | null {
    const instance = this.servers.get(serverId);
    return instance?.initResponse || null;
  }

  /**
   * 停止所有服务器
   */
  async stopAllServers(): Promise<void> {
    const promises = Array.from(this.servers.keys()).map(serverId => 
      this.stopServer(serverId)
    );
    
    await Promise.all(promises);
  }
}

// 单例实例
export const mcpProxyService = new MCPProxyService();
