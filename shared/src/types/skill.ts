// Skills类型定义 - 模块化技能管理系统

export interface Skill {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  metadata: SkillMetadata;
  content: SkillContent;
  resources?: Resource[];
  scripts?: Script[];
  createdAt?: string;
  updatedAt?: string;
}

export interface SkillMetadata {
  author: string;
  tags: string[];
  triggerKeywords: string[];
  estimatedTokens: number;
  dependencies?: string[];
  compatibility?: string[];
}

export interface SkillContent {
  instructions: string;      // 核心指令
  examples?: Example[];       // 使用示例
  references?: Reference[];   // 参考资料
}

export interface Example {
  title: string;
  input: string;
  output: string;
  explanation?: string;
}

export interface Reference {
  title: string;
  url?: string;
  content?: string;
  type: 'document' | 'code' | 'tutorial';
}

export interface Resource {
  name: string;
  path: string;
  type: 'file' | 'template' | 'data';
  content?: string;
}

export interface Script {
  name: string;
  path: string;
  language: 'javascript' | 'python' | 'bash' | 'other';
  description?: string;
}

// 渐进式披露的两层结构 - 发现层(轻量级)
export interface SkillDiscovery {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  author: string;
  tags: string[];
  triggerKeywords: string[];
  estimatedTokens: number;
  enabled: boolean;
}

// Skill加载状态
export interface SkillLoadStatus {
  id: string;
  status: 'not-loaded' | 'loading' | 'loaded' | 'error';
  error?: string;
  loadedAt?: string;
}

// Skill分类
export type SkillCategory = 
  | 'development'
  | 'analysis'
  | 'writing'
  | 'research'
  | 'communication'
  | 'productivity'
  | 'custom';
