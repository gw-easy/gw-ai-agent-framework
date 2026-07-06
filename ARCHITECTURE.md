# 项目架构文档

> 本文档描述 `ai-agent-framework` 的整体架构、模块划分、数据流、核心设计模式与部署策略，便于新成员快速理解系统全貌。
>
> - 文档版本：**2.0**
> - 最后更新：**2026-06-26**
> - 适用代码版本：当前 `main` 分支

---

## 目录

- [1. 系统架构总览](#1-系统架构总览)
- [2. 技术栈与依赖](#2-技术栈与依赖)
- [3. 目录结构](#3-目录结构)
- [4. 模块依赖关系](#4-模块依赖关系)
- [5. 前端架构](#5-前端架构)
- [6. 后端架构](#6-后端架构)
- [7. Agent 引擎核心](#7-agent-引擎核心)
- [8. 数据模型](#8-数据模型)
- [9. 关键数据流](#9-关键数据流)
- [10. 核心设计模式](#10-核心设计模式)
- [11. 安全架构](#11-安全架构)
- [12. 性能与优化](#12-性能与优化)
- [13. 测试策略](#13-测试策略)
- [14. 部署架构](#14-部署架构)
- [15. 扩展性设计](#15-扩展性设计)
- [16. 待办 / 演进方向](#16待办--演进方向)

---

## 1. 系统架构总览

```
┌────────────────────────────────────────────────────────────────────┐
│                          用户浏览器                                │
│                    http://localhost:5173                            │
└───────────────────────────┬────────────────────────────────────────┘
                            │ HTTP / REST
                            │ SSE (LLM 流式输出)
                            │ WebSocket (预留)
┌───────────────────────────▼────────────────────────────────────────┐
│                 Client — Vue 3 + TypeScript                        │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │  Router           Views              Stores (Pinia)           │  │
│  │  /                HomeView           specStore               │  │
│  │  /spec            SpecManager        skillStore              │  │
│  │  /skills          SkillManager       mcpStore               │  │
│  │  /mcp             MCPManager         authStore               │  │
│  │  /chat            AgentChat         chatStore               │  │
│  │  /login           Login                                       │  │
│  └───────────────────────────────────────────────────────────────┘  │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │  Services (业务编排层，纯前端)                                │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐  │  │
│  │  │ AgentEngine  │  │ AgentPlanner │  │    SkillRouter     │  │  │
│  │  └──────────────┘  └──────────────┘  └────────────────────┘  │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐  │  │
│  │  │ MCPProtocol  │  │ Transport ×3 │  │   api / sse        │  │  │
│  │  └──────────────┘  └──────────────┘  └────────────────────┘  │  │
│  └───────────────────────────────────────────────────────────────┘  │
└───────────────────────────┬────────────────────────────────────────┘
                            │ Axios HTTP
                            │ Vite Proxy: /api → :3000
┌───────────────────────────▼────────────────────────────────────────┐
│              Server — Node.js + Express + TypeScript                │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │  API 路由 (Express Router)                                    │  │
│  │  /api/auth        /api/spec        /api/skills               │  │
│  │  /api/mcp        /api/chat        /api/chat/stream           │  │
│  │  /health                                                        │  │
│  └───────────────────────────────────────────────────────────────┘  │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │  Middleware & Services                                        │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐  │  │
│  │  │ auth (API Key)│  │ database     │  │       llm          │  │  │
│  │  └──────────────┘  └──────────────┘  └────────────────────┘  │  │
│  │  ┌──────────────┐                                              │  │  │
│  │  │ mcpProxy     │  ← 管理本地 stdio MCP 子进程                │  │  │
│  │  └──────────────┘                                              │  │
│  └───────────────────────────────────────────────────────────────┘  │
└───────────────────────────┬────────────────────────────────────────┘
                            │
             ┌──────────────┼──────────────┐
             │              │              │
   ┌─────────▼──────┐ ┌────▼─────┐ ┌──────▼──────┐
   │   data/specs/   │ │  SQLite  │ │  skills/   │
   │   *.json        │ │ (sql.js) │ │  SKILL.md  │
   └─────────────────┘ └──────────┘ └─────────────┘
```

---

## 2. 技术栈与依赖

| 层       | 技术                                                   | 用途                            |
| -------- | ------------------------------------------------------ | ------------------------------- |
| 前端框架 | Vue 3 `<script setup>` + TypeScript                    | UI 开发                         |
| 状态管理 | Pinia                                                  | 全局 Store                      |
| 路由     | Vue Router 4                                           | 单页应用路由                    |
| HTTP     | Axios + 原生 `fetch`（SSE）                            | 与后端通信                      |
| 构建工具 | Vite 5                                                 | 开发服务器 / 打包               |
| 后端框架 | Express 4 + TypeScript                                 | REST API                        |
| 数据库   | `sql.js`（SQLite 纯 JS 实现，降级 JSON 文件）          | 对话历史 + 用户/API Key         |
| 鉴权     | 自研 API Key 中间件（`sha256` hash + SQLite 存储）     | 所有 `/api/*` 保护             |
| LLM     | 阿里云 DashScope / 兼容 OpenAI 协议的任意模型          | 文本生成、工具调用、流式响应    |
| MCP     | 自研 JSON-RPC 2.0 协议栈 + 3 种 Transport             | Tool/Resource/Prompt 调用       |
| 进程管理 | Node `child_process`                                   | 启动本地 stdio MCP Server       |
| 测试     | Vitest + Vue Test Utils + Supertest                   | 单元 / 集成测试                 |
| 部署     | Docker (多阶段构建) + docker-compose + Nginx 反向代理 | 生产部署                        |

---

## 3. 目录结构

```
ai-agent-framework/
├── client/                  # 前端（Vue 3 SPA）
│   ├── src/
│   │   ├── router/          # Vue Router 配置
│   │   ├── stores/          # Pinia Stores（spec/skill/mcp/chat/auth）
│   │   ├── services/        # 业务编排层
│   │   │   ├── AgentEngine.ts       # Agent 单轮/流式/规划式请求入口
│   │   │   ├── AgentPlanner.ts      # 多步计划生成与执行
│   │   │   ├── SkillRouter.ts       # Fast/LLM 双路径技能路由
│   │   │   ├── MCPProtocol.ts       # JSON-RPC 2.0 基础类型
│   │   │   ├── api.ts / sse.ts      # HTTP 客户端 + SSE 客户端
│   │   │   └── transports/          # SSE / Stdio / WebSocket Transport
│   │   └── views/           # 页面组件
│   └── vite.config.ts
│
├── server/                  # 后端（Express）
│   ├── src/
│   │   ├── api/             # 路由定义
│   │   │   ├── auth.ts             # 登录 / API Key 管理
│   │   │   ├── spec.ts             # Spec CRUD
│   │   │   ├── skills.ts           # Skill 发现 / 加载
│   │   │   ├── mcp.ts              # MCP 服务器管理 / 代理转发
│   │   │   └── chat.ts             # LLM 调用 / SSE 流式
│   │   ├── middleware/
│   │   │   └── auth.ts             # API Key 校验中间件
│   │   └── services/
│   │       ├── auth.ts             # 用户 / API Key 数据层
│   │       ├── database.ts         # SQLite（降级 JSON）对话历史
│   │       ├── llm.ts              # LLM 适配（DashScope 等）
│   │       └── mcpProxy.ts         # stdio MCP 子进程代理
│   ├── tests/              # Vitest + Supertest 测试
│   └── types/              # sql.js 类型声明
│
├── shared/                  # 前后端共享类型定义
│   └── src/types/
│       ├── spec.ts               # AgentSpec / ModelConfig / BehaviorRules
│       ├── skill.ts              # Skill / SkillDiscovery / SkillMetadata
│       ├── mcp.ts                # MCPTool / MCPResource / Transport
│       └── agent.ts              # ChatMessage / TaskPlan / AgentResponse
│
├── data/
│   ├── specs/               # 用户 Spec 配置（*.json）
│   ├── mcp-servers/         # MCP 服务器配置（*.json）
│   └── db/                  # SQLite 文件（chat.sqlite / auth.sqlite）
│
├── skills/                  # Skill 目录（每个 Skill 一个 SKILL.md）
│   ├── code-skill/SKILL.md
│   └── ...
│
├── ARCHITECTURE.md          # 本文档
├── README.md
├── Dockerfile
├── docker-compose.yml
└── package.json             # 根 workspace 脚本
```

---

## 4. 模块依赖关系

```
                ┌──────────────────────────────┐
                │     Shared Types Module      │
                │   (shared/src/types/*.ts)    │
                │   spec / skill / mcp / agent │
                └─────────────┬────────────────┘
                              │ 被两端 import
               ┌──────────────┴──────────────┐
               │                              │
    ┌───────────▼───────────┐      ┌───────────▼───────────┐
    │     Client Module     │      │     Server Module     │
    │  Vue3 + Pinia + Axios │      │  Express + Services   │
    └───────────┬──────────┘      └───────────┬───────────┘
                │ HTTP / SSE                     │ File IPC / SQLite
                └──────────── 网络边界 ──────────┘

client/services 内部依赖：
    AgentEngine  ──▶  SkillStore / McpStore / api / sse
    AgentPlanner ──▶  PlannableAgentEngine 接口（由 AgentEngine 实现）
                 ──▶  SkillRouter
    SkillRouter  ──▶  Skill[] + 可选 LLM（走 AgentEngine.callRawLLM）
    MCPProtocol  ──▶  Transport 抽象 + JSON-RPC 消息
    Transport    ──▶  SSETransport / StdioTransport / WebSocketTransport

server/services 内部依赖：
    chat.ts  ──▶ llm.ts (callLLM / streamLLM)
              ──▶ database.ts (对话历史)
              ──▶ fs (加载 Spec model 配置)
    mcp.ts   ──▶ mcpProxy.ts (子进程管理)
    auth.ts  ──▶ services/auth.ts + middleware/auth.ts
```

---

## 5. 前端架构

### 5.1 技术选型

- **Vue 3 `<script setup>`**：更简洁的组件语法，配合 Composition API 实现逻辑复用。
- **Pinia**：取代 Vuex，类型友好，API 简洁。
- **Vite 5**：冷启动快、HMR 迅速，开发体验优良。

### 5.2 页面清单

| 路径     | 视图           | 功能简介                                      |
| -------- | -------------- | --------------------------------------------- |
| `/`      | HomeView       | 仪表盘：已配置 Spec / Skill / MCP 概览         |
| `/spec`  | SpecManager    | AgentSpec 增删改查 + 在线校验                 |
| `/skills`| SkillManager   | Skill 目录浏览（渐进式加载）                  |
| `/mcp`   | MCPManager     | MCP 服务器连接、工具浏览、健康检测            |
| `/chat`  | AgentChat      | 与 Agent 对话，支持流式 / 计划式两种模式      |
| `/login` | Login          | API Key 登录                                  |

### 5.3 状态管理（Pinia Stores）

每个 Store 遵循统一的 **Options + Setup 混合风格**：

```typescript
export const useXxxStore = defineStore('xxx', () => {
  // State (ref / reactive)
  const data = ref<Type[]>([])

  // Getters (computed)
  const filtered = computed(() => ...)

  // Actions (async functions)
  async function fetchData() { ... }

  return { data, filtered, fetchData }
})
```

| Store       | 核心职责                                                     |
| ----------- | ------------------------------------------------------------ |
| `specStore` | 加载、保存、校验 AgentSpec                                   |
| `skillStore`| 渐进式加载 Skill（discover → load）                         |
| `mcpStore`  | 维护 MCP 连接状态、工具缓存、调用转发                       |
| `chatStore` | 管理会话列表、消息、AbortController、LLM 流状态             |
| `authStore` | 持有当前 API Key / 用户信息                                 |

### 5.4 业务编排层（Services）

前端所有业务流最终落到 `client/src/services/`：

- **`AgentEngine`**：Agent 单例，三大入口：
  - `processRequest`：同步一次请求（Mock / Real LLM 通用）
  - `processRequestStreaming`：SSE 流式请求，支持多轮工具调用
  - `processRequestPlanned`：委托给 `AgentPlanner` 做多步计划执行
- **`AgentPlanner`**：复杂任务拆解，逐步执行 `thinking / skill / tool / response` 四类步骤，通过 `PlanEvent` 实时汇报进度。
- **`SkillRouter`**：双路径路由，Fast Path（关键词匹配）始终可用，Deep Path（LLM 精排）按需启用。
- **`MCPProtocol` + Transport 层**：提供 `SSETransport`、`StdioTransport`、`WebSocketTransport` 三种传输实现，统一为 `Transport` 接口。

---

## 6. 后端架构

### 6.1 技术选型

- **Express 4**：成熟稳定的 Node.js Web 框架。
- **`sql.js`（SQLite 纯 JS 版）**：免原生编译、数据文件即拷即用，不依赖外部数据库服务。
- **降级策略**：SQLite 初始化失败时，自动降级为 JSON 文件存储，保证开发/单机可用性。

### 6.2 中间件与入口

`server/src/index.ts`：

1. `loadEnv()`：多路径候选加载 `.env`（兼容 `tsx` / `node dist` / 多 CWD 启动）。
2. `cors()`、`bodyParser.json()` 等基础中间件。
3. `/skills` 目录以静态资源暴露。
4. 挂路由：
   - `/api/auth`（公开）
   - `/api/spec`、`/api/skills`、`/api/mcp`、`/api/chat`（**均需 `requireAuth()` API Key 校验**）
5. `/health` 健康检查。
6. 生产模式下，Express 同时托管 `client/dist` 构建产物，并启用 SPA fallback。
7. 启动前等待 `waitForInit`（SQLite 对话库）与 `ensureAuthInit`（鉴权库）完成，避免首个 API 竞态。

### 6.3 路由总览

| 方法   | 路径                | 说明                               |
| ------ | ------------------- | ---------------------------------- |
| POST   | `/api/auth/login`   | 使用 API Key 登录                  |
| GET    | `/api/auth/me`      | 当前用户信息                       |
| POST   | `/api/auth/keys`    | 创建 API Key                       |
| GET    | `/api/spec`         | Spec 列表                          |
| GET    | `/api/spec/:id`     | 读取 Spec                          |
| POST   | `/api/spec`         | 创建 Spec                          |
| PUT    | `/api/spec/:id`     | 更新 Spec                          |
| DELETE | `/api/spec/:id`     | 删除 Spec                          |
| GET    | `/api/skills`       | 发现 Skill（仅元数据）             |
| GET    | `/api/skills/:id`   | 加载 Skill 完整内容                |
| POST   | `/api/mcp/connect`  | 建立 MCP 连接                      |
| GET    | `/api/mcp/tools`    | 拉取已连接服务器的工具             |
| POST   | `/api/mcp/call`     | 代理调用某 MCP 工具                |
| POST   | `/api/chat`         | 非流式 LLM 调用（含 tools）        |
| POST   | `/api/chat/stream`  | SSE 流式 LLM 调用（含 tools）      |
| GET    | `/health`           | 健康检查                           |

### 6.4 Services

- **`services/auth.ts`**：`users` / `api_keys` 表管理，API Key 以 `sha256` hash 存储，支持 `last_used_at` 追踪。
- **`services/database.ts`**：按 `spec_id` 存储对话消息（user/assistant/system），支持按时间拉取、全量替换、追加与清空；提供 SQLite + JSONFallback 双实现。
- **`services/llm.ts`**：对接 LLM 厂商，统一 `callLLM` / `streamLLM`；封装 `testLLMApiKey` 健康检查，支持展示 Key 掩码。
- **`services/mcpProxy.ts`**：在服务端 `spawn` 本地 stdio MCP Server 子进程，维护请求队列与 `initialize` 握手，屏蔽子进程生命周期给前端。

---

## 7. Agent 引擎核心

### 7.1 AgentEngine 三类请求入口

```
                 AgentEngine (单例)
                          │
     ┌────────────────────┼────────────────────┐
     │                    │                    │
processRequest    processRequestStreaming   processRequestPlanned
  (同步/一次)       (SSE 流式 + 多轮工具)      (AgentPlanner 多步计划)
     │                    │                    │
     └──────────┬─────────┴─────────┬──────────┘
                │                   │
                ▼                   ▼
         buildSystemPrompt    SkillRouter / AgentPlanner
         selectSkills          (thinking/skill/tool/response)
         callLLM*             synthesize(plan+ctx)
```

### 7.2 Skill 选择策略

1. 根据 `spec.skills[].enabled` 过滤。
2. 使用 `skillStore.discoveredSkills[].metadata.triggerKeywords` 做关键词匹配。
3. 若无匹配，回退到 Spec 中第一个启用的 Skill。
4. `SkillRouter` 可在开启"深度思考"时对候选做 LLM 精排。

### 7.3 工具调用流程

1. 收集所有已连接 MCP Server 的工具，以 `serverId:toolName` 形式命名。
2. 拼成 LLM `tools` 参数（`function` 工具定义）。
3. LLM 返回 `tool_calls` 时：
   - 填充 `assistant(tool_calls=...)` 消息；
   - 调用 `mcpStore.callTool(serverId, toolName, args)`；
   - 把结果作为 `tool` 消息回灌；
   - 再次请求 LLM，直到无 tool_calls 或达到 `maxToolCalls`（默认 5）。
4. 超过上限时返回"已达最大调用次数限制"，避免死循环。

### 7.4 Mock 模式

未配置真实 API Key 时，`AgentEngine` 会自动进入 **Mock 模式**：
- 使用基于关键词（法律、劳动、离婚等）的规则生成示例回复；
- 工具调用被原样回显，便于前端联调 UI；
- 便于在无外网环境下完整演示 Agent 行为。

### 7.5 Planner 规划执行

`AgentPlanner` 将复杂请求拆解为 `thinking / skill / tool / response` 四类步骤：

| 步骤类型   | 作用                                               |
| ---------- | -------------------------------------------------- |
| `thinking` | 分析用户意图，默认启发式；开启 `deepThinking` 时用 LLM |
| `skill`    | 加载并注入命中 Skill 的指令                         |
| `tool`     | 调用 MCP 工具                                      |
| `response` | 综合上述步骤结果，调用 LLM 生成最终回答             |

每步通过 `PlanEvent` 回调上报（`plan-created / step-started / step-completed / plan-completed`），UI 层可做逐步渲染。

---

## 8. 数据模型

### 8.1 AgentSpec（`shared/src/types/spec.ts`）

核心字段：

- `id / name / version / description`：身份元数据
- `model: ModelConfig`：`provider / model / apiKey / baseUrl / temperature / maxTokens / topP ...`
- `behavior: BehaviorRules`：`systemPrompt / constraints[] / outputFormat / tone / language`
- `tools: ToolReference[]`：工具引用
- `skills: SkillReference[]`：引用 + 启用开关
- `mcpServers: MCPServerConfig[]`：MCP 服务器配置

### 8.2 Skill（`shared/src/types/skill.ts`）

Skill 文件为 `skills/<id>/SKILL.md`，由 **YAML frontmatter + Markdown 正文**组成：

```markdown
---
name: 代码审查skill
version: 1.0.0
category: development
author: gw
tags: [code, review]
triggerKeywords: [代码, code, review]
estimatedTokens: 500
---

# 这里是 Skill 的完整指令内容（Markdown）
...
```

- 两层结构：`SkillDiscovery`（仅 YAML 头部元数据，用于目录浏览）与 `Skill`（完整内容，含正文指令）
- `metadata.triggerKeywords`：供 `SkillRouter` Fast Path 使用
- `content.instructions / examples / references`：注入到系统提示

### 8.3 MCP（`shared/src/types/mcp.ts`）

遵循 [MCP 规范](https://modelcontextprotocol.io/)，实现：

- 三大原语：`MCPTool / MCPResource / MCPPrompt`
- `Transport` 抽象：`SSE / Stdio / WebSocket`
- 连接状态机：`disconnected → connecting → connected → error`，支持心跳与重连

### 8.4 Agent 运行时（`shared/src/types/agent.ts`）

- `ChatMessage`：`role / content / timestamp / metadata`
- `TaskPlan / TaskStep`：Planner 输出
- `AgentResponse / ResponseMetadata / ToolCallRecord`：Agent 返回

---

## 9. 关键数据流

### 9.1 Spec 管理流程

```
UI 操作  →  SpecManager.vue
             ↓
         specStore (Pinia)
             ↓
         axios POST /api/spec
             ↓
         Vite Proxy → Express :3000
             ↓
         requireAuth() 中间件
             ↓
         specRoutes → fs 读写 data/specs/*.json
             ↓
         { data, message } / { error, message }
             ↓
         Store 更新 → UI 重新渲染
```

### 9.2 Skill 渐进式加载

```
App 启动
  ↓
skillStore.fetchDiscoveredSkills()
  ↓
GET /api/skills → 后端扫描 skills/ 目录 → 解析 SKILL.md YAML frontmatter
  ↓
返回元数据（~100 B / Skill）→ discoveredSkills[]
  ↓
用户点击 Skill
  ↓
skillStore.loadSkill(id)
  ↓
GET /api/skills/:id → fs 读 SKILL.md → 解析为 Skill
  ↓
loadedSkills Map 缓存 → 展示完整内容
```

### 9.3 Agent 对话流程（流式）

```
用户输入 → AgentChat.vue
  ↓
chatStore.sendMessage({ mode: 'stream' })
  ↓
AgentEngine.processRequestStreaming(userInput, onDelta, signal)
  ├─ selectSkills (关键词)
  ├─ loadRequiredSkills
  ├─ buildSystemPrompt
  ├─ buildMessages（+ 历史）
  └─ callLLMStreaming → sse.post('/api/chat/stream')
        ↓
    Express chatRoutes → services/llm.streamLLM
        ↓
    真实 LLM（DashScope 等）→ SSE 推回
        ↓
    AgentEngine 解析 chunk：content / tool_call / done / error
        ↓
    如有 tool_call：executeMCPTool → mcpStore → mcpProxy
        ↓
    结果以 tool 消息回灌，循环直到无 tool_calls
        ↓
    onDelta 持续推送 → UI 打字机效果展示
        ↓
    database.appendMessage 持久化
```

### 9.4 MCP 连接流程

```
MCPManager 配置 MCPServerConfig
  ↓
mcpStore.connectServer(config)
  ↓
根据 transport 选择 Transport 实现
  - stdio:  POST /api/mcp/connect → mcpProxy.spawn(...) → 子进程
  - sse:    SSETransport 直连
  - ws:     WebSocketTransport 直连
  ↓
JSON-RPC initialize 握手 → 保存 ServerCapabilities
  ↓
GET /api/mcp/tools → 工具列表缓存
  ↓
AgentEngine 可用时自动加载为 function tools
```

### 9.5 鉴权流程

```
首次使用：用户在 /login 输入 API Key
  ↓
authStore.login(key) → POST /api/auth/login
  ↓
server/services/auth.ts: sha256(key) 与 auth.sqlite 比对
  ↓
更新 last_used_at，返回 { token, user }
  ↓
authStore 保存 token 到 localStorage
  ↓
axios 拦截器自动注入 Authorization: Bearer <token>
  ↓
所有 /api/* 由 requireAuth() 中间件统一校验
```

---

## 10. 核心设计模式

### 10.1 渐进式披露（Progressive Disclosure）

应用于 Skill 系统：

- **Layer 1 — Discovery**：仅加载 YAML frontmatter（~100 B / Skill）。
- **Layer 2 — Content**：用户点击时按需加载完整内容（~5 KB / Skill）。

优势：
- 降低首屏加载时间
- 节省上下文窗口
- 提升响应速度

### 10.2 状态管理（Pinia Setup Store）

```typescript
export const useXxxStore = defineStore('xxx', () => {
  const data = ref<Type[]>([])               // State
  const filtered = computed(() => ...)       // Getter
  async function fetchData() { ... }          // Action
  return { data, filtered, fetchData }
})
```

### 10.3 文件系统 + SQLite 混合存储

| 数据类型   | 存储位置        | 原因                                 |
| ---------- | --------------- | ------------------------------------ |
| Spec 配置  | `data/specs/*.json` | 人类可读、便于版本控制            |
| Skill      | `skills/*/SKILL.md` | 非结构化知识、Markdown 友好         |
| MCP 配置   | `data/mcp-servers/*.json` | 易共享                             |
| 对话历史   | `data/db/chat.sqlite` | 结构化查询 + 量大时性能可接受        |
| 用户/Key   | `data/db/auth.sqlite` | 敏感数据需要原子操作 + 哈希存储    |

SQLite 不可用时自动降级为 JSON 文件，保证单机可用性。

### 10.4 统一 RESTful API + 统一响应

资源导向：

```
GET    /api/spec           # List
GET    /api/spec/:id       # Read
POST   /api/spec           # Create
PUT    /api/spec/:id       # Update
DELETE /api/spec/:id       # Delete
```

统一响应格式：

```typescript
// Success
{ data: ..., message?: string }

// Error
{ error: string, message?: string }
```

### 10.5 Transport 抽象层

`Transport` 接口统一了 stdio / SSE / WebSocket 三种通信方式：

```typescript
interface Transport {
  connect(): Promise<void>
  send(msg: JSONRPCRequest | JSONRPCNotification): Promise<void>
  onMessage(cb: (msg) => void): void
  onError(cb: (err: Error) => void): void
  close(): Promise<void>
  isConnected(): boolean
}
```

新增传输协议只需实现该接口，业务层无需改动。

### 10.6 双路径路由（SkillRouter）

- **Fast Path**：关键词 / 标签 / 描述启发式匹配，零延迟、始终可用。
- **Deep Path**：可选 LLM 精排，返回相关性更高的候选。

---

## 11. 安全架构

### 11.1 已实现

- ✅ API Key 鉴权中间件 `requireAuth()`，保护所有业务 API。
- ✅ API Key `sha256` 哈希存储，记录 `last_used_at`。
- ✅ CORS 白名单。
- ✅ 输入校验（Spec 验证器、路由层基础校验）。
- ✅ `.env` 多路径加载，支持掩码打印 Key（仅显示首尾）。
- ✅ 生产环境前端构建产物与 SPA fallback 同端口托管，减少暴露面。

### 11.2 规划中

- ⚠️ 速率限制（`express-rate-limit`）。
- ⚠️ CSRF 防护（若未来引入 Cookie）。
- ⚠️ 更强的 Token 机制（JWT + 刷新）。
- ⚠️ 审计日志（记录工具调用轨迹）。
- ⚠️ 内容安全策略（CSP Header）。

---

## 12. 性能与优化

### 前端

- ✅ Vite 冷启动 + HMR。
- ✅ 路由懒加载（`() => import('./views/...')`）。
- ✅ Skill 渐进式加载 + Map 缓存。
- ✅ Vendor chunks 代码分割。
- ✅ SSE 流式渲染，打字机效果提升"体感速度"。

### 后端

- ✅ `sql.js` 内存数据库 + 定期 `export()` 落盘。
- ✅ 静态资源缓存 + `maxAge`。
- ✅ MCP 子进程长驻，避免重复握手。
- ⚠️ 高并发下连接池化（未来可用 pg / mysql 替换 sqlite）。
- ⚠️ Redis 缓存层（未来可选）。

---

## 13. 测试策略

### 单元测试（Vitest）

- `client/src/stores/*.ts`：Store 逻辑。
- `client/src/services/SkillRouter.ts`：Fast/LLM 路由。
- `client/src/services/AgentPlanner.ts`：计划生成。
- `server/src/services/auth.ts`：API Key 哈希、查询。
- `server/src/services/database.ts`：对话历史 CRUD。

### 集成测试

- `server/tests/*.api.test.ts`：Supertest 驱动的 API 测试（含认证流程）。
- 端到端（预留）：Cypress / Playwright 跑通登录 → 对话 → MCP 调用。

### 性能测试

- Lighthouse 前端评分。
- SSE 首 Token 延迟监控。

### 配置

根 `package.json` 的 `test` 脚本通过 workspace 并行跑 `server` / `client` 测试。

---

## 14. 部署架构

### 开发环境

```
Client (localhost:5173)  ←──Vite Proxy──▶  Server (localhost:3000)
                                 │
                                 ▼
                    data/  skills/  (本地文件系统)
```

启动脚本：`npm run dev`（根 workspace 并行启动 client + server）。

### 生产环境（Docker + Nginx）

```
                         ┌──────────────┐
                         │   Nginx     │
                         │  反向代理    │
                         │  静态资源    │
                         └──────┬──────┘
                                │
                 ┌──────────────┼──────────────┐
                 │              │              │
        ┌────────▼────────┐ ┌──▼───────────┐ ┌──▼──────────┐
        │ client/dist     │ │ Node Server  │ │  data/      │
        │ (静态 + SPA)     │ │ (Express API)│ │ (挂载卷)    │
        └─────────────────┘ └──────────────┘ └─────────────┘
```

- **多阶段 Dockerfile**：第一阶段 `node:18` 构建前后端；第二阶段 `node:18-alpine` 仅运行产物。
- **docker-compose.yml**：定义 `server`、`client-build`、`nginx` 三个服务；数据目录挂载持久化。
- **环境变量**：通过 `.env.production` 或 compose `environment` 注入，严禁硬编码进镜像。

### 健康检查

- `/health` 返回 `{ status: 'ok', timestamp }`，供 Nginx / 容器编排探活。

---

## 15. 扩展性设计

### 水平扩展

- API 无状态设计，可多实例部署。
- 负载均衡前以 Nginx / K8s Service 即可。
- SQLite 在单实例下最优，多实例建议迁移 PostgreSQL。

### 垂直扩展

- Transport 插件化：新增 `KafkaTransport`、`RedisTransport` 只需实现 `Transport` 接口。
- Skill 插件化：`skills/*/SKILL.md` 即插即用。
- LLM Provider 插件化：`services/llm.ts` 中 `resolveApiKey / resolveBaseUrl / resolveChatCompletionUrl` 支持多厂商。

### 数据扩展

- 对话历史：SQLite → PostgreSQL / MySQL。
- 会话缓存：Redis 承载热会话。
- 对象存储：Skill 附件、历史消息 blob 走 OSS。

---

## 16. 待办 / 演进方向

- [ ] 引入 RBAC / 多用户工作空间，隔离 Spec 与对话数据。
- [ ] 对 Agent 对话接入 **持久化 Plan 执行记录**，支持回放与调试。
- [ ] 提供 WebSocket 传输用于需要双向推送的场景（Planner 进度、工具实时日志）。
- [ ] 基于 Skill 自动生成 `tools` 元数据，供 MCP 之外的本地工具框架复用。
- [ ] 以 `docker-compose` 一键拉起开发环境，附带 Mock LLM 模式演示。
- [ ] 完善 CI：PR 触发 lint + test，Nightly 跑 E2E。

---

**文档版本**: 2.0
**最后更新**: 2026-06-26
