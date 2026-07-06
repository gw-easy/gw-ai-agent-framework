/**
 * MCP Protocol - JSON-RPC 2.0 实现
 * Model Context Protocol 核心协议层
 */

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  method: string;
  params?: any;
  id: number | string;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  result?: any;
  error?: JsonRpcError;
  id: number | string;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: any;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: any;
}

// MCP 标准错误码
export const MCP_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

/**
 * 创建 JSON-RPC 请求
 */
export function createRequest(
  method: string,
  params: any = {},
  id: number | string = Date.now()
): JsonRpcRequest {
  return {
    jsonrpc: '2.0',
    method,
    params,
    id,
  };
}

/**
 * 创建 JSON-RPC 通知（无 ID）
 */
export function createNotification(method: string, params: any = {}): JsonRpcNotification {
  return {
    jsonrpc: '2.0',
    method,
    params,
  };
}

/**
 * 创建 JSON-RPC 成功响应
 */
export function createSuccessResponse(id: number | string, result: any): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    result,
    id,
  };
}

/**
 * 创建 JSON-RPC 错误响应
 */
export function createErrorResponse(
  id: number | string,
  code: number,
  message: string,
  data?: any
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    error: {
      code,
      message,
      data,
    },
    id,
  };
}

/**
 * 解析 JSON-RPC 消息
 */
export function parseMessage(message: string): JsonRpcRequest | JsonRpcResponse | JsonRpcNotification {
  try {
    const parsed = JSON.parse(message);
    
    // 验证 jsonrpc 版本
    if (parsed.jsonrpc !== '2.0') {
      throw new Error('Invalid JSON-RPC version');
    }
    
    return parsed;
  } catch (error) {
    throw new Error(`Failed to parse JSON-RPC message: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * 序列化 JSON-RPC 消息
 */
export function serializeMessage(message: JsonRpcRequest | JsonRpcResponse | JsonRpcNotification): string {
  return JSON.stringify(message);
}

/**
 * 判断消息类型
 */
export function isRequest(message: any): message is JsonRpcRequest {
  return message && message.method !== undefined && message.id !== undefined;
}

export function isResponse(message: any): message is JsonRpcResponse {
  return message && (message.result !== undefined || message.error !== undefined) && message.id !== undefined;
}

export function isNotification(message: any): message is JsonRpcNotification {
  return message && message.method !== undefined && message.id === undefined;
}

/**
 * MCP 传输层接口
 */
export interface Transport {
  /**
   * 连接到服务器
   */
  connect(): Promise<void>;
  
  /**
   * 断开连接
   */
  disconnect(): Promise<void>;
  
  /**
   * 发送请求并等待响应
   */
  send(request: JsonRpcRequest, timeout?: number): Promise<JsonRpcResponse>;
  
  /**
   * 发送通知（不需要响应）
   */
  notify(notification: JsonRpcNotification): void;
  
  /**
   * 设置消息处理器
   */
  onMessage(handler: (message: JsonRpcResponse | JsonRpcNotification) => void): void;
  
  /**
   * 设置错误处理器
   */
  onError(handler: (error: Error) => void): void;
  
  /**
   * 设置关闭处理器
   */
  onClose(handler: () => void): void;
  
  /**
   * 是否已连接
   */
  isConnected(): boolean;

  /**
   * 彻底释放资源（定时器、事件监听等），可选实现
   */
  destroy?(): void;
}

/**
 * MCP 能力接口
 */
export interface MCPCapabilities {
  tools?: {
    listChanged?: boolean;
  };
  resources?: {
    subscribe?: boolean;
    listChanged?: boolean;
  };
  prompts?: {
    listChanged?: boolean;
  };
  logging?: {
    level?: string;
  };
}

/**
 * MCP 工具定义
 */
export interface MCPTool {
  name: string;
  description?: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, any>;
    required?: string[];
  };
}

/**
 * MCP 资源定义
 */
export interface MCPResource {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

/**
 * MCP 提示词定义
 */
export interface MCPPrompt {
  name: string;
  description?: string;
  arguments?: Array<{
    name: string;
    description?: string;
    required?: boolean;
  }>;
}

/**
 * MCP 初始化结果
 */
export interface MCPInitializeResult {
  protocolVersion: string;
  capabilities: MCPCapabilities;
  serverInfo?: {
    name: string;
    version?: string;
  };
}
