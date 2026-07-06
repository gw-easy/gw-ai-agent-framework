import type { AgentSpec } from '@shared/types/spec';
import type { Skill } from '@shared/types/skill';
import type { MCPTool } from '@shared/types/mcp';
import type { ChatMessage, AgentResponse, TaskPlan } from '@shared/types/agent';
import { useSkillStore } from '../stores/skillStore';
import { useMcpStore } from '../stores/mcpStore';
import api from './api';
import { streamChat, StreamChunk } from './sse';
import { AgentPlanner, type PlanEvent } from './AgentPlanner';

interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, any>;
  };
}

interface LLMResponse {
  content: string;
  toolCalls: Array<{ id: string; name: string; arguments: any }>;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export class AgentEngine {
  private spec: AgentSpec | null = null;
  private skillStore = useSkillStore();
  private mcpStore = useMcpStore();
  private conversationHistory: ChatMessage[] = [];
  private isInitialized = false;
  private maxToolCalls = 5; // 限制工具调用最大次数，防止无限循环
  private _isRealLLM = false; // 是否使用真实大模型（qwen等），默认为 false（mock 模式）

  /**
   * 设置 LLM 模式
   */
  setRealLLM(enabled: boolean) {
    this._isRealLLM = !!enabled;
    console.log(`[AgentEngine] LLM mode switched to: ${this._isRealLLM ? 'REAL (qwen)' : 'MOCK'}`);
  }

  /**
   * 获取当前 LLM 模式
   */
  get isRealLLM(): boolean {
    return this._isRealLLM;
  }

  /**
   * 初始化Agent
   */
  async initialize(spec: AgentSpec): Promise<void> {
    this.spec = spec;
    this.isInitialized = true;
    
    // 预加载启用的Skills元数据
    await this.skillStore.fetchDiscoveredSkills();
    
    // 连接Spec中配置的MCP服务器
    await this.initializeMCPServers();
    
    console.log('✅ Agent initialized with spec:', spec.name);
  }

  /**
   * 初始化MCP服务器连接
   */
  private async initializeMCPServers(): Promise<void> {
    if (!this.spec?.mcpServers) return;

    for (const serverConfig of this.spec.mcpServers) {
      if (!serverConfig.enabled) continue;

      try {
        // 检查是否已连接
        const status = this.mcpStore.getConnectionStatus(serverConfig.id);
        if (status?.status === 'connected') {
          console.log(`[AgentEngine] MCP server ${serverConfig.id} already connected`);
          continue;
        }

        console.log(`[AgentEngine] Connecting to MCP server: ${serverConfig.name}`);
        await this.mcpStore.connectServer(serverConfig);
      } catch (error) {
        console.error(`[AgentEngine] Failed to connect MCP server ${serverConfig.id}:`, error);
      }
    }
  }

  /**
   * 获取所有已连接MCP服务器的可用工具
   */
  private getAvailableMCPTools(): MCPTool[] {
    const allTools: MCPTool[] = [];
    
    for (const server of this.mcpStore.connectedServers) {
      const tools = this.mcpStore.getServerTools(server.id);
      allTools.push(...tools);
    }
    
    return allTools;
  }

  /**
   * 根据工具名称获取服务器ID和工具名
   */
  private parseToolName(toolName: string): { serverId: string; toolName: string } | null {
    const colonIndex = toolName.indexOf(':');
    if (colonIndex === -1) return null;
    
    return {
      serverId: toolName.substring(0, colonIndex),
      toolName: toolName.substring(colonIndex + 1)
    };
  }

/**
   * 处理用户请求
   */
  async processRequest(userInput: string): Promise<AgentResponse> {
    if (!this.isInitialized || !this.spec) {
      throw new Error('Agent not initialized');
    }

    const startTime = Date.now();
    const messageId = this.generateId();

    console.log('🔄 Processing request:', userInput);

    try {
      // 1. 分析用户意图,确定需要的Skills
      const requiredSkills = await this.selectSkills(userInput);
      console.log('🎯 Required skills:', requiredSkills);
      
      // 2. 按需加载Skills完整内容
      const loadedSkills = await this.loadRequiredSkills(requiredSkills);
      console.log('📦 Loaded skills:', loadedSkills.length);
      
      // 3. 构建系统提示(包含Spec配置 + Skills内容 + MCP工具)
      const systemPrompt = this.buildSystemPrompt(loadedSkills);
      console.log('📝 System prompt length:', systemPrompt.length);
      
      // 4. 调用LLM API (这里使用模拟,实际需集成OpenAI等)
      // 构建消息历史
      const messages = this.buildMessages(systemPrompt, userInput);
      
      // 调用LLM并处理可能的工具调用
      const response = await this.callLLMWithTools(messages);
      console.log('🤖 LLM response length:', response.content.length);
      
      // 5. 记录对话历史
      this.addToHistory('user', userInput);
      this.addToHistory('assistant', response.content);
      
      const processingTime = Date.now() - startTime;

      return {
        id: messageId,
        content: response.content,
        role: 'assistant',
        timestamp: new Date().toISOString(),
        metadata: {
          skillsUsed: requiredSkills,
          tokensUsed: this.estimateTokens(response.content),
          processingTime,
          toolsCalled: response.toolCalls.map((tc: any) => ({
            toolName: tc.name,
            params: tc.arguments,
            success: true,
          })),
        }
      };
    } catch (error) {
      console.error('Error processing request:', error);
      throw error;
    }
  }

  /**
   * 构建消息列表（用于 LLM 对话）
   */
  private buildMessages(systemPrompt: string, userInput: string): any[] {
    const messages: any[] = [
      { role: 'system', content: systemPrompt }
    ];
    
    // 添加对话历史
    for (const msg of this.conversationHistory.slice(-10)) {
      messages.push({ role: msg.role, content: msg.content });
    }
    
    // 添加当前用户输入
    messages.push({ role: 'user', content: userInput });
    
    return messages;
  }

  /**
   * 调用 LLM 并处理工具调用（通过服务端代理）
   */
  private async callLLMWithTools(messages: any[]): Promise<{ content: string; toolCalls: string[] }> {
    if (!this.useRealLLM) {
      return this.callMockLLMWithTools(messages);
    }

    const toolCalls: string[] = [];
    let currentMessages = [...messages];

    if (!this.spec) {
      return { content: 'Agent 未初始化，无法调用 LLM。', toolCalls };
    }

    const llmMessages = currentMessages.map((m) => this.toLLMMessage(m));
    const llmTools: ToolDefinition[] = this.getLLMToolDefinitions();

    for (let iteration = 0; iteration < this.maxToolCalls; iteration++) {
      try {
        const llmResponse = await this.callLLM(llmMessages, llmTools);

        if (llmResponse.toolCalls && llmResponse.toolCalls.length > 0) {
          console.log('[AgentEngine] LLM requested tool calls:', llmResponse.toolCalls);

          for (const toolCall of llmResponse.toolCalls) {
            const toolName = toolCall.name;
            const toolArgs = toolCall.arguments || {};

            const assistantMsg: any = {
              role: 'assistant',
              content: llmResponse.content || null,
              tool_calls: [
                {
                  id: toolCall.id || `call_${Date.now()}`,
                  type: 'function',
                  function: {
                    name: toolName,
                    arguments: typeof toolArgs === 'string' ? toolArgs : JSON.stringify(toolArgs),
                  },
                },
              ],
            };
            llmMessages.push(assistantMsg);
            currentMessages.push(assistantMsg);

            try {
              const result = await this.executeMCPTool(toolName, toolArgs);

              llmMessages.push({
                role: 'tool',
                tool_call_id: toolCall.id || `call_${Date.now()}`,
                name: toolName,
                content: typeof result === 'string' ? result : JSON.stringify(result),
              });

              toolCalls.push(
                `${toolName}(${JSON.stringify(toolArgs)}) => ${JSON.stringify(result).substring(0, 100)}...`
              );
            } catch (error) {
              const errMsg = error instanceof Error ? error.message : String(error);
              llmMessages.push({
                role: 'tool',
                tool_call_id: toolCall.id || `call_${Date.now()}`,
                name: toolName,
                content: JSON.stringify({ error: errMsg }),
              });
              toolCalls.push(`${toolName}(${JSON.stringify(toolArgs)}) => ERROR: ${errMsg}`);
            }
          }

          continue;
        }

        return { content: llmResponse.content || '', toolCalls };
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error('[AgentEngine] LLM 调用失败:', errMsg);
        return {
          content: `抱歉，调用模型时出现错误：${errMsg}。\n\n请检查 API Key、网络连接或模型配置后重试。`,
          toolCalls,
        };
      }
    }

    console.warn('[AgentEngine] Max tool call iterations reached');
    return {
      content: '我需要调用多个工具来处理您的请求，但已达到最大调用次数限制。请您提供更具体的信息或分步处理。',
      toolCalls,
    };
  }

  /**
   * Mock 模式下的 LLM 调用（不经过真实大模型，使用内置规则生成响应）
   */
  private async callMockLLMWithTools(messages: any[]): Promise<{ content: string; toolCalls: string[] }> {
    const toolCalls: string[] = [];
    const lastUserMessage = messages.filter((m: any) => m.role === 'user').pop()?.content || '';
    const lastToolResults = messages.filter((m: any) => m.role === 'tool');

    // 如果前面有工具结果，则生成总结
    if (lastToolResults.length > 0) {
      let summary = '根据工具执行结果：\n';
      for (const result of lastToolResults) {
        try {
          const parsed = JSON.parse(result.content);
          summary += `- ${result.name}: ${JSON.stringify(parsed).substring(0, 200)}\n`;
        } catch {
          summary += `- ${result.name}: ${String(result.content).substring(0, 200)}\n`;
        }
      }
      return { content: summary, toolCalls };
    }

    return { content: this.generateMockResponse(lastUserMessage), toolCalls };
  }

  /**
   * Mock 响应生成（基于关键词匹配）
   */
  private generateMockResponse(userInput: string): string {
    const lower = userInput.toLowerCase();

    if (lower.includes('合同') || lower.includes('违约')) {
      return `根据您的问题，我提供以下法律分析：

**法律依据：**
根据《中华人民共和国民法典》第577条规定，当事人一方不履行合同义务或者履行合同义务不符合约定的，应当承担继续履行、采取补救措施或者赔偿损失等违约责任。

**建议方案：**
1. 收集并保存相关证据（合同文本、沟通记录、付款凭证等）
2. 发送书面催告函，要求对方履行义务
3. 计算实际损失金额
4. 如协商不成，可考虑提起诉讼

**注意：** 普通诉讼时效为3年，从知道权利受损时起算。

⚠️ **免责声明：** 以上信息仅供参考，不构成正式法律意见。具体情况请咨询执业律师。`;
    }

    if (lower.includes('劳动') || lower.includes('工资') || lower.includes('辞退')) {
      return `关于劳动争议问题：

**法律依据：**
根据《中华人民共和国劳动法》和《劳动合同法》相关规定：
- 用人单位应当按时足额支付劳动报酬
- 加班应当支付加班费
- 违法解除劳动合同需支付赔偿金

**维权途径：**
1. 与用人单位协商
2. 向劳动监察部门投诉
3. 申请劳动仲裁（时效1年）
4. 向法院提起诉讼

⚠️ **免责声明：** 以上信息仅供参考，不构成正式法律意见。具体情况请咨询执业律师。`;
    }

    if (lower.includes('离婚') || lower.includes('婚姻')) {
      return `关于婚姻家事问题：

**法律依据：**
根据《中华人民共和国民法典》婚姻家庭编相关规定：
- 婚姻自由，实行婚姻自由、一夫一妻、男女平等的婚姻制度
- 离婚可通过协议离婚或诉讼离婚两种方式
- 夫妻共同财产原则上平均分割，子女抚养以有利于子女成长为原则

**建议：**
1. 如协议离婚，可前往民政部门办理
2. 如诉讼离婚，需向被告所在地法院提起诉讼
3. 注意收集家暴、出轨、财产等相关证据

⚠️ **免责声明：** 以上信息仅供参考，不构成正式法律意见。具体情况请咨询执业律师。`;
    }

    return `感谢您的咨询。基于您提供的信息，我建议：

1. **明确问题：** 请详细描述您的具体情况，包括时间、地点、当事人等信息
2. **收集证据：** 整理相关的合同、协议、聊天记录、照片等材料
3. **法律咨询：** 建议携带材料咨询专业律师，获得针对性建议

如果您能提供更多细节，我可以给出更具体的分析。

⚠️ **重要提示：**
- 本AI提供的信息仅供参考，不构成正式法律意见
- 具体情况请咨询执业律师
- AI无法替代专业法律服务`;
  }

  private toLLMMessage(m: any): any {
    return m;
  }

  private getLLMToolDefinitions(): ToolDefinition[] {
    const tools: ToolDefinition[] = [];
    for (const server of this.mcpStore.connectedServers) {
      const serverTools = this.mcpStore.getServerTools(server.id);
      for (const tool of serverTools) {
        tools.push({
          type: 'function',
          function: {
            name: `${server.id}:${tool.name}`,
            description: tool.description || `MCP工具: ${tool.name} (来自 ${server.name})`,
            parameters: tool.inputSchema || { type: 'object', properties: {} },
          },
        });
      }
    }
    return tools;
  }

  /**
   * 执行 MCP 工具调用
   */
  async executeMCPTool(toolName: string, args: any): Promise<any> {
    const parsed = this.parseToolName(toolName);
    if (!parsed) {
      throw new Error(`Invalid tool name format: ${toolName}. Expected format: serverId:toolName`);
    }

    const { serverId, toolName: actualToolName } = parsed;
    
    // 检查服务器是否已连接
    const status = this.mcpStore.getConnectionStatus(serverId);
    if (status?.status !== 'connected') {
      throw new Error(`MCP server ${serverId} is not connected`);
    }

    console.log(`[AgentEngine] Calling MCP tool: ${serverId}:${actualToolName}`, args);
    
    const result = await this.mcpStore.callTool(serverId, actualToolName, args);
    console.log(`[AgentEngine] Tool result:`, result);
    
    return result;
  }

  // ==================== Planner 能力 ====================

  /**
   * 使用 AgentPlanner 进行多步计划式请求。
   * Planner 会先生成一份结构化计划，然后逐步执行（thinking / skill / tool / response），
   * 期间通过 onEvent 回调把进度推送给上层，供 UI 渲染。
   *
   * @param userInput 用户原始输入
   * @param onPlanEvent 计划事件回调（UI 层消费）
   * @param onDelta 最终回答的流式增量回调
   * @param signal 取消信号
   * @param options.deepThinking 是否在 thinking 步骤使用真实 LLM 做深度分析
   */
  async processRequestPlanned(
    userInput: string,
    onPlanEvent: (event: PlanEvent) => void,
    onDelta?: (content: string) => void,
    signal?: AbortSignal,
    options?: { deepThinking?: boolean }
  ): Promise<{ plan: TaskPlan; content: string }> {
    if (!this.isInitialized || !this.spec) {
      throw new Error('Agent not initialized');
    }

    const planner = new AgentPlanner(this, {
      maxSteps: 8,
      continueOnError: false,
      deepThinking: !!options?.deepThinking,
    });

    try {
      const { plan, finalResponse } = await planner.planAndExecute(
        userInput,
        onPlanEvent,
        onDelta,
        signal
      );

      // 将最终回答通过 onDelta 完整推送一次（保证 UI 拿到完整内容）
      if (onDelta && finalResponse) {
        onDelta(finalResponse);
      }

      // 记录对话历史
      this.addToHistory('user', userInput);
      this.addToHistory('assistant', finalResponse);

      return { plan, content: finalResponse };
    } catch (err) {
      // 将错误交给上层，由 chatStore 做统一展示
      throw err;
    }
  }

  /** 供 Planner 调用：让 LLM 生成一段思考文本
   *
   * 为了加速 Planner 前两步的执行，默认（useLLM=false）在 real LLM 模式下，
   * thinking 步骤不再做一次完整 LLM 往返，而是使用快速本地分析；
   * 当用户显式开启"深度思考"时，传入 useLLM=true 即会走一次真实 LLM 分析。
   */
  async think(
    prompt: string,
    systemPrompt?: string,
    options?: { useLLM?: boolean }
  ): Promise<string> {
    const useLLM = !!options?.useLLM;

    // 本地启发式快速分析（无论是否开启 useLLM，先准备一份兜底文案）
    const lower = prompt.toLowerCase();
    const hints: string[] = [];

    if (lower.includes('法律') || lower.includes('合同') || lower.includes('违约')) {
      hints.push('涉及法律/合同类问题，将优先检索相关法条与案例');
    } else if (lower.includes('代码') || lower.includes('函数') || lower.includes('bug')) {
      hints.push('涉及代码/技术问题，将启用 code-skill 进行结构化分析');
    } else if (lower.includes('统计') || lower.includes('报表') || lower.includes('数据')) {
      hints.push('涉及数据统计问题，将调用 MCP 数据类工具');
    } else {
      hints.push('通用问答，将结合当前 Spec 与历史上下文综合回答');
    }

    // 仅在 useLLM=true 且处于 real LLM 模式下时，才发起一次独立 LLM 调用
    if (useLLM && this.useRealLLM) {
      const messages: any[] = [];
      if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
      messages.push({
        role: 'user',
        content: `请用 2-3 句话深入分析下面的用户请求，指出关键点与可能的调用方向：\n${prompt}`,
      });
      try {
        const resp = await this.callLLM(messages);
        return resp.content || hints.join('；');
      } catch (err) {
        console.warn('[AgentEngine.think] LLM 分析失败，降级为启发式分析:', err);
        return hints.join('；');
      }
    }

    // mock 模式下默认走一次 LLM（用于演示效果）
    if (!this.useRealLLM && useLLM) {
      const messages: any[] = [];
      if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
      messages.push({
        role: 'user',
        content: `请用一句话分析下列请求的意图：\n${prompt}`,
      });
      try {
        const resp = await this.callLLM(messages);
        return resp.content || hints.join('；');
      } catch {
        return hints.join('；');
      }
    }

    return hints.join('；');
  }

  /** 供 Planner 调用：加载指定 skill */
  async loadSkill(skillId: string): Promise<Skill | null> {
    return this.skillStore.loadSkill(skillId);
  }

  /** 供 Planner 调用：列出已启用的 skills（供 SkillRouter 路由使用） */
  async listEnabledSkills(): Promise<Skill[]> {
    const specEnabledIds = new Set(
      (this.spec?.skills ?? [])
        .filter((s: any) => s.enabled !== false)
        .map((s: any) => s.id)
    );

    // 优先用已加载的 skill 详情（有完整 metadata.triggerKeywords）
    const loaded = this.skillStore.loadedSkills;
    const result: Skill[] = [];
    for (const [id, skill] of loaded.entries()) {
      if (specEnabledIds.has(id)) {
        result.push(skill);
      }
    }

    // 如果没有已加载的，回退：把 SkillDiscovery 包装成简化 Skill
    if (result.length === 0) {
      const discoveredEnabled = this.skillStore.enabledSkills;
      for (const d of discoveredEnabled) {
        if (!specEnabledIds.has(d.id)) continue;
        result.push({
          id: d.id,
          name: d.name,
          version: d.version,
          description: d.description,
          category: d.category,
          metadata: {
            author: '',
            tags: d.tags || [],
            triggerKeywords: d.triggerKeywords || [],
            estimatedTokens: d.estimatedTokens || 0,
          },
          content: { instructions: '' },
        });
      }
    }

    return result;
  }

  /** 供 Planner / SkillRouter 调用：底层 LLM API 调用（仅文本回复，不处理工具） */
  async callRawLLM(messages: any[]): Promise<{ content: string }> {
    const llmMessages = messages.map((m: any) => this.toLLMMessage(m));
    // 调用私有方法 callLLM（带 tools 参数的重载），传空 tools 即返回纯文本回复
    const resp = await this.callLLM(llmMessages, []);
    return { content: resp.content ?? '' };
  }

  /** 供 Planner 调用：暴露工具执行入口 */
  async callTool(toolName: string, args: any): Promise<any> {
    return this.executeMCPTool(toolName, args);
  }

  /**
   * 供 Planner 调用：基于已有的计划步骤结果，让 LLM 综合生成最终回答。
   * 在 real LLM 模式下，会把 plan 中各 step 的 content 拼接到 messages 中作为上下文。
   */
  async synthesize(
    userInput: string,
    plan: TaskPlan,
    systemPrompt?: string,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const messages: any[] = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }

    // 将已完成步骤作为上下文（仅保留 thinking/skill/tool 的有效信息）
    const planContext = plan.steps
      .filter((s) => s.status === 'completed' && s.content)
      .map((s) => `- [${s.type}] ${s.description}：${String(s.content).slice(0, 200)}`)
      .join('\n');

    messages.push({
      role: 'user',
      content:
        `${userInput}\n\n` +
        `以下是我在内部规划阶段得到的中间结果，请综合后给出最终回答：\n${planContext}`,
    });

    if (!this.useRealLLM) {
      const mock = this.generateMockResponse(userInput);
      onDelta?.(mock);
      return mock;
    }

    const llmMessages = messages.map((m) => this.toLLMMessage(m));
    const tools = this.getLLMToolDefinitions();

    let accumulated = '';
    await this.callLLMStreaming(llmMessages, tools, (deltaOrContent) => {
      // callLLMStreaming 的 onDelta 回调签名是累计全文
      accumulated = deltaOrContent;
      onDelta?.(deltaOrContent);
    }, signal);

    return accumulated;
  }

  /**
   * 根据用户输入选择合适的Skills
   */
  private async selectSkills(userInput: string): Promise<string[]> {
    if (!this.spec) return [];

    const lowerInput = userInput.toLowerCase();
    const selectedSkills: string[] = [];

    // 遍历Spec中启用的Skills
    for (const skillRef of this.spec.skills) {
      if (!skillRef.enabled) continue;

      // 获取Skill元数据
      const skillMeta = this.skillStore.discoveredSkills.find(s => s.id === skillRef.id);
      if (!skillMeta) continue;

      // 检查触发关键词匹配（添加防御性检查）
      const triggerKeywords = skillMeta.triggerKeywords || [];
      const hasKeywordMatch = triggerKeywords.some(keyword => 
        lowerInput.includes(keyword.toLowerCase())
      );

      if (hasKeywordMatch) {
        selectedSkills.push(skillRef.id);
      }
    }

    // 如果没有匹配到特定Skill,使用默认Skills
    if (selectedSkills.length === 0 && this.spec.skills.length > 0) {
      selectedSkills.push(this.spec.skills[0].id);
    }

    console.log('🎯 Selected skills:', selectedSkills);
    return selectedSkills;
  }

  /**
   * 加载所需Skills的完整内容
   */
  private async loadRequiredSkills(skillIds: string[]): Promise<Skill[]> {
    const loadedSkills: Skill[] = [];

    for (const skillId of skillIds) {
      try {
        const skill = await this.skillStore.loadSkill(skillId);
        if (skill) {
          loadedSkills.push(skill);
          console.log('✅ Loaded skill:', skillId);
        } else {
          console.warn('⚠️ Skill not found or failed to load:', skillId);
        }
      } catch (err) {
        console.error('❌ Error loading skill:', skillId, err);
      }
    }

    return loadedSkills;
  }

/**
   * 构建系统提示词
   */
  private buildSystemPrompt(skills: Skill[]): string {
    if (!this.spec) return '';

    let prompt = this.spec.behavior.systemPrompt || '';
    
    // 添加Skills内容
    if (skills.length > 0) {
      prompt += '\n\n## 可用技能\n\n';
      skills.forEach(skill => {
        prompt += `### ${skill.name}\n\n`;
        prompt += skill.content.instructions + '\n\n';
      });
    }

    // 添加MCP工具信息
    const availableTools = this.getAvailableMCPTools();
    if (availableTools.length > 0) {
      prompt += '\n## 可用工具\n\n';
      prompt += '你可以通过以下工具来完成任务。当需要使用工具时，请使用 JSON 格式的 tool_calls：\n\n';
      
      for (const tool of availableTools) {
        prompt += `### ${tool.name}\n`;
        prompt += `${tool.description || '无描述'}\n`;
        
        if (tool.inputSchema?.properties) {
          prompt += '参数:\n';
          for (const [paramName, paramInfo] of Object.entries(tool.inputSchema.properties)) {
            const info = paramInfo as any;
            const required = tool.inputSchema.required?.includes(paramName) ? '(必需)' : '(可选)';
            prompt += `- ${paramName} ${required}: ${info.description || info.type}\n`;
          }
        }
        prompt += '\n';
      }
    }

    // 添加行为约束
    if (this.spec.behavior.constraints && this.spec.behavior.constraints.length > 0) {
      prompt += '\n## 行为约束\n\n';
      this.spec.behavior.constraints.forEach(constraint => {
        prompt += `- ${constraint}\n`;
      });
    }

    return prompt;
  }

/**
   * 调用 LLM API（通过服务端代理），支持 Function Calling
   */
  private async callLLM(messages: any[], tools: ToolDefinition[] = []): Promise<LLMResponse> {
    if (!this.spec) {
      throw new Error('Agent not initialized');
    }

    try {
      const response = await api.post('/api/chat', {
        specId: this.spec.id,
        model: this.spec.model,
        messages,
        tools,
      });

      const data = response.data as any;
      return {
        content: data.content ?? '',
        toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [],
        usage: data.usage,
      };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        '未知错误';
      throw new Error(message);
    }
  }

  /**
   * 流式调用 LLM（SSE），通过回调实时传回增量内容
   *
   * @param messages LLM 格式的消息数组
   * @param tools 可用工具定义
   * @param onDelta 增量内容回调（每当有新的文本片段到达时调用）
   * @param signal 可选的 AbortSignal，用于取消
   * @returns 最终聚合的 LLM 响应
   */
  private async callLLMStreaming(
    messages: any[],
    tools: ToolDefinition[] = [],
    onDelta: (content: string) => void,
    signal?: AbortSignal
  ): Promise<LLMResponse> {
    if (!this.spec) {
      throw new Error('Agent not initialized');
    }

    const accumulated: LLMResponse = {
      content: '',
      toolCalls: [],
      usage: undefined,
    };

    try {
      let chunkCount = 0;
      await streamChat('/api/chat/stream', {
        specId: this.spec.id,
        model: this.spec.model,
        messages,
        tools,
      }, {
        signal,
        onChunk: (chunk: StreamChunk) => {
          chunkCount++;
          if (chunk.type === 'content' && chunk.content) {
            accumulated.content = chunk.content;
            onDelta(chunk.content);
            // 首 chunk 和 每 30 个 chunk 打一次日志
            if (chunkCount === 1 || chunkCount % 30 === 0) {
              console.log(`[AgentEngine/Stream] chunk#${chunkCount} contentLen=${chunk.content.length}`);
            }
          } else if (chunk.type === 'tool_call' && chunk.toolCall?.complete) {
            accumulated.toolCalls.push({
              id: chunk.toolCall.id || '',
              name: chunk.toolCall.name || '',
              arguments: (() => {
                try {
                  return JSON.parse(chunk.toolCall.arguments || '{}');
                } catch {
                  return chunk.toolCall.arguments || {};
                }
              })(),
            });
            console.log(`[AgentEngine/Stream] chunk#${chunkCount} tool_call: ${chunk.toolCall.name}`);
          } else if (chunk.type === 'done' && chunk.usage) {
            accumulated.usage = chunk.usage;
            console.log(`[AgentEngine/Stream] chunk#${chunkCount} DONE contentLen=${accumulated.content.length}`);
          } else if (chunk.type === 'error') {
            console.error(`[AgentEngine/Stream] chunk#${chunkCount} ERROR: ${chunk.error}`);
            throw new Error(chunk.error || 'Stream error');
          }
        },
      });
      console.log(`[AgentEngine/Stream] total chunks=${chunkCount}`);
    } catch (err: any) {
      // 如果是 abort，静默返回已累积内容
      if (signal?.aborted) {
        return accumulated;
      }
      const message = err?.message || '未知错误';
      throw new Error(message);
    }

    return accumulated;
  }

  /**
   * 流式处理用户请求（对外主入口，支持多轮工具）
   *
   * @param userInput 用户当前输入
   * @param onDelta 每当有新的文本片段到达时回调（累计全文）
   * @param signal 可选的 AbortSignal
   */
  async processRequestStreaming(
    userInput: string,
    onDelta: (content: string) => void,
    signal?: AbortSignal
  ): Promise<{ content: string; toolCalls: string[] }> {
    if (!this.isInitialized || !this.spec) {
      throw new Error('Agent not initialized');
    }

    // 1. 分析用户意图,确定需要的Skills
    const requiredSkills = await this.selectSkills(userInput);
    
    // 2. 按需加载Skills完整内容
    const loadedSkills = await this.loadRequiredSkills(requiredSkills);
    
    // 3. 构建系统提示(包含Spec配置 + Skills内容 + MCP工具)
    const systemPrompt = this.buildSystemPrompt(loadedSkills);
    
    // 4. 构建消息历史
    const messages = this.buildMessages(systemPrompt, userInput);

    if (!this.useRealLLM) {
      const result = this.callMockLLMWithTools(messages);
      onDelta(result.content);
      return result;
    }

    const toolCalls: string[] = [];
    const llmMessages = messages.map((m) => this.toLLMMessage(m));
    const llmTools = this.getLLMToolDefinitions();

    for (let iteration = 0; iteration < this.maxToolCalls; iteration++) {
      try {
        const llmResponse = await this.callLLMStreaming(llmMessages, llmTools, onDelta, signal);

        if (llmResponse.toolCalls && llmResponse.toolCalls.length > 0) {
          console.log('[AgentEngine/Stream] LLM requested tool calls:', llmResponse.toolCalls);

          for (const toolCall of llmResponse.toolCalls) {
            const toolName = toolCall.name;
            const toolArgs = toolCall.arguments || {};

            const assistantMsg: any = {
              role: 'assistant',
              content: llmResponse.content || null,
              tool_calls: [
                {
                  id: toolCall.id || `call_${Date.now()}`,
                  type: 'function',
                  function: {
                    name: toolName,
                    arguments: typeof toolArgs === 'string' ? toolArgs : JSON.stringify(toolArgs),
                  },
                },
              ],
            };
            llmMessages.push(assistantMsg);

            try {
              const result = await this.executeMCPTool(toolName, toolArgs);

              llmMessages.push({
                role: 'tool',
                tool_call_id: toolCall.id || `call_${Date.now()}`,
                name: toolName,
                content: typeof result === 'string' ? result : JSON.stringify(result),
              });

              toolCalls.push(
                `${toolName}(${JSON.stringify(toolArgs)}) => ${JSON.stringify(result).substring(0, 100)}...`
              );
            } catch (error) {
              const errMsg = error instanceof Error ? error.message : String(error);
              llmMessages.push({
                role: 'tool',
                tool_call_id: toolCall.id || `call_${Date.now()}`,
                name: toolName,
                content: JSON.stringify({ error: errMsg }),
              });
              toolCalls.push(`${toolName}(${JSON.stringify(toolArgs)}) => ERROR: ${errMsg}`);
            }
          }
          continue;
        }

        // 记录对话历史
        this.addToHistory('user', userInput);
        this.addToHistory('assistant', llmResponse.content);

        return { content: llmResponse.content || '', toolCalls };
      } catch (error) {
        if (signal?.aborted) {
          return { content: llmMessages[llmMessages.length - 1]?.content || '', toolCalls };
        }
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error('[AgentEngine/Stream] LLM 调用失败:', errMsg);
        return {
          content: `抱歉，调用模型时出现错误：${errMsg}。\n\n请检查 API Key、网络连接或模型配置后重试。`,
          toolCalls,
        };
      }
    }

    return {
      content: '我需要调用多个工具来处理您的请求，但已达到最大调用次数限制。',
      toolCalls,
    };
  }

  /**
   * 添加消息到历史记录
   */
  private addToHistory(role: 'user' | 'assistant', content: string): void {
    this.conversationHistory.push({
      id: this.generateId(),
      role,
      content,
      timestamp: new Date().toISOString()
    });

    // 限制历史记录长度,避免超出上下文窗口
    if (this.conversationHistory.length > 20) {
      this.conversationHistory = this.conversationHistory.slice(-20);
    }
  }

  /**
   * 估算token数量
   */
  private estimateTokens(text: string): number {
    // 粗略估算: 中文约1字符=1.5 token, 英文约4字符=1 token
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const otherChars = text.length - chineseChars;
    
    return Math.ceil(chineseChars * 1.5 + otherChars / 4);
  }

  /**
   * 生成唯一ID
   */
  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * 获取对话历史
   */
  getHistory(): ChatMessage[] {
    return [...this.conversationHistory];
  }

  /**
   * 用外部历史替换当前对话历史（用于从持久化存储恢复上下文）
   */
  setHistory(history: ChatMessage[]): void {
    this.conversationHistory = history.filter(
      (m) => m.role === 'user' || m.role === 'assistant'
    ).slice(-20);
  }

  /**
   * 清空对话历史
   */
  clearHistory(): void {
    this.conversationHistory = [];
  }

  /**
   * 获取当前 Spec
   */
  get currentSpec(): AgentSpec | null {
    return this.spec;
  }

  /**
   * 是否使用真实 LLM
   */
  get useRealLLM(): boolean {
    return this._isRealLLM;
  }

  /**
   * 清理资源（断开所有MCP连接）
   */
  async cleanup(): Promise<void> {
    console.log('[AgentEngine] Cleaning up resources...');
    
    // 断开所有MCP服务器连接
    await this.mcpStore.cleanup();
    
    // 清空对话历史
    this.clearHistory();
    
    this.spec = null;
    this.isInitialized = false;
    
    console.log('[AgentEngine] Cleanup completed');
  }

  /**
   * 获取已连接的MCP服务器信息
   */
  getMCPServerStatus(): { serverId: string; name: string; tools: number }[] {
    return this.mcpStore.connectedServers.map(server => ({
      serverId: server.id,
      name: server.name,
      tools: this.mcpStore.getServerTools(server.id).length
    }));
  }
}

// 单例实例
export const agentEngine = new AgentEngine();
