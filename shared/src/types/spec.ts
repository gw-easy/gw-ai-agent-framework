/**
 * Spec类型定义 - AI Agent的行为规范和配置标准
 * 定义了AI Agent的核心配置结构，包括模型设置、行为规则、工具引用等
 */

/**
 * AI Agent的完整规格定义
 * 包含Agent的身份信息、模型配置、行为准则以及可用的工具和技能
 */
export interface AgentSpec {
  /** Agent的唯一标识符 */
  id: string;
  /** Agent的名称 */
  name: string;
  /** Agent的版本号 */
  version: string;
  /** Agent的描述信息 */
  description: string;
  /** 使用的LLM模型配置 */
  model: ModelConfig;
  /** Agent的行为规则和约束 */
  behavior: BehaviorRules;
  /** Agent可调用的工具列表 */
  tools: ToolReference[];
  /** Agent具备的技能列表 */
  skills: SkillReference[];
  /** MCP服务器配置列表 */
  mcpServers: MCPServerConfig[];
  /** 创建时间 (ISO格式) */
  createdAt?: string;
  /** 最后更新时间 (ISO格式) */
  updatedAt?: string;
}

/**
 * LLM模型配置接口
 * 定义与大型语言模型交互所需的参数和认证信息
 */
export interface ModelConfig {
  /** 模型提供商类型 */
  provider: 'openai' | 'anthropic' | 'qwen' | 'dashscope' | 'custom';
  /** 具体的模型名称或ID */
  model: string;
  /** API密钥 (可选，建议通过环境变量管理) */
  apiKey?: string;
  /** 自定义API基础URL (用于私有部署或代理) */
  baseUrl?: string;
  /** 温度参数，控制输出的随机性 (0-2) */
  temperature?: number;
  /** 最大生成令牌数 */
  maxTokens?: number;
  /** Top-p采样参数，控制核采样范围 (0-1) */
  topP?: number;
  /** 频率惩罚，降低重复出现词元的概率 (-2.0到2.0) */
  frequencyPenalty?: number;
  /** 存在惩罚，鼓励模型谈论新主题 (-2.0到2.0) */
  presencePenalty?: number;
}

/**
 * Agent行为规则接口
 * 定义Agent的系统提示词、约束条件和输出风格
 */
export interface BehaviorRules {
  /** 系统提示词，定义Agent的核心角色和行为准则 */
  systemPrompt: string;
  /** 行为约束列表，限制Agent的操作范围 */
  constraints: string[];
  /** 期望的输出格式 (如: json, markdown, plain text) */
  outputFormat?: string;
  /** 交流语气风格 */
  tone?: 'professional' | 'casual' | 'friendly' | 'formal';
  /** 主要使用的语言代码 (如: zh-CN, en-US) */
  language?: string;
}

/**
 * 工具引用接口
 * 定义Agent可以调用的外部工具或功能
 */
export interface ToolReference {
  /** 工具的唯一标识符 */
  id: string;
  /** 工具名称 */
  name: string;
  /** 工具功能描述 */
  description: string;
  /** 工具来源类型 */
  source: 'mcp' | 'builtin' | 'custom';
  /** 关联的MCP服务器ID (当source为'mcp'时有效) */
  serverId?: string;
}

/**
 * 技能引用接口
 * 定义Agent内置或加载的技能模块
 */
export interface SkillReference {
  /** 技能的唯一标识符 */
  id: string;
  /** 技能名称 */
  name: string;
  /** 是否启用该技能 */
  enabled: boolean;
  /** 技能优先级，数值越高优先级越高 */
  priority?: number;
}

/**
 * MCP (Model Context Protocol) 服务器配置接口
 * 定义与外部MCP服务器连接所需的参数
 */
export interface MCPServerConfig {
  /** 服务器的唯一标识符 */
  id: string;
  /** 服务器名称 */
  name: string;
  /** 服务器描述 */
  description?: string;
  /** 通信传输协议类型 */
  transport: 'stdio' | 'sse' | 'websocket';
  /** 启动命令 (用于stdio传输) */
  command?: string;
  /** 命令参数 (用于stdio传输) */
  args?: string[];
  /** 服务器URL (用于sse或websocket传输) */
  url?: string;
  /** 环境变量配置 */
  env?: Record<string, string>;
  /** HTTP请求头配置 */
  headers?: Record<string, string>;
  /** 连接超时时间 (毫秒) */
  timeout?: number;
  /** 是否启用该服务器 */
  enabled: boolean;
}

/**
 * Spec验证结果接口
 * 包含对AgentSpec配置的有效性检查结果
 */
export interface SpecValidationResult {
  /** 配置是否有效 */
  isValid: boolean;
  /** 错误列表，阻止配置生效的问题 */
  errors: ValidationError[];
  /** 警告列表，建议优化但不阻止配置生效的问题 */
  warnings: ValidationWarning[];
}

/**
 * 验证错误接口
 * 表示配置中的严重错误
 */
export interface ValidationError {
  /** 出错的字段路径 */
  field: string;
  /** 错误描述信息 */
  message: string;
  /** 严重程度，固定为'error' */
  severity: 'error';
}

/**
 * 验证警告接口
 * 表示配置中的潜在问题或建议
 */
export interface ValidationWarning {
  /** 涉及的字段路径 */
  field: string;
  /** 警告描述信息 */
  message: string;
  /** 严重程度，固定为'warning' */
  severity: 'warning';
}
