<template>
  <div class="agent-chat">
    <!-- 头部 -->
    <header class="chat-header">
      <h2>💬 {{ specStore.currentSpec?.name || 'Agent Chat' }}</h2>
      <div class="header-actions">
        <!-- LLM 模式切换按钮 -->
        <div class="llm-mode-switch" :title="llmMode === 'real' ? '当前使用真实大模型（qwen）' : '当前使用本地模拟响应'">
          <span class="mode-label">模式：</span>
          <button
            class="mode-btn"
            :class="{ active: llmMode === 'mock' }"
            @click="toggleLLMMode('mock')"
          >
            🎭 Mock
          </button>
          <button
            class="mode-btn"
            :class="{ active: llmMode === 'real' }"
            @click="toggleLLMMode('real')"
          >
            🤖 真实
          </button>
        </div>

        <!-- Spec 选择器 -->
        <select 
          v-if="availableSpecs.length > 0"
          v-model="selectedSpecId"
          @change="handleSpecChange(selectedSpecId)"
          class="spec-selector"
        >
          <option 
            v-for="spec in availableSpecs" 
            :key="spec.id" 
            :value="spec.id"
          >
            {{ spec.name }} [{{ spec.model.provider }}/{{ spec.model.model }}]
          </option>
        </select>
        <button @click="clearChat" class="btn-secondary">清空对话</button>
        <label class="planner-toggle" :title="plannerEnabled ? '已启用：任务将按多步计划执行' : '已关闭：直接流式回复'">
          <input type="checkbox" v-model="plannerEnabled" />
          <span>🧭 Planner</span>
        </label>
        <label
          v-if="plannerEnabled"
          class="planner-toggle deep-thinking-toggle"
          :title="deepThinking ? '前两步将调用真实 LLM 做深度分析（较慢但更深入）' : '前两步使用本地快速启发式（更快）'"
        >
          <input type="checkbox" v-model="deepThinking" />
          <span>🧠 深度思考</span>
        </label>
      </div>
    </header>

    <!-- 消息列表 -->
    <div class="messages-container" ref="messagesContainer">
      <!-- 当前模式提示条 -->
      <div v-if="llmMode === 'real'" class="mode-banner real-mode">
        🤖 当前使用 <b>真实大模型</b>（{{ specStore.currentSpec?.model?.provider || 'qwen' }}/{{ specStore.currentSpec?.model?.model }}）· 切换到 Mock 模式可离线体验
      </div>
      <div v-else class="mode-banner mock-mode">
        🎭 当前使用 <b>Mock 模拟</b> 模式 · 点击右上角 "真实" 按钮可启用 qwen 大模型
      </div>

      <div v-if="messages.length === 0" class="empty-state">
        <p v-if="!isInitialized">⏳ 加载中...</p>
        <template v-else>
          <p>👋 欢迎使用 {{ specStore.currentSpec?.name || 'Agent' }}</p>
          <p class="hint">{{ specStore.currentSpec?.description || '请选择 Agent 开始对话' }}</p>
        </template>
      </div>

      <div
        v-for="(message, index) in messages"
        :key="message.id"
        class="message"
        :class="[
          message.role,
          {
            streaming:
              isProcessing &&
              message.role === 'assistant' &&
              index === messages.length - 1,
          },
        ]"
      >
        <div class="message-avatar">
          {{ message.role === 'user' ? '👤' : '⚖️' }}
        </div>
        <div class="message-content">
          <div v-if="message.role === 'assistant' && waitingFirstChunk && !message.content" class="message-loading">
            <div class="loading-dots">
              <span></span><span></span><span></span>
            </div>
            <span class="loading-text">正在思考中...</span>
          </div>

          <!-- Planner 步骤进度面板（始终渲染在消息正文上方） -->
          <div
            v-if="
              currentPlan &&
              message.role === 'assistant' &&
              currentPlan.messageId === message.id
            "
            class="plan-panel"
          >
            <div class="plan-header">
              <span class="plan-title">🧭 任务计划</span>
              <span class="plan-status" :class="currentPlan.status">
                {{ planStatusText(currentPlan.status) }}
              </span>
            </div>
            <ol class="plan-steps">
              <li
                v-for="(step, idx) in currentPlan.steps"
                :key="step.id"
                class="plan-step"
                :class="[step.type, step.status]"
              >
                <span class="step-index">{{ idx + 1 }}</span>
                <span class="step-desc">{{ step.description }}</span>
                <span class="step-type-badge">{{ step.type }}</span>
                <span v-if="step.durationMs" class="step-duration">
                  {{ step.durationMs }}ms
                </span>
                <span class="step-status" :class="step.status">
                  {{ stepStatusText(step.status) }}
                </span>
                <div
                  v-if="step.type === 'skill' && step.status !== 'in-progress' && step.description.includes('（')"
                  class="step-routing-info"
                  :title="step.description"
                >
                  🎯 路由命中
                </div>
                <div v-if="step.content && step.status !== 'in-progress'" class="step-preview">
                  {{ step.content.slice(0, 120) }}
                  <span v-if="step.content.length > 120">...</span>
                </div>
                <div v-if="step.error" class="step-error">
                  ⚠️ {{ step.error }}
                </div>
              </li>
            </ol>
          </div>

          <!-- 真正的消息正文（始终渲染，与计划面板独立） -->
          <div
            v-if="message.role === 'assistant' || message.role === 'user'"
            class="message-text"
            v-html="formatMessage(message.content) || (isProcessing ? '<span class=\'streaming-cursor\'>▍</span>' : '')"
          ></div>
          <div class="message-time">{{ formatTime(message.timestamp) }}</div>
        </div>
      </div>
    </div>

    <!-- 输入区域 -->
    <div class="input-area">
      <div v-if="currentError" class="error-banner">
        ⚠️ {{ currentError }}
      </div>
      
      <form @submit.prevent="handleSubmit" class="input-form">
        <textarea
          v-model="userInput"
          :placeholder="specStore.currentSpec?.behavior?.systemPrompt ? '请输入您的问题...' : '请输入问题...'"
          :disabled="isProcessing || !isInitialized"
          @keydown.enter.exact.prevent="handleSubmit"
          rows="3"
        ></textarea>
        <button type="submit" :disabled="isProcessing || !userInput.trim()" class="send-btn">
          {{ isProcessing ? '生成中...' : '发送' }}
        </button>
        <button v-if="isProcessing" type="button" @click="chatStore.cancelStreaming()" class="stop-btn">
          ⏹ 停止
        </button>
      </form>
      
      <div class="disclaimer">
        ⚠️ 免责声明: 本AI提供的信息仅供参考,不构成正式法律意见。具体情况请咨询执业律师。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick, computed, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useChatStore } from '../stores/chatStore';
import { useSpecStore } from '../stores/specStore';
import { agentEngine } from '../services/AgentEngine';
import { marked } from 'marked';
import type { AgentSpec } from '@shared/types/spec';

const chatStore = useChatStore();
const specStore = useSpecStore();
const userInput = ref('');
const messagesContainer = ref<HTMLDivElement | null>(null);
const isInitialized = ref(false);
let hasActiveSession = false;

// 使用 storeToRefs 保持响应式
const {
  messages,
  isProcessing,
  waitingFirstChunk,
  currentPlan,
  isPlanning,
  currentError,
  llmMode,
} = storeToRefs(chatStore);

// Planner 开关：开启后点击发送会走多步 Planner 流程
const plannerEnabled = ref(true);

// 深度思考开关：开启后 Planner 的前两步会使用真实 LLM 做深度分析
// 默认关闭，以获得更快的首字节与流式响应
const deepThinking = ref(false);

// 可用的 Spec 列表
const availableSpecs = computed(() => specStore.specs);

// 当前选中的 Spec ID
const selectedSpecId = ref('');

// 初始化：获取 Spec 列表并自动初始化
onMounted(async () => {
  // 标记会话活跃，允许 watch 自动保存
  chatStore.setSessionActive(true);

  await specStore.fetchSpecs();
  
  if (availableSpecs.value.length > 0) {
    selectedSpecId.value = availableSpecs.value[0].id;
    await initializeWithSpec(selectedSpecId.value);
    hasActiveSession = true;
  } else {
    isInitialized.value = true;
  }
});

/**
 * 离开对话组件时，清理 AgentEngine + MCP 连接 + 轮询定时器
 * 注意：保留 chatStore 中的 messages（用于再次进入时恢复显示），
 * 只清理运行时资源（MCP 连接、轮询、定时器等）
 */
onBeforeUnmount(async () => {
  hasActiveSession = false;
  // 先标记会话为不活跃，阻止 watch 触发 auto-save
  chatStore.setSessionActive(false);

  try {
    // 同步释放所有传输层定时器（destroy 为同步方法，不会因路由切换而丢失）
    const { cleanupAllTransports } = await import('../stores/mcpStore');
    cleanupAllTransports();
  } catch {
    // ignore
  }
  // 异步断开 MCP 连接（会发送 shutdown 通知给后端）
  try {
    await agentEngine.cleanup();
  } catch (err) {
    console.warn('[AgentChat] cleanup error:', err);
  }
});

// 选择 Spec 并重新初始化聊天
async function handleSpecChange(specId: string) {
  selectedSpecId.value = specId;
  await initializeWithSpec(specId);
}

// 使用指定 Spec 初始化聊天
async function initializeWithSpec(specId: string) {
  // 切换 Spec 时保留持久化历史（仅清空内存以触发 initializeChat 加载）
  chatStore.clearChat({ keepPersist: true });
  await chatStore.initializeChat(specId);
  isInitialized.value = true;
}

// 滚动到底部
async function scrollToBottom() {
  await nextTick();
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
  }
}

// 监听消息变化,自动滚动
watch(messages, () => {
  scrollToBottom();
}, { deep: true });

// 发送消息（流式版本，增量更新 assistant 消息内容）
async function handleSubmit() {
  if (!userInput.value.trim() || isProcessing.value) return;

  const input = userInput.value;
  userInput.value = '';

  if (plannerEnabled.value) {
    await chatStore.sendMessagePlanned(input, {
      deepThinking: deepThinking.value,
    });
  } else {
    await chatStore.sendMessageStreaming(input);
  }
}

// 清空对话
function clearChat() {
  if (confirm('确定要清空所有对话记录吗?')) {
    chatStore.clearChat();
  }
}

// 切换 LLM 模式
function toggleLLMMode(mode: 'mock' | 'real') {
  if (mode === llmMode.value) return;
  if (mode === 'real') {
    const confirmed = confirm(
      '切换到真实大模型模式后，将调用 qwen API（会消耗 Token 额度）。\n\n是否继续？'
    );
    if (!confirmed) return;
  }
  chatStore.setLLMMode(mode);
}

// 格式化消息(支持Markdown)
// 流式输出时可能包含不完整的 Markdown（如未闭合的代码块），
// 这里做一个"安全"解析：检测到未闭合结构时自动补全
function formatMessage(content: string): string {
  if (!content) return '';
  try {
    // 计算未闭合的代码块
    const fenceMatches = content.match(/```/g);
    if (fenceMatches && fenceMatches.length % 2 === 1) {
      // 奇数个 ``` ，说明有代码块未闭合，补一个
      content = content + '\n```';
    }
    return marked.parse(content);
  } catch {
    // marked 解析失败（如中途 JSON 片段），直接返回纯文本
    return content.replace(/\n/g, '<br>');
  }
}

// 格式化时间
function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

// Planner 状态文案
function planStatusText(status?: string): string {
  switch (status) {
    case 'planning': return '规划中';
    case 'executing': return '执行中';
    case 'completed': return '已完成';
    case 'failed': return '已失败';
    case 'cancelled': return '已取消';
    default: return '';
  }
}

function stepStatusText(status?: string): string {
  switch (status) {
    case 'pending': return '待执行';
    case 'in-progress': return '执行中';
    case 'completed': return '✓ 完成';
    case 'failed': return '✗ 失败';
    case 'skipped': return '跳过';
    default: return '';
  }
}

// 打字机动画效果：在真实 LLM 模式下，流式内容会通过 watch 自动更新
// 为了让 Markdown 渲染更自然，这里将流式到达的文本直接交给 marked 解析
// （由 v-html="formatMessage(msg.content)" 实时渲染）
</script>

<style scoped>
.agent-chat {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #f5f7fa;
}

.chat-header {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
  padding: 1rem 2rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.chat-header h2 {
  font-size: 1.5rem;
  margin: 0;
}

.header-actions button {
  background: rgba(255, 255, 255, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: white;
  padding: 0.5rem 1rem;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.3s;
}

.header-actions button:hover {
  background: rgba(255, 255, 255, 0.3);
}

.spec-selector {
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: #333;
  padding: 0.5rem 1rem;
  border-radius: 6px;
  font-size: 0.9rem;
  cursor: pointer;
  min-width: 150px;
  margin-right: 0.5rem;
}

.spec-selector:focus {
  outline: none;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.5);
}

.llm-mode-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin-right: 0.75rem;
  background: rgba(255, 255, 255, 0.15);
  padding: 0.25rem 0.5rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.25);
}

.llm-mode-switch .mode-label {
  font-size: 0.8rem;
  opacity: 0.85;
  margin-right: 0.25rem;
}

.llm-mode-switch .mode-btn {
  background: rgba(255, 255, 255, 0.15);
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: white;
  padding: 0.3rem 0.7rem;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.85rem;
  transition: all 0.2s;
}

.llm-mode-switch .mode-btn:hover {
  background: rgba(255, 255, 255, 0.3);
}

.llm-mode-switch .mode-btn.active {
  background: white;
  color: #667eea;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
}

.mode-banner {
  padding: 0.6rem 1rem;
  border-radius: 8px;
  font-size: 0.85rem;
  margin-bottom: 0.5rem;
  text-align: center;
}

.mode-banner.real-mode {
  background: linear-gradient(90deg, #d4edda, #c3e6cb);
  color: #1e7e34;
  border: 1px solid #c3e6cb;
}

.mode-banner.mock-mode {
  background: #fff3cd;
  color: #856404;
  border: 1px solid #ffeeba;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 2rem;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  color: #718096;
}

.empty-state {
  text-align: center;
  color: #718096;
  margin-top: 20vh;
}

.empty-state p {
  font-size: 1.2rem;
  margin: 0.5rem 0;
}

.hint {
  font-size: 0.9rem;
  opacity: 0.7;
}

.message {
  display: flex;
  gap: 1rem;
  max-width: 80%;
}

.message.user {
  align-self: flex-end;
  flex-direction: row-reverse;
}

.message-avatar {
  font-size: 2rem;
  flex-shrink: 0;
}

.message-content {
  background: white;
  padding: 1rem 1.5rem;
  border-radius: 12px;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
}

.message.user .message-content {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
}

.message-text {
  line-height: 1.6;
  white-space: pre-wrap;
}

.message-text :deep(h1),
.message-text :deep(h2),
.message-text :deep(h3) {
  margin: 1rem 0 0.5rem 0;
}

.message-text :deep(ul),
.message-text :deep(ol) {
  margin: 0.5rem 0;
  padding-left: 1.5rem;
}

.message-text :deep(code) {
  background: rgba(0, 0, 0, 0.1);
  padding: 0.2rem 0.4rem;
  border-radius: 3px;
}

.message-time {
  font-size: 0.75rem;
  opacity: 0.6;
  margin-top: 0.5rem;
}

.typing-indicator {
  display: flex;
  gap: 0.3rem;
}

.typing-indicator span {
  width: 8px;
  height: 8px;
  background: #718096;
  border-radius: 50%;
  animation: typing 1.4s infinite;
}

.message-loading {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0;
}

.message-loading .loading-dots {
  display: inline-flex;
  gap: 4px;
}

.message-loading .loading-dots span {
  width: 8px;
  height: 8px;
  background: #667eea;
  border-radius: 50%;
  display: inline-block;
  animation: loading-bounce 1.2s infinite ease-in-out both;
}

.message-loading .loading-dots span:nth-child(1) { animation-delay: -0.32s; }
.message-loading .loading-dots span:nth-child(2) { animation-delay: -0.16s; }

.message-loading .loading-text {
  font-size: 0.9rem;
  color: #667eea;
  font-weight: 500;
  animation: loading-fade 1.5s ease-in-out infinite;
}

@keyframes loading-bounce {
  0%, 80%, 100% {
    transform: scale(0.6);
    opacity: 0.5;
  }
  40% {
    transform: scale(1);
    opacity: 1;
  }
}

@keyframes loading-fade {
  0%, 100% { opacity: 0.6; }
  50% { opacity: 1; }
}

.typing-indicator span:nth-child(2) {
  animation-delay: 0.2s;
}

.typing-indicator span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes typing {
  0%, 60%, 100% {
    transform: translateY(0);
  }
  30% {
    transform: translateY(-10px);
  }
}

.input-area {
  background: white;
  padding: 1.5rem 2rem;
  border-top: 1px solid #e2e8f0;
}

.error-banner {
  background: #fed7d7;
  color: #c53030;
  padding: 0.75rem;
  border-radius: 6px;
  margin-bottom: 1rem;
  font-size: 0.9rem;
}

.input-form {
  display: flex;
  gap: 1rem;
  margin-bottom: 1rem;
}

.input-form textarea {
  flex: 1;
  padding: 1rem;
  border: 2px solid #e2e8f0;
  border-radius: 8px;
  resize: none;
  font-family: inherit;
  font-size: 1rem;
  transition: border-color 0.3s;
}

.input-form textarea:focus {
  outline: none;
  border-color: #667eea;
}

.input-form textarea:disabled {
  background: #f7fafc;
  cursor: not-allowed;
}

.send-btn {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
  border: none;
  padding: 1rem 2rem;
  border-radius: 8px;
  font-size: 1rem;
  cursor: pointer;
  transition: transform 0.2s, box-shadow 0.2s;
  align-self: flex-end;
}

.send-btn:hover:not(:disabled) {
  transform: scale(1.05);
  box-shadow: 0 6px 12px rgba(102, 126, 234, 0.4);
}

.send-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.stop-btn {
  background: #e53e3e;
  color: white;
  border: none;
  padding: 1rem 1.5rem;
  border-radius: 8px;
  font-size: 1rem;
  cursor: pointer;
  transition: background 0.2s;
  align-self: flex-end;
}

.stop-btn:hover {
  background: #c53030;
}

.planner-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
  user-select: none;
  background: rgba(255, 255, 255, 0.15);
  padding: 0.3rem 0.7rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  color: white;
  font-size: 0.85rem;
  margin-right: 0.5rem;
}

.planner-toggle input {
  accent-color: #ffd700;
}

.planner-toggle.deep-thinking-toggle {
  background: rgba(255, 215, 0, 0.15);
  border-color: rgba(255, 215, 0, 0.5);
}

.planner-toggle.deep-thinking-toggle input {
  accent-color: #ffd700;
}

/* Planner 面板 */
.plan-panel {
  margin: 0.6rem 0 0.8rem;
  padding: 0.75rem 0.9rem;
  background: linear-gradient(135deg, #fffdf5 0%, #f5faff 100%);
  border: 1px solid #e5e7eb;
  border-left: 3px solid #667eea;
  border-radius: 8px;
}

.plan-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.5rem;
}

.plan-title {
  font-weight: 600;
  color: #4c51bf;
  font-size: 0.95rem;
}

.plan-status {
  font-size: 0.8rem;
  padding: 0.15rem 0.5rem;
  border-radius: 10px;
  background: #edf2f7;
  color: #4a5568;
}

.plan-status.executing { background: #fef3c7; color: #b7791f; }
.plan-status.completed { background: #c6f6d5; color: #22543d; }
.plan-status.failed,
.plan-status.cancelled { background: #fed7d7; color: #9b2c2c; }

.plan-steps {
  list-style: decimal inside;
  padding-left: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.plan-step {
  display: grid;
  grid-template-columns: auto 1fr auto auto auto;
  gap: 0.4rem;
  align-items: center;
  padding: 0.35rem 0.5rem;
  border-radius: 6px;
  background: #fff;
  border: 1px solid #edf2f7;
  font-size: 0.85rem;
}

.plan-step.in-progress {
  border-color: #667eea;
  background: #ebf4ff;
  box-shadow: 0 0 0 2px rgba(102, 126, 234, 0.15);
}

.plan-step.completed {
  border-color: #9ae6b4;
  background: #f0fff4;
  color: #22543d;
}

.plan-step.failed {
  border-color: #feb2b2;
  background: #fff5f5;
  color: #9b2c2c;
}

.plan-step.skipped,
.plan-step.pending {
  opacity: 0.6;
  color: #718096;
}

.step-index {
  font-weight: 600;
  color: #4c51bf;
  min-width: 1.2rem;
}

.step-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-type-badge {
  font-size: 0.7rem;
  padding: 0.05rem 0.4rem;
  border-radius: 4px;
  background: #edf2f7;
  color: #4a5568;
  text-transform: uppercase;
}

.step-type-badge.thinking { background: #e6fffa; color: #234e52; }
.step-type-badge.skill { background: #faf5ff; color: #553c9a; }
.step-type-badge.tool { background: #fffbea; color: #744210; }
.step-type-badge.response { background: #ebf8ff; color: #2a4365; }

.step-duration {
  font-size: 0.75rem;
  color: #718096;
}

.step-status {
  font-size: 0.75rem;
  font-weight: 500;
}

.step-status.in-progress { color: #5a67d8; }
.step-status.completed { color: #2f855a; }
.step-status.failed { color: #c53030; }
.step-status.pending,
.step-status.skipped { color: #718096; }

.step-preview {
  grid-column: 1 / -1;
  margin-top: 0.2rem;
  font-size: 0.78rem;
  color: #4a5568;
  background: #f7fafc;
  padding: 0.3rem 0.5rem;
  border-radius: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.step-error {
  grid-column: 1 / -1;
  margin-top: 0.2rem;
  font-size: 0.78rem;
  color: #c53030;
  background: #fff5f5;
  padding: 0.3rem 0.5rem;
  border-radius: 4px;
}

.step-routing-info {
  grid-column: 1 / -1;
  margin-top: 0.2rem;
  font-size: 0.75rem;
  color: #553c9a;
  background: #faf5ff;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
  border: 1px dashed #d6bcfa;
}

/* 流式光标闪烁 */
.streaming-cursor {
  display: inline-block;
  animation: blink 1s infinite;
  color: #667eea;
  font-weight: bold;
}

@keyframes blink {
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
}

/* 流式消息高亮 */
.message.streaming .message-content {
  border-left: 3px solid #667eea;
  padding-left: 1rem;
  background: #f7fafc;
  border-radius: 4px;
}

.disclaimer {
  font-size: 0.8rem;
  color: #718096;
  text-align: center;
  padding: 0.5rem;
  background: #fffaf0;
  border-radius: 6px;
}
</style>
