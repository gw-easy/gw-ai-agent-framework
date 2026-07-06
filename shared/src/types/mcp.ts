// MCP (Model Context Protocol) 类型定义

import type { MCPServerConfig } from './spec';

export type { MCPServerConfig };

// JSON-RPC 2.0 基础类型
export interface JSONRPCMessage {
  jsonrpc: '2.0';
  id?: string | number;
}

export interface JSONRPCRequest extends JSONRPCMessage {
  id: string | number;
  method: string;
  params?: any;
}

export interface JSONRPCResponse extends JSONRPCMessage {
  id: string | number;
  result?: any;
  error?: JSONRPCError;
}

export interface JSONRPCError {
  code: number;
  message: string;
  data?: any;
}

export interface JSONRPCNotification extends JSONRPCMessage {
  method: string;
  params?: any;
}

// MCP三大原语

// Tool - 可执行的操作
export interface MCPTool {
  name: string;
  description: string;
  inputSchema: JSONSchema;
  serverId?: string;
}

export interface JSONSchema {
  type?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  description?: string;
  enum?: any[];
  [key: string]: any;
}

// Resource - 只读数据源
export interface MCPResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
  serverId?: string;
}

export interface MCPResourceContent {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string; // base64 encoded
}

// Prompt - 预定义的交互模板
export interface MCPPrompt {
  name: string;
  description?: string;
  arguments?: PromptArgument[];
  serverId?: string;
}

export interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface PromptMessage {
  role: 'user' | 'assistant' | 'system';
  content: string | PromptContent;
}

export interface PromptContent {
  type: 'text' | 'image' | 'resource';
  text?: string;
  data?: string;
  mimeType?: string;
  resource?: MCPResourceContent;
}

// MCP Client接口
export interface MCPClient {
  connect(server: MCPServerConfig): Promise<void>;
  disconnect(serverId?: string): Promise<void>;
  isConnected(serverId: string): boolean;
  
  // Tools
  listTools(serverId?: string): Promise<MCPTool[]>;
  callTool(serverId: string, toolName: string, params: any): Promise<any>;
  
  // Resources
  listResources(serverId?: string): Promise<MCPResource[]>;
  readResource(serverId: string, uri: string): Promise<MCPResourceContent>;
  
  // Prompts
  listPrompts(serverId?: string): Promise<MCPPrompt[]>;
  getPrompt(serverId: string, name: string, args?: any): Promise<PromptMessage[]>;
  
  // Server info
  getServerInfo(serverId: string): Promise<MCPServerInfo>;
}

export interface MCPServerInfo {
  id: string;
  name: string;
  version?: string;
  capabilities: MCPCapabilities;
  connected: boolean;
  lastConnected?: string;
}

export interface MCPCapabilities {
  tools?: boolean;
  resources?: boolean;
  prompts?: boolean;
}

// 传输层接口
export interface Transport {
  connect(): Promise<void>;
  send(message: JSONRPCRequest | JSONRPCNotification): Promise<void>;
  onMessage(callback: (msg: JSONRPCResponse | JSONRPCNotification) => void): void;
  onError(callback: (error: Error) => void): void;
  close(): Promise<void>;
  isConnected(): boolean;
}

// MCP连接状态
export interface MCPConnectionStatus {
  serverId: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error' | 'reconnecting';
  error?: string;
  lastHeartbeat?: string;
  /** 连续心跳失败次数 */
  heartbeatFailCount?: number;
  /** 当前重连尝试次数 */
  reconnectCount?: number;
  /** 最近一次重连时间 */
  lastReconnectAt?: string;
  /** 下次重连的时间（用于 UI 展示倒计时） */
  nextReconnectAt?: string;
}

// MCP初始化请求/响应
export interface InitializeRequest {
  protocolVersion: string;
  capabilities: ClientCapabilities;
  clientInfo: ClientInfo;
}

export interface InitializeResponse {
  protocolVersion: string;
  capabilities: ServerCapabilities;
  serverInfo: ServerInfo;
}

export interface ClientInfo {
  name: string;
  version: string;
}

export interface ServerInfo {
  name: string;
  version: string;
}

export interface ClientCapabilities {
  experimental?: Record<string, any>;
  sampling?: object;
  roots?: {
    listChanged?: boolean;
  };
}

export interface ServerCapabilities {
  experimental?: Record<string, any>;
  logging?: object;
  prompts?: {
    listChanged?: boolean;
  };
  resources?: {
    subscribe?: boolean;
    listChanged?: boolean;
  };
  tools?: {
    listChanged?: boolean;
  };
}
