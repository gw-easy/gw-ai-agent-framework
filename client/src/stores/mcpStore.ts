import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { MCPServerConfig, MCPConnectionStatus, MCPTool, MCPResource, MCPPrompt } from '@shared/types/mcp';
import api from '../services/api';
import { Transport } from '../services/MCPProtocol';
import { StdioTransport } from '../services/transports/StdioTransport';
import { SSETransport } from '../services/transports/SSETransport';
import { WebSocketTransport } from '../services/transports/WebSocketTransport';

export const useMcpStore = defineStore('mcp', () => {
  // State
  const servers = ref<MCPServerConfig[]>([]);
  const connectionStatuses = ref<Map<string, MCPConnectionStatus>>(new Map());
  const availableTools = ref<Map<string, MCPTool[]>>(new Map());
  const availableResources = ref<Map<string, MCPResource[]>>(new Map());
  const availablePrompts = ref<Map<string, MCPPrompt[]>>(new Map());
  const loading = ref(false);
  const error = ref<string | null>(null);

  // 存储活跃的传输连接
  const activeTransports = new Map<string, Transport>();

  // ---------- 心跳 & 重连基础设施 ----------

  interface HeartbeatContext {
    heartbeatTimer: ReturnType<typeof setInterval> | null;
    reconnectTimer: ReturnType<typeof setTimeout> | null;
    failCount: number;
    reconnectCount: number;
    /** 是否已被显式停止（用户手动 disconnect 时标记 true，阻止自动重连） */
    stopped: boolean;
  }

  const heartbeatCtx = new Map<string, HeartbeatContext>();

  const HEARTBEAT_INTERVAL_MS = 30_000; // 每 30s 一次心跳
  const HEARTBEAT_MAX_FAIL = 3; // 连续失败 3 次视为断开
  const RECONNECT_BASE_MS = 1000; // 指数退避起始 1s
  const RECONNECT_MAX_MS = 30_000; // 指数退避上限 30s
  const RECONNECT_MAX_ATTEMPTS = 10; // 最多重连 10 次

  function ensureCtx(serverId: string): HeartbeatContext {
    let ctx = heartbeatCtx.get(serverId);
    if (!ctx) {
      ctx = {
        heartbeatTimer: null,
        reconnectTimer: null,
        failCount: 0,
        reconnectCount: 0,
        stopped: false,
      };
      heartbeatCtx.set(serverId, ctx);
    }
    return ctx;
  }

  function clearHeartbeatTimer(ctx: HeartbeatContext) {
    if (ctx.heartbeatTimer) {
      clearInterval(ctx.heartbeatTimer);
      ctx.heartbeatTimer = null;
    }
  }

  function clearReconnectTimer(ctx: HeartbeatContext) {
    if (ctx.reconnectTimer) {
      clearTimeout(ctx.reconnectTimer);
      ctx.reconnectTimer = null;
    }
  }

  function updateStatus(serverId: string, patch: Partial<MCPConnectionStatus>) {
    const prev = connectionStatuses.value.get(serverId) ?? { serverId, status: 'disconnected' };
    connectionStatuses.value.set(serverId, { ...prev, ...patch });
  }

  async function doHeartbeat(serverId: string) {
    const ctx = heartbeatCtx.get(serverId);
    if (!ctx || ctx.stopped) return;
    const transport = activeTransports.get(serverId);
    if (!transport) return;

    try {
      // 轻量 ping：MCP 协议目前没有专门的 ping，用 tools/list 作为健康探针
      const started = Date.now();
      await Promise.race([
        transport.send({
          jsonrpc: '2.0',
          method: 'ping',
          params: {},
          id: `hb-${started}`,
        }),
        // 5s 超时
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error('heartbeat timeout')), 5000)
        ),
      ]);

      ctx.failCount = 0;
      updateStatus(serverId, {
        status: 'connected',
        lastHeartbeat: new Date().toISOString(),
        heartbeatFailCount: 0,
        error: undefined,
      });
    } catch (err) {
      ctx.failCount += 1;
      const errMsg = err instanceof Error ? err.message : String(err);
      updateStatus(serverId, {
        status: 'error',
        heartbeatFailCount: ctx.failCount,
        error: `heartbeat failed (${ctx.failCount}/${HEARTBEAT_MAX_FAIL}): ${errMsg}`,
      });

      console.warn(
        `[MCP] Heartbeat failed for ${serverId} (${ctx.failCount}/${HEARTBEAT_MAX_FAIL}):`,
        err
      );

      if (ctx.failCount >= HEARTBEAT_MAX_FAIL) {
        // 连续失败达到阈值 → 触发重连
        stopHeartbeat(serverId);
        updateStatus(serverId, {
          status: 'reconnecting',
          heartbeatFailCount: ctx.failCount,
        });
        scheduleReconnect(serverId);
      }
    }
  }

  function startHeartbeat(serverId: string) {
    const ctx = ensureCtx(serverId);
    clearHeartbeatTimer(ctx);
    ctx.failCount = 0;
    ctx.stopped = false;

    // 立即做一次，然后再按间隔
    doHeartbeat(serverId).finally(() => {
      if (ctx.stopped) return;
      ctx.heartbeatTimer = setInterval(() => {
        doHeartbeat(serverId).catch(() => {});
      }, HEARTBEAT_INTERVAL_MS);
    });
  }

  function stopHeartbeat(serverId: string) {
    const ctx = heartbeatCtx.get(serverId);
    if (!ctx) return;
    clearHeartbeatTimer(ctx);
    ctx.failCount = 0;
  }

  function restartHeartbeat(serverId: string) {
    // 重连成功后调用：重置失败计数并重启心跳
    const ctx = ensureCtx(serverId);
    ctx.failCount = 0;
    ctx.reconnectCount = 0;
    startHeartbeat(serverId);
  }

  async function scheduleReconnect(serverId: string) {
    const ctx = ensureCtx(serverId);
    if (ctx.stopped) return;
    if (ctx.reconnectCount >= RECONNECT_MAX_ATTEMPTS) {
      updateStatus(serverId, {
        status: 'disconnected',
        error: `重连失败：已达最大重试次数 ${RECONNECT_MAX_ATTEMPTS} 次`,
        reconnectCount: ctx.reconnectCount,
      });
      console.error(`[MCP] Reconnect exhausted for ${serverId}`);
      return;
    }

    ctx.reconnectCount += 1;
    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(2, ctx.reconnectCount - 1),
      RECONNECT_MAX_MS
    );
    const nextAt = new Date(Date.now() + delay).toISOString();

    updateStatus(serverId, {
      status: 'reconnecting',
      reconnectCount: ctx.reconnectCount,
      lastReconnectAt: new Date().toISOString(),
      nextReconnectAt: nextAt,
      error: `第 ${ctx.reconnectCount} 次重连将在 ${Math.round(delay / 1000)}s 后开始`,
    });

    clearReconnectTimer(ctx);
    ctx.reconnectTimer = setTimeout(async () => {
      ctx.reconnectTimer = null;
      if (ctx.stopped) return;

      const config = servers.value.find((s) => s.id === serverId);
      if (!config) return;

      updateStatus(serverId, { status: 'connecting' });
      try {
        // 先彻底清理旧 transport
        const old = activeTransports.get(serverId) as (Transport & { destroy?: () => void }) | undefined;
        if (old) {
          try {
            await old.disconnect();
          } catch {
            // ignore
          }
          try {
            old.destroy?.();
          } catch {
            // ignore
          }
          activeTransports.delete(serverId);
        }

        await connectServerInternal(config, /*isReconnect*/ true);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        updateStatus(serverId, {
          status: 'error',
          error: `重连失败: ${errMsg}`,
        });
        // 失败则继续按指数退避重试
        scheduleReconnect(serverId);
      }
    }, delay);
  }

  function clearReconnect(serverId: string) {
    const ctx = heartbeatCtx.get(serverId);
    if (!ctx) return;
    clearReconnectTimer(ctx);
    ctx.reconnectCount = 0;
  }

  /** 清理某个 server 的全部后台任务（心跳 + 重连） */
  function stopAllBackgroundTasks(serverId: string) {
    const ctx = heartbeatCtx.get(serverId);
    if (!ctx) return;
    ctx.stopped = true;
    clearHeartbeatTimer(ctx);
    clearReconnectTimer(ctx);
    ctx.failCount = 0;
    ctx.reconnectCount = 0;
  }

  /** 清理全部 server 的后台任务（用于 beforeunmount / 组件卸载） */
  function cleanupAllHeartbeatTasks() {
    for (const serverId of heartbeatCtx.keys()) {
      stopAllBackgroundTasks(serverId);
    }
  }

  // ---------- Getters ----------
  const connectedServers = computed(() => 
    servers.value.filter(s => {
      const status = connectionStatuses.value.get(s.id);
      return status?.status === 'connected';
    })
  );

  const totalTools = computed(() => {
    let count = 0;
    availableTools.value.forEach(tools => {
      count += tools.length;
    });
    return count;
  });

  /**
   * 创建传输层实例
   */
  function createTransport(config: MCPServerConfig): Transport {
    switch (config.transport) {
      case 'stdio':
        return new StdioTransport({
          command: config.command || '',
          args: config.args || [],
          env: config.env
        });
      
      case 'sse':
        return new SSETransport({
          url: config.url || '',
          headers: config.headers
        });
      
      case 'websocket':
        return new WebSocketTransport({
          url: config.url || '',
          headers: config.headers
        });
      
      default:
        throw new Error(`Unsupported transport type: ${config.transport}`);
    }
  }

  // Actions
  async function fetchServers() {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.get('/api/mcp/servers');
      servers.value = response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to fetch MCP servers';
      console.error('Error fetching servers:', err);
    } finally {
      loading.value = false;
    }
  }

  async function connectServer(config: MCPServerConfig) {
    return connectServerInternal(config, false);
  }

  /** 连接服务器的内部实现（支持区分手动 vs 自动重连） */
  async function connectServerInternal(config: MCPServerConfig, isReconnect: boolean): Promise<void> {
    loading.value = true;
    error.value = null;

    if (!isReconnect) {
      // 手动连接时，重置 stopped 标志，允许心跳启动
      ensureCtx(config.id).stopped = false;
    }

    // 更新连接状态为connecting
    connectionStatuses.value.set(config.id, {
      serverId: config.id,
      status: 'connecting',
      lastHeartbeat: new Date().toISOString(),
    });

    try {
      // 创建传输层实例
      const transport = createTransport(config);

      // 设置错误处理器
      transport.onError((error) => {
        console.error('[MCP] Transport error:', error);
        updateStatus(config.id, {
          status: 'error',
          error: error.message,
        });

        // 如果不是用户主动停止的，触发重连
        const ctx = heartbeatCtx.get(config.id);
        if (ctx && !ctx.stopped) {
          scheduleReconnect(config.id);
        }
      });

      // 设置关闭处理器
      transport.onClose(() => {
        console.log('[MCP] Connection closed for', config.id);
        updateStatus(config.id, {
          serverId: config.id,
          status: 'disconnected',
        });

        // 清除能力缓存
        availableTools.value.delete(config.id);
        availableResources.value.delete(config.id);
        availablePrompts.value.delete(config.id);

        // 不是用户主动断开 → 触发重连
        const ctx = heartbeatCtx.get(config.id);
        if (ctx && !ctx.stopped) {
          stopHeartbeat(config.id);
          scheduleReconnect(config.id);
        }
      });

      // 连接到服务器
      await transport.connect();

      // 保存传输实例
      activeTransports.set(config.id, transport);

      // 更新为connected状态
      updateStatus(config.id, {
        status: 'connected',
        lastHeartbeat: new Date().toISOString(),
        heartbeatFailCount: 0,
        error: undefined,
      });

      // 添加到服务器列表（如果不存在）
      if (!servers.value.find(s => s.id === config.id)) {
        servers.value.push(config);
      }

      // 获取可用工具、资源和提示词
      await discoverCapabilities(config.id);

      // 连接成功后重置重连计数并启动心跳
      restartHeartbeat(config.id);

      console.log(
        `[MCP] Server ${config.id} connected successfully${isReconnect ? ' (reconnected)' : ''}`
      );
    } catch (err) {
      updateStatus(config.id, {
        status: 'error',
        error: err instanceof Error ? err.message : 'Connection failed',
      });
      error.value = err instanceof Error ? err.message : 'Failed to connect';
      console.error('Error connecting server:', err);

      if (isReconnect) {
        // 重连失败 → 继续重试
        scheduleReconnect(config.id);
      }
      throw err;
    } finally {
      loading.value = false;
    }
  }

  async function disconnectServer(serverId: string) {
    try {
      // 用户主动断开：停止心跳与重连，防止自动重连"复活"
      stopAllBackgroundTasks(serverId);

      const transport = activeTransports.get(serverId) as (Transport & { destroy?: () => void }) | undefined;
      if (transport) {
        try {
          await transport.disconnect();
        } finally {
          // 彻底释放轮询定时器等资源
          if (typeof transport.destroy === 'function') {
            transport.destroy();
          }
        }
        activeTransports.delete(serverId);
      }

      connectionStatuses.value.set(serverId, {
        serverId,
        status: 'disconnected',
      });

      availableTools.value.delete(serverId);
      availableResources.value.delete(serverId);
      availablePrompts.value.delete(serverId);

      console.log(`[MCP] Server ${serverId} disconnected (user-initiated)`);
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to disconnect';
      console.error('Error disconnecting server:', err);
    }
  }

  async function discoverCapabilities(serverId: string) {
    const transport = activeTransports.get(serverId);
    if (!transport) {
      throw new Error(`No active transport for server ${serverId}`);
    }

    try {
      // 从 transport 获取实际的 serverId（可能与 config.id 不同）
      const actualServerId = (transport as any).serverId || serverId;
      console.log(`[MCP] Using serverId: ${actualServerId} (config.id: ${serverId})`);
      
      // 从后端获取已保存的初始化响应（避免重复发送 initialize）
      console.log('[MCP] Fetching cached init response from backend...');
      const initResponse = await api.get('/api/mcp/proxy/init-response', {
        params: { serverId: actualServerId }
      });
      
      const result = initResponse.data.initResponse?.result;
      console.log('[MCP] Initialize response (cached):', result);

      // 获取工具列表
      if (result?.capabilities?.tools) {
        const toolsResponse = await transport.send({
          jsonrpc: '2.0',
          method: 'tools/list',
          params: {},
          id: Date.now() + 1
        });
        
        availableTools.value.set(serverId, toolsResponse.result?.tools || []);
        console.log('[MCP] Tools:', toolsResponse.result?.tools);
      }

      // 获取资源列表
      if (result?.capabilities?.resources) {
        const resourcesResponse = await transport.send({
          jsonrpc: '2.0',
          method: 'resources/list',
          params: {},
          id: Date.now() + 2
        });
        
        availableResources.value.set(serverId, resourcesResponse.result?.resources || []);
        console.log('[MCP] Resources:', resourcesResponse.result?.resources);
      }

      // 获取提示词列表
      if (result?.capabilities?.prompts) {
        const promptsResponse = await transport.send({
          jsonrpc: '2.0',
          method: 'prompts/list',
          params: {},
          id: Date.now() + 3
        });
        
        availablePrompts.value.set(serverId, promptsResponse.result?.prompts || []);
        console.log('[MCP] Prompts:', promptsResponse.result?.prompts);
      }
    } catch (err) {
      console.error('Error discovering capabilities:', err);
      throw err;
    }
  }

  async function callTool(serverId: string, toolName: string, params: any) {
    const transport = activeTransports.get(serverId);
    if (!transport) {
      throw new Error(`No active transport for server ${serverId}`);
    }

    loading.value = true;
    error.value = null;
    
    try {
      const response = await transport.send({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: params
        },
        id: Date.now()
      });
      
      return response.result;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to call tool';
      console.error('Error calling tool:', err);
      throw err;
    } finally {
      loading.value = false;
    }
  }

  async function readResource(serverId: string, uri: string) {
    const transport = activeTransports.get(serverId);
    if (!transport) {
      throw new Error(`No active transport for server ${serverId}`);
    }

    try {
      const response = await transport.send({
        jsonrpc: '2.0',
        method: 'resources/read',
        params: {
          uri
        },
        id: Date.now()
      });
      
      return response.result;
    } catch (err) {
      console.error('Error reading resource:', err);
      throw err;
    }
  }

  async function getPrompt(serverId: string, promptName: string, args?: any) {
    const transport = activeTransports.get(serverId);
    if (!transport) {
      throw new Error(`No active transport for server ${serverId}`);
    }

    try {
      const response = await transport.send({
        jsonrpc: '2.0',
        method: 'prompts/get',
        params: {
          name: promptName,
          arguments: args
        },
        id: Date.now()
      });
      
      return response.result;
    } catch (err) {
      console.error('Error getting prompt:', err);
      throw err;
    }
  }

  function getConnectionStatus(serverId: string): MCPConnectionStatus | undefined {
    return connectionStatuses.value.get(serverId);
  }

  function getServerTools(serverId: string): MCPTool[] {
    return availableTools.value.get(serverId) || [];
  }

  function getServerResources(serverId: string): MCPResource[] {
    return availableResources.value.get(serverId) || [];
  }

  function getServerPrompts(serverId: string): MCPPrompt[] {
    return availablePrompts.value.get(serverId) || [];
  }

  async function addServer(config: MCPServerConfig) {
    try {
      const response = await api.post('/api/mcp/servers', config);
      servers.value.push(response.data);
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to add server';
      console.error('Error adding server:', err);
      return null;
    }
  }

  async function updateServer(serverId: string, config: Partial<MCPServerConfig>) {
    try {
      const response = await api.put(`/api/mcp/servers/${serverId}`, config);
      const index = servers.value.findIndex(s => s.id === serverId);
      if (index !== -1) {
        servers.value[index] = response.data;
      }
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to update server';
      console.error('Error updating server:', err);
      return null;
    }
  }

  async function removeServer(serverId: string) {
    try {
      // 先断开连接
      await disconnectServer(serverId);
      
      // 删除配置
      await api.delete(`/api/mcp/servers/${serverId}`);
      servers.value = servers.value.filter(s => s.id !== serverId);
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to remove server';
      console.error('Error removing server:', err);
    }
  }

  /**
   * 清理所有连接
   */
  async function cleanup() {
    const disconnectPromises = Array.from(activeTransports.keys()).map(serverId => 
      disconnectServer(serverId)
    );
    
    await Promise.all(disconnectPromises);
  }

  /**
   * 同步清理所有传输（用于 beforeunload 等场景，不发起网络请求）
   * 仅释放定时器与内存资源，不调用后端断开 API
   */
  function cleanupAllTransports() {
    // 1. 先停掉所有心跳/重连定时器，防止后台任务"复活"
    cleanupAllHeartbeatTasks();

    // 2. 再释放 transport 资源
    activeTransports.forEach((transport) => {
      try {
        const t = transport as Transport & { destroy?: () => void };
        if (typeof t.destroy === 'function') {
          t.destroy();
        }
      } catch {
        // ignore
      }
    });
    activeTransports.clear();
  }

  return {
    // State
    servers,
    connectionStatuses,
    availableTools,
    availableResources,
    availablePrompts,
    loading,
    error,

    // Getters
    connectedServers,
    totalTools,

    // Actions
    fetchServers,
    connectServer,
    disconnectServer,
    discoverCapabilities,
    callTool,
    readResource,
    getPrompt,
    getConnectionStatus,
    getServerTools,
    getServerResources,
    getServerPrompts,
    addServer,
    updateServer,
    removeServer,
    cleanup,
    cleanupAllTransports,

    // 心跳 & 重连（调试/运维场景可手动调用）
    startHeartbeat,
    stopHeartbeat,
    restartHeartbeat,
    clearReconnect,
    stopAllBackgroundTasks,
    cleanupAllHeartbeatTasks,
  };
});

/**
 * 模块级同步清理入口（供 main.ts 等非组件场景调用）
 * 直接访问 Pinia store（需确保已安装 pinia 插件）
 */
export function cleanupAllTransports(): void {
  try {
    const store = useMcpStore();
    store.cleanupAllTransports();
  } catch {
    // Pinia 尚未初始化或已销毁，忽略
  }
}
