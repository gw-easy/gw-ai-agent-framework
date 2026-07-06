import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import type { ChatMessage, AgentResponse, TaskPlan, TaskStep } from '@shared/types/agent';
import { agentEngine } from '../services/AgentEngine';
import type { PlanEvent } from '../services/AgentPlanner';
import { useSpecStore } from './specStore';
import api from '../services/api';

// 模块级别的 AbortController 引用（用于取消流式请求）
let _currentAbortController: AbortController | null = null;

const MAX_HISTORY_MESSAGES = 200;

/**
 * 聊天状态管理 Store
 * 负责管理聊天消息、处理用户输入以及与 Agent 引擎的交互
 * 聊天历史通过后端 SQLite（降级 JSON）持久化，确保数据可靠性
 */
export const useChatStore = defineStore('chat', () => {
  // ==================== State (状态) ====================

  /** 聊天消息列表 */
  const messages = ref<ChatMessage[]>([]);

  /** 是否正在处理请求（用于禁用输入框或显示加载状态） */
  const isProcessing = ref(false);

  /** 是否正在等待 LLM 返回首个 chunk（用于显示 loading 动画） */
  const waitingFirstChunk = ref(false);

  /** Planner：当前正在执行的任务计划（如果有） */
  const currentPlan = ref<TaskPlan | null>(null);
  /** Planner：计划是否处于活跃执行状态 */
  const isPlanning = ref(false);

  /** 当前错误信息，若无错误则为 null */
  const currentError = ref<string | null>(null);

  /** 当前关联的规范 ID (Spec ID) */
  const specId = ref<string | null>(null);

  /**
   * 当前会话是否活跃（AgentChat 组件挂载期间为 true，离开时为 false）
   * 用于在非活跃期间阻止 watch 触发自动保存
   */
  const isSessionActive = ref(false);

  /** LLM 运行模式：'mock' 为本地模拟，'real' 为真实大模型 */
  const llmMode = ref<'mock' | 'real'>(
    (typeof localStorage !== 'undefined' && localStorage.getItem('agent:llmMode') === 'real')
      ? 'real'
      : 'mock'
  );

  /** 切换 LLM 模式（同步到 AgentEngine 并持久化） */
  function setLLMMode(mode: 'mock' | 'real') {
    llmMode.value = mode;
    agentEngine.setRealLLM(mode === 'real');
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('agent:llmMode', mode);
    }
    console.log(`[ChatStore] LLM mode set to: ${mode}`);
  }

  /** 初始化时将当前模式同步到 AgentEngine */
  agentEngine.setRealLLM(llmMode.value === 'real');

  // ==================== Persistence (持久化 via 后端 API) ====================

  /** 加载锁：加载/恢复期间阻止 watch 触发保存 */
  const isRestoring = ref(false);

  /** 从后端加载指定 spec 的历史 */
  async function loadHistory(specIdParam: string): Promise<ChatMessage[] | null> {
    try {
      const { data } = await api.get('/api/chat/history', {
        params: { specId: specIdParam, limit: MAX_HISTORY_MESSAGES },
      });
      if (data && Array.isArray(data.messages)) {
        console.log(
          `[ChatStore] Loaded ${data.messages.length} messages from backend (storage=${data.storage})`
        );
        return data.messages as ChatMessage[];
      }
      return null;
    } catch (err) {
      console.error('[ChatStore] Failed to load history:', err);
      return null;
    }
  }

  /** 全量保存当前消息列表到后端 */
  async function saveHistory(): Promise<void> {
    if (!specId.value) return;
    try {
      await api.put('/api/chat/history', {
        specId: specId.value,
        messages: messages.value,
      });
      console.log(`[ChatStore] History saved (${messages.value.length} msgs)`);
    } catch (err) {
      console.error('[ChatStore] Failed to save history:', err);
    }
  }

  /** 追加单条消息到后端（增量） */
  async function saveMessage(message: ChatMessage): Promise<void> {
    if (!specId.value) return;
    try {
      await api.post('/api/chat/history/message', {
        specId: specId.value,
        message,
      });
    } catch (err) {
      console.error('[ChatStore] Failed to save message:', err);
    }
  }

  /** 清空指定 spec 的后端历史 */
  async function clearPersistedHistory(specIdParam: string): Promise<void> {
    try {
      await api.delete('/api/chat/history', { params: { specId: specIdParam } });
      console.log(`[ChatStore] History cleared for spec=${specIdParam}`);
    } catch (err) {
      console.error('[ChatStore] Failed to clear history:', err);
    }
  }

  /** 将历史消息注入 AgentEngine 上下文 */
  function restoreHistoryToEngine(history: ChatMessage[]) {
    const filtered = history.filter((m) => m.role === 'user' || m.role === 'assistant');
    if (filtered.length > 0) {
      agentEngine.setHistory(filtered.slice(-20));
    }
  }

  /**
   * 监听 messages 变化自动保存到后端
   *  - 会话非活跃期间不保存
   *  - isProcessing / isPlanning 期间仅做"脏"标记，等流结束后批量保存一次
   *  - 空闲期间使用 debounce（500ms）避免快速打字时的多次请求
   */
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let dirtyWhileStreaming = false;

  watch(
    messages,
    () => {
      if (!specId.value) return;
      if (isRestoring.value) return;
      if (!isSessionActive.value) return;

      // 正在流式输出时：只打脏标记，不发请求
      if (isProcessing.value || isPlanning.value) {
        dirtyWhileStreaming = true;
        return;
      }

      // 空闲期 debounce，避免连续保存
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        flushSave('debounce');
      }, 500);
    },
    { deep: true, flush: 'post' }
  );

  /** 统一的保存入口（带节流） */
  let lastSaveAt = 0;
  async function flushSave(reason: string) {
    if (!specId.value) return;
    const now = Date.now();
    if (now - lastSaveAt < 300) return; // 300ms 最小间隔，防止并发
    lastSaveAt = now;
    try {
      await api.put('/api/chat/history', { specId: specId.value, messages: messages.value });
      console.log(`[ChatStore] History saved (reason=${reason}, ${messages.value.length} msgs)`);
    } catch (err) {
      console.error('[ChatStore] Auto-save failed:', err);
    }
  }

  /** 流结束时调用，强制刷一次保存；若流式期间有变更则落库 */
  function flushAfterStream() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (dirtyWhileStreaming) {
      dirtyWhileStreaming = false;
      flushSave('stream-end');
    } else {
      flushSave('stream-idle-sync');
    }
  }

  // ==================== Actions (动作) ====================

  /**
   * 初始化聊天会话：从后端加载历史或创建欢迎消息
   */
  async function initializeChat(specIdParam: string) {
    try {
      const specStore = useSpecStore();
      const spec = await specStore.fetchSpecById(specIdParam);
      if (!spec) {
        throw new Error('Spec not found');
      }

      specId.value = specIdParam;
      await agentEngine.initialize(spec);

      const persisted = await loadHistory(specIdParam);
      if (persisted && persisted.length > 0) {
        isRestoring.value = true;
        messages.value = persisted.slice(-MAX_HISTORY_MESSAGES);
        restoreHistoryToEngine(messages.value);
        isRestoring.value = false;
        // 显式保存一次确保后端落盘
        await saveHistory();
        console.log(`[ChatStore] Restored ${messages.value.length} messages from backend`);
      } else {
        isRestoring.value = true;
        messages.value = [
          {
            id: generateId(),
            role: 'assistant',
            content: `您好!我是${spec.name},很高兴为您服务。\n\n请问有什么可以帮您的?`,
            timestamp: new Date().toISOString(),
          },
        ];
        isRestoring.value = false;
        await saveHistory();
      }

      console.log('✅ Chat initialized');
    } catch (error) {
      currentError.value = error instanceof Error ? error.message : 'Initialization failed';
      console.error('Error initializing chat:', error);
    }
  }

  /**
   * 发送用户消息并获取 AI 响应（流式版本，内容增量更新）
   */
  async function sendMessageStreaming(userInput: string): Promise<void> {
    if (!userInput.trim() || isProcessing.value) return;

    const userMessage: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: userInput,
      timestamp: new Date().toISOString(),
    };
    addMessage(userMessage);

    // 创建一个空的 assistant 消息，后续增量填充
    const assistantMessage: ChatMessage = {
      id: generateId(),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
    };
    addMessage(assistantMessage);

    isProcessing.value = true;
    waitingFirstChunk.value = true;
    currentError.value = null;

    // 构建 AbortController 便于取消
    const controller = new AbortController();
    _currentAbortController?.abort();
    _currentAbortController = controller;

    try {
      // 如果是 mock 模式，直接同步返回
      if (llmMode.value === 'mock') {
        const response: AgentResponse = await agentEngine.processRequest(userInput);
        assistantMessage.content = response.content;
        waitingFirstChunk.value = false;
        return;
      }

      await agentEngine.processRequestStreaming(
        userInput,
        (accumulatedContent: string) => {
          // 首个 chunk 到达，关闭 loading
          if (waitingFirstChunk.value) {
            waitingFirstChunk.value = false;
          }
          // 触发 Vue 响应式更新：通过替换整个对象而非修改属性
          // 确保 Pinia / Vue 能检测到变化
          const idx = messages.value.findIndex((m) => m.id === assistantMessage.id);
          if (idx >= 0) {
            messages.value[idx] = {
              ...messages.value[idx],
              content: accumulatedContent,
            };
          } else {
            assistantMessage.content = accumulatedContent;
          }
        },
        controller.signal
      );
    } catch (error) {
      waitingFirstChunk.value = false;
      currentError.value = error instanceof Error ? error.message : 'Failed to get response';
      console.error('Error streaming message:', error);
      if (!assistantMessage.content) {
        assistantMessage.content = '抱歉,处理您的请求时出现错误。请稍后重试。';
      }
    } finally {
      isProcessing.value = false;
      waitingFirstChunk.value = false;
      _currentAbortController = null;
      flushAfterStream();
    }
  }

  /** 取消当前流式请求 */
  function cancelStreaming() {
    if (_currentAbortController) {
      _currentAbortController.abort();
      _currentAbortController = null;
    }
    isPlanning.value = false;
    currentPlan.value = null;
  }

  /** 重置 Planner 状态 */
  function resetPlanState() {
    currentPlan.value = null;
    isPlanning.value = false;
  }

  /**
   * 派发 PlanEvent：更新 currentPlan 中对应 step 的状态，并同步 UI
   */
  function handlePlanEvent(event: PlanEvent) {
    switch (event.type) {
      case 'plan-created': {
        const plan = event.plan as TaskPlan;
        plan.messageId = findLastAssistantId();
        currentPlan.value = plan;
        isPlanning.value = true;
        break;
      }
      case 'step-started': {
        const plan = currentPlan.value;
        if (!plan) return;
        const idx = event.index;
        plan.currentStepIndex = idx;
        if (plan.steps[idx]) {
          plan.steps[idx].status = 'in-progress';
        }
        break;
      }
      case 'step-updated': {
        const plan = currentPlan.value;
        if (!plan) return;
        plan.steps[event.index] = event.step as TaskStep;
        // 对于 response 步骤，将 step.content 实时同步到 assistant 消息
        const step = event.step as TaskStep;
        const assistantId = plan.messageId;
        if (step.type === 'response' && assistantId && step.content) {
          patchMessageContent(assistantId, step.content);
        }
        break;
      }
      case 'step-completed': {
        const plan = currentPlan.value;
        if (!plan) return;
        const step = plan.steps[event.index];
        if (step) {
          step.status = 'completed';
        }
        break;
      }
      case 'step-failed': {
        const plan = currentPlan.value;
        if (!plan) return;
        const step = plan.steps[event.index];
        if (step) {
          step.status = 'failed';
          step.error = event.error;
        }
        break;
      }
      case 'plan-completed': {
        currentPlan.value = event.plan as TaskPlan;
        isPlanning.value = false;
        break;
      }
      case 'plan-failed': {
        currentPlan.value = event.plan as TaskPlan;
        isPlanning.value = false;
        break;
      }
      case 'plan-cancelled': {
        isPlanning.value = false;
        if (currentPlan.value) {
          currentPlan.value.status = 'cancelled';
        }
        break;
      }
    }
  }

  /** 根据消息内容定位最后一条 assistant 消息 */
  function findLastAssistantId(): string | undefined {
    for (let i = messages.value.length - 1; i >= 0; i--) {
      if (messages.value[i].role === 'assistant') {
        return messages.value[i].id;
      }
    }
    return undefined;
  }

  /** 增量更新指定消息的 content（响应式触发 UI 渲染） */
  function patchMessageContent(messageId: string, content: string) {
    const idx = messages.value.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    messages.value[idx] = {
      ...messages.value[idx],
      content,
    };
  }

  /**
   * 发送消息 + Planner 多步计划式执行
   * 适用于复杂任务，会在 UI 中渲染步骤进度
   */
  async function sendMessagePlanned(
    userInput: string,
    options: { deepThinking?: boolean } = {}
  ): Promise<void> {
    if (!userInput.trim() || isProcessing.value) return;

    const userMessage: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: userInput,
      timestamp: new Date().toISOString(),
    };
    addMessage(userMessage);

    const assistantMessage: ChatMessage = {
      id: generateId(),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
    };
    addMessage(assistantMessage);

    isProcessing.value = true;
    waitingFirstChunk.value = true;
    currentError.value = null;
    resetPlanState();

    const controller = new AbortController();
    _currentAbortController?.abort();
    _currentAbortController = controller;

    try {
      const { plan, content } = await agentEngine.processRequestPlanned(
        userInput,
        handlePlanEvent,
        (delta) => {
          if (waitingFirstChunk.value) {
            waitingFirstChunk.value = false;
          }
          patchMessageContent(assistantMessage.id, delta);
        },
        controller.signal,
        { deepThinking: !!options.deepThinking }
      );
      handlePlanEvent({ type: 'plan-completed', plan });
      if (content && !assistantMessage.content) {
        patchMessageContent(assistantMessage.id, content);
      }
    } catch (error) {
      waitingFirstChunk.value = false;
      currentError.value = error instanceof Error ? error.message : 'Failed to get response';
      console.error('Error planned message:', error);
      if (!assistantMessage.content) {
        patchMessageContent(
          assistantMessage.id,
          '抱歉,处理您的请求时出现错误。请稍后重试。'
        );
      }
      handlePlanEvent({
        type: 'plan-failed',
        plan: currentPlan.value ?? ({} as TaskPlan),
        error: currentError.value ?? 'Unknown error',
      });
    } finally {
      isProcessing.value = false;
      waitingFirstChunk.value = false;
      isPlanning.value = false;
      _currentAbortController = null;
      flushAfterStream();
    }
  }

  /**
   * 发送用户消息并获取 AI 响应（非流式版本，保留兼容调用方）
   * 实际内部调用流式版本，等完成后一次性返回
   */
  async function sendMessage(userInput: string): Promise<void> {
    return sendMessageStreaming(userInput);
  }

  /** 向聊天记录中添加一条消息（会触发 watch 自动落盘） */
  function addMessage(message: ChatMessage) {
    messages.value.push(message);
  }

  /**
   * 清空聊天记录
   * @param options.keepPersist - 是否保留持久化历史（切换 Spec 时传 true）
   */
  function clearChat(options: { keepPersist?: boolean } = {}) {
    if (options.keepPersist) {
      isRestoring.value = true;
    }
    messages.value = [];
    agentEngine.clearHistory();
    resetPlanState();
    if (options.keepPersist) {
      isRestoring.value = false;
    } else if (specId.value) {
      clearPersistedHistory(specId.value);
    }
  }

  /** 根据 ID 移除指定消息 */
  function removeMessage(messageId: string) {
    const index = messages.value.findIndex((m) => m.id === messageId);
    if (index !== -1) {
      messages.value.splice(index, 1);
    }
  }

  /** 标记会话是否活跃（由 AgentChat 组件的 mounted/unmounted 调用） */
  function setSessionActive(active: boolean) {
    isSessionActive.value = active;
  }

  // ==================== Helpers (辅助函数) ====================

  function generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  return {
    messages,
    isProcessing,
    waitingFirstChunk,
    currentPlan,
    isPlanning,
    currentError,
    specId,
    llmMode,
    isSessionActive,
    initializeChat,
    sendMessage,
    sendMessageStreaming,
    sendMessagePlanned,
    cancelStreaming,
    clearChat,
    addMessage,
    removeMessage,
    setLLMMode,
    setSessionActive,
    resetPlanState,
    loadHistory,
    saveHistory,
    flushSave,
    flushAfterStream,
  };
});
