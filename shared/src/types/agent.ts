// Agent运行时相关类型定义

import { AgentSpec } from './spec';
import { Skill } from './skill';
import { MCPTool } from './mcp';

// Agent响应
export interface AgentResponse {
  id: string;
  content: string;
  role: 'assistant';
  timestamp: string;
  metadata?: ResponseMetadata;
}

export interface ResponseMetadata {
  skillsUsed?: string[];
  toolsCalled?: ToolCallRecord[];
  tokensUsed?: number;
  processingTime?: number;
}

export interface ToolCallRecord {
  toolName: string;
  serverId?: string;
  params: any;
  result?: any;
  success: boolean;
  error?: string;
  duration?: number;
}

// 任务规划
export interface TaskPlan {
  /** 计划唯一 ID */
  id: string;
  /** 用户原始目标 */
  goal: string;
  /** 计划步骤列表 */
  steps: TaskStep[];
  /** 当前执行到的步骤索引 */
  currentStepIndex: number;
  /** 计划总体状态 */
  status: 'planning' | 'executing' | 'completed' | 'failed' | 'cancelled';
  /** 计划创建时间 */
  createdAt: string;
  /** 计划完成时间 */
  completedAt?: string;
  /** 可选：本次计划绑定的消息 ID（用于在 UI 中关联展示） */
  messageId?: string;
}

export interface TaskStep {
  id: string;
  description: string;
  type: 'thinking' | 'skill' | 'tool' | 'response';
  skillId?: string;
  toolName?: string;
  toolParams?: any;
  /** 工具/技能执行耗时（毫秒） */
  durationMs?: number;
  /** 执行结果 */
  result?: any;
  /** 步骤生成的内容（展示用，如 thinking 的思考文本、response 的文本） */
  content?: string;
  status: 'pending' | 'in-progress' | 'completed' | 'failed' | 'skipped';
  error?: string;
}

// 对话消息
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  metadata?: MessageMetadata;
}

export interface MessageMetadata {
  specId?: string;
  skillsLoaded?: string[];
  toolsAvailable?: string[];
}

// Agent引擎配置
export interface AgentEngineConfig {
  spec: AgentSpec;
  maxContextLength?: number;
  maxToolCallsPerRequest?: number;
  enableSkillAutoLoading?: boolean;
  enableToolAutoExecution?: boolean;
}

// Agent状态
export interface AgentState {
  initialized: boolean;
  currentSpec?: AgentSpec;
  activeSkills: Set<string>;
  availableTools: MCPTool[];
  isProcessing: boolean;
  error?: string;
}
