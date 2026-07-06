<template>
  <div class="spec-manager">
    <div class="header">
      <div>
        <h1>🧩 Spec 可视化编辑器</h1>
        <p class="subtitle">以标签页方式配置 Agent，保存后即可在聊天页面使用</p>
      </div>
      <div class="actions">
        <button @click="startCreate" class="btn btn-primary">➕ 新建 Spec</button>
        <button v-if="currentEditingId" @click="startEdit(currentEditingId)" class="btn btn-secondary">
          ✏️ 编辑中的 Spec
        </button>
        <button @click="refreshSpecs" class="btn btn-secondary">🔄 刷新</button>
      </div>
    </div>

    <!-- 编辑中提示 -->
    <div v-if="currentEditingId || isCreating" class="editing-banner">
      <span v-if="isCreating">🆕 正在创建新 Spec</span>
      <span v-else>✏️ 正在编辑：<b>{{ formData.name || currentEditingId }}</b></span>
      <div class="editing-actions">
        <button @click="saveSpec" class="btn btn-primary btn-sm" :disabled="!validationResult?.isValid">💾 保存</button>
        <button @click="cancelEditing" class="btn btn-cancel btn-sm">取消</button>
        <button @click="validateCurrentForm" class="btn btn-secondary btn-sm">🔍 验证</button>
      </div>
    </div>

    <!-- Spec 选择器 -->
    <div v-if="!isCreating && !currentEditingId" class="spec-picker">
      <div v-if="specStore.loading" class="loading"><p>加载中...</p></div>
      <div v-else-if="specStore.specs.length === 0" class="empty-state">
        <p>还没有任何 Spec，点击"新建 Spec"开始创建</p>
      </div>
      <div v-else class="spec-list">
        <div
          v-for="spec in specStore.specs"
          :key="spec.id"
          class="spec-card"
          @click="startEdit(spec.id)"
        >
          <div class="spec-header">
            <h3>{{ spec.name }}</h3>
            <span class="version">v{{ spec.version }}</span>
          </div>
          <p class="description">{{ spec.description || '（无描述）' }}</p>
          <div class="spec-meta">
            <span class="model">🤖 {{ spec.model.provider }}/{{ spec.model.model }}</span>
            <span class="skills">🛠️ {{ spec.skills.length }} Skills</span>
            <span class="mcp">🔌 {{ spec.mcpServers?.length || 0 }} MCP</span>
          </div>
          <div class="spec-actions">
            <button @click.stop="startEdit(spec.id)" class="btn btn-small btn-success">编辑</button>
            <button @click.stop="previewSpec(spec)" class="btn btn-small btn-secondary">JSON</button>
            <button @click.stop="testSpec(spec.id)" class="btn btn-small btn-primary">测试</button>
            <button @click.stop="duplicateSpec(spec)" class="btn btn-small btn-secondary">复制</button>
            <button @click.stop="deleteSpec(spec.id)" class="btn btn-small btn-danger">删除</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 编辑器主体 -->
    <template v-if="isCreating || currentEditingId">
      <!-- 标签页切换 -->
      <div class="tabs">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          class="tab"
          :class="{ active: activeTab === tab.key }"
          @click="activeTab = tab.key"
        >
          <span class="tab-icon">{{ tab.icon }}</span>
          <span>{{ tab.label }}</span>
          <span v-if="tab.badge" class="tab-badge">{{ tab.badge }}</span>
        </button>
      </div>

      <!-- Tab 1: 基础信息 -->
      <div v-show="activeTab === 'basic'" class="tab-content">
        <h2 class="tab-title">🧾 基础信息</h2>
        <p class="tab-desc">定义 Agent 的身份和基本元数据</p>
        <div class="form-grid">
          <div class="form-group">
            <label>ID <span class="req">*</span></label>
            <input
              v-model="formData.id"
              type="text"
              required
              :disabled="!isCreating"
              placeholder="例如：qwen-code-assistant"
            />
            <small class="hint" v-if="!isCreating">ID 创建后不可修改</small>
          </div>
          <div class="form-group">
            <label>名称 <span class="req">*</span></label>
            <input v-model="formData.name" type="text" required placeholder="例如：qwen 代码助手" />
          </div>
          <div class="form-group">
            <label>版本</label>
            <input v-model="formData.version" type="text" placeholder="1.0.0" />
          </div>
          <div class="form-group">
            <label>输出语言</label>
            <select v-model="formData.behavior.language">
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
              <option value="zh-TW">繁體中文</option>
            </select>
          </div>
          <div class="form-group full-width">
            <label>描述</label>
            <textarea v-model="formData.description" rows="2" placeholder="描述这个 Agent 的功能、适用场景等"></textarea>
          </div>
        </div>
      </div>

      <!-- Tab 2: 模型配置 -->
      <div v-show="activeTab === 'model'" class="tab-content">
        <h2 class="tab-title">🤖 模型配置</h2>
        <p class="tab-desc">选择 LLM 提供商、模型名和推理参数</p>
        <div class="form-grid">
          <div class="form-group">
            <label>提供商 <span class="req">*</span></label>
            <select v-model="formData.model.provider" required @change="onProviderChange">
              <option value="qwen">阿里云通义 qwen（DashScope）</option>
              <option value="dashscope">DashScope</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="google">Google</option>
              <option value="custom">自定义</option>
            </select>
          </div>
          <div class="form-group">
            <label>模型 <span class="req">*</span></label>
            <div class="model-input-row">
              <input v-model="formData.model.model" type="text" required placeholder="如 qwen-plus / gpt-4o" />
              <select
                v-if="suggestedModels.length > 0"
                class="quick-select"
                :value="formData.model.model"
                @change="formData.model.model = ($event.target as HTMLSelectElement).value"
              >
                <option value="">快速选择</option>
                <option v-for="m in suggestedModels" :key="m" :value="m">{{ m }}</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Temperature <span class="range-val">{{ formData.model.temperature ?? 0.7 }}</span></label>
            <input
              v-model.number="formData.model.temperature"
              type="range"
              min="0"
              max="2"
              step="0.1"
            />
            <small class="hint">数值越高回答越发散；0 表示最稳定</small>
          </div>
          <div class="form-group">
            <label>Top-P <span class="range-val">{{ formData.model.topP ?? 0.9 }}</span></label>
            <input
              v-model.number="formData.model.topP"
              type="range"
              min="0"
              max="1"
              step="0.05"
            />
          </div>
          <div class="form-group">
            <label>Max Tokens</label>
            <input v-model.number="formData.model.maxTokens" type="number" min="1" placeholder="4000" />
          </div>
          <div class="form-group">
            <label>Frequency Penalty <span class="range-val">{{ formData.model.frequencyPenalty ?? 0 }}</span></label>
            <input
              v-model.number="formData.model.frequencyPenalty"
              type="range"
              min="-2"
              max="2"
              step="0.1"
            />
          </div>
          <div class="form-group full-width">
            <label>API Key（可选，建议使用环境变量 DASHSCOPE_API_KEY）</label>
            <input
              v-model="formData.model.apiKey"
              type="password"
              placeholder="留空则使用 .env 中的 DASHSCOPE_API_KEY"
            />
          </div>
          <div class="form-group full-width">
            <label>Base URL（可选）</label>
            <input
              v-model="formData.model.baseUrl"
              type="text"
              placeholder="自定义 API 地址，留空使用默认"
            />
          </div>
        </div>
      </div>

      <!-- Tab 3: 行为规则 -->
      <div v-show="activeTab === 'behavior'" class="tab-content">
        <h2 class="tab-title">🎭 行为规则</h2>
        <p class="tab-desc">定义 Agent 的人设、说话风格、输出格式</p>
        <div class="form-group full-width">
          <label>系统提示词 (System Prompt)</label>
          <textarea
            v-model="formData.behavior.systemPrompt"
            rows="8"
            placeholder="你是一名专业的法律咨询助手..."
          ></textarea>
          <small class="hint">这段内容会作为 System 消息发送给 LLM，决定 Agent 的核心人设</small>
        </div>

        <div class="form-grid">
          <div class="form-group">
            <label>输出语气</label>
            <select v-model="formData.behavior.tone">
              <option value="professional">专业 (professional)</option>
              <option value="friendly">友好 (friendly)</option>
              <option value="casual">随意 (casual)</option>
              <option value="formal">正式 (formal)</option>
            </select>
          </div>
          <div class="form-group">
            <label>输出格式</label>
            <select v-model="formData.behavior.outputFormat">
              <option value="markdown">Markdown</option>
              <option value="plain">纯文本</option>
              <option value="json">JSON</option>
              <option value="html">HTML</option>
            </select>
          </div>
        </div>

        <div class="form-group full-width">
          <label>行为约束 <button class="btn btn-small btn-secondary" type="button" @click="addConstraint">＋ 添加</button></label>
          <div class="constraint-list">
            <div v-for="(c, i) in constraintsText" :key="i" class="chip-input">
              <input v-model="constraintsText[i]" type="text" placeholder="例如：必须引用具体法条" />
              <button type="button" class="chip-remove" @click="removeConstraint(i)">✕</button>
            </div>
            <div v-if="constraintsText.length === 0" class="empty-hint">暂无约束，建议添加以规范 Agent 行为</div>
          </div>
        </div>
      </div>

      <!-- Tab 4: Skills -->
      <div v-show="activeTab === 'skills'" class="tab-content">
        <h2 class="tab-title">🧠 Skills 配置</h2>
        <p class="tab-desc">启用 Agent 可调用的技能，支持拖拽排序调整优先级</p>

        <div class="skill-columns">
          <div class="skill-column">
            <h3>📚 可用技能</h3>
            <div v-if="availableSkills.length === 0" class="empty-hint">暂无可用技能</div>
            <div
              v-for="skill in availableSkills"
              :key="skill.id"
              class="skill-chip available"
              @click="toggleSkill(skill)"
            >
              <span class="skill-name">{{ skill.name }}</span>
              <span class="skill-desc">{{ skill.description }}</span>
              <span class="skill-arrow">➕</span>
            </div>
          </div>
          <div class="skill-column">
            <h3>✅ 已启用技能 <small>（拖拽调整优先级）</small></h3>
            <div v-if="selectedSkills.length === 0" class="empty-hint">暂无已启用技能，点击左侧添加</div>
            <div
              v-for="(ref, idx) in selectedSkills"
              :key="ref.id"
              class="skill-chip selected"
              draggable="true"
              :class="{ dragging: draggingIdx === idx }"
              @dragstart="onSkillDragStart(idx)"
              @dragover.prevent
              @drop="onSkillDrop(idx)"
              @dragend="onSkillDragEnd"
            >
              <span class="drag-handle">⋮⋮</span>
              <span class="skill-prio">P{{ ref.priority }}</span>
              <span class="skill-name">{{ getSkillName(ref.id) }}</span>
              <span class="skill-arrow remove" @click="toggleSkillById(ref.id)">✕</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 5: MCP 服务器 -->
      <div v-show="activeTab === 'mcp'" class="tab-content">
        <h2 class="tab-title">🔌 MCP 服务器配置</h2>
        <p class="tab-desc">为 Agent 配置外部 MCP 工具服务器，支持 stdio / SSE / WebSocket 三种协议</p>

        <button class="btn btn-primary" type="button" @click="addMCPServer">➕ 添加 MCP 服务器</button>

        <div v-if="formData.mcpServers.length === 0" class="empty-hint" style="margin-top: 1rem;">
          暂无 MCP 服务器配置，Agent 仅能使用内置 Mock 工具
        </div>

        <div v-for="(server, idx) in formData.mcpServers" :key="server.id || idx" class="mcp-card">
          <div class="mcp-header">
            <span class="mcp-icon">{{ transportIcon(server.transport) }}</span>
            <input v-model="server.id" placeholder="服务器 ID" class="mcp-id" />
            <input v-model="server.name" placeholder="服务器名称" class="mcp-name" />
            <select v-model="server.transport">
              <option value="stdio">stdio（本地进程）</option>
              <option value="sse">SSE（HTTP 流式）</option>
              <option value="websocket">WebSocket</option>
            </select>
            <label class="switch">
              <input type="checkbox" v-model="server.enabled" />
              <span>{{ server.enabled ? '启用' : '禁用' }}</span>
            </label>
            <button class="btn btn-small btn-danger" type="button" @click="removeMCPServer(idx)">🗑️</button>
          </div>
          <div class="mcp-body">
            <div v-if="server.transport === 'stdio'" class="form-grid">
              <div class="form-group">
                <label>Command <span class="req">*</span></label>
                <input v-model="server.command" type="text" placeholder="例如：npx -y @modelcontextprotocol/server-filesystem" />
              </div>
              <div class="form-group">
                <label>Args（JSON 数组）</label>
                <input
                  v-model="server.argsJson"
                  type="text"
                  placeholder='["/path/to/dir"]'
                  @change="parseArgs(server)"
                />
              </div>
            </div>
            <div v-else class="form-grid">
              <div class="form-group full-width">
                <label>URL <span class="req">*</span></label>
                <input v-model="server.url" type="text" placeholder="http://localhost:8080/sse" />
              </div>
            </div>
            <div class="form-group full-width">
              <label>描述</label>
              <input v-model="server.description" type="text" placeholder="描述服务器用途" />
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 6: 预览 / JSON -->
      <div v-show="activeTab === 'preview'" class="tab-content">
        <h2 class="tab-title">👁️ 预览 / JSON</h2>
        <p class="tab-desc">实时预览最终生成的 Spec JSON，也可直接编辑 JSON</p>

        <div class="preview-toolbar">
          <div class="segmented">
            <button :class="{ active: jsonEditMode === 'view' }" @click="setJsonMode('view')">👁️ 只读预览</button>
            <button :class="{ active: jsonEditMode === 'edit' }" @click="setJsonMode('edit')">✏️ JSON 编辑</button>
          </div>
          <div>
            <button
              v-if="jsonEditMode === 'edit'"
              class="btn btn-small btn-secondary"
              @click="formatJsonBuffer"
              title="格式化 JSON (Ctrl/Cmd + Shift + F)"
            >🎨 格式化</button>
            <button
              v-if="jsonEditMode === 'edit'"
              class="btn btn-small btn-secondary"
              @click="minifyJsonBuffer"
              title="压缩成单行"
            >📦 压缩</button>
            <button class="btn btn-small btn-secondary" @click="copyJson">📋 复制</button>
            <button class="btn btn-small btn-secondary" @click="downloadJson">⬇️ 下载</button>
            <label class="btn btn-small btn-secondary file-label">
              ⬆️ 导入
              <input type="file" accept=".json" @change="importJson" style="display:none" />
            </label>
            <button
              v-if="jsonEditMode === 'edit'"
              class="btn btn-small btn-primary"
              @click="applyJsonEdit"
            >✅ 应用修改</button>
          </div>
        </div>

        <pre v-if="jsonEditMode === 'view'" class="json-preview">{{ previewJson }}</pre>
        <textarea
          v-else
          class="json-editor"
          rows="20"
          v-model="jsonEditBuffer"
          spellcheck="false"
          placeholder='{"id":"example","name":"示例 Spec",...}'
          @keydown="onJsonEditorKeydown"
          @paste="onJsonEditorPaste"
        ></textarea>

        <!-- 验证结果 -->
        <div v-if="validationResult" class="validation-result">
          <h4>验证结果</h4>
          <div v-if="validationResult.isValid" class="success">✅ 验证通过，可以保存</div>
          <div v-else class="errors">
            <div v-for="(e, i) in validationResult.errors" :key="'e'+i" class="error">❌ [{{ e.field }}] {{ e.message }}</div>
          </div>
          <div v-if="validationResult.warnings.length > 0" class="warnings">
            <div v-for="(w, i) in validationResult.warnings" :key="'w'+i" class="warning">⚠️ [{{ w.field }}] {{ w.message }}</div>
          </div>
        </div>
      </div>
    </template>

    <!-- JSON 预览弹窗 -->
    <div v-if="previewModalSpec" class="modal-overlay" @click="previewModalSpec = null">
      <div class="modal" @click.stop>
        <div class="modal-header">
          <h2>{{ previewModalSpec.name }} — JSON 预览</h2>
          <button @click="previewModalSpec = null" class="close-btn">×</button>
        </div>
        <div class="modal-body">
          <pre class="json-preview">{{ JSON.stringify(previewModalSpec, null, 2) }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useSpecStore } from '@/stores/specStore';
import { useSkillStore } from '@/stores/skillStore';
import type { AgentSpec, SkillReference, MCPServerConfig } from '@shared/types/spec';

const router = useRouter();
const specStore = useSpecStore();
const skillStore = useSkillStore();

const tabs = [
  { key: 'basic', label: '基础信息', icon: '🧾' },
  { key: 'model', label: '模型配置', icon: '🤖' },
  { key: 'behavior', label: '行为规则', icon: '🎭' },
  { key: 'skills', label: 'Skills', icon: '🧠' },
  { key: 'mcp', label: 'MCP 服务器', icon: '🔌' },
  { key: 'preview', label: '预览 / JSON', icon: '👁️' },
];

const activeTab = ref<string>('basic');
const jsonEditMode = ref<'view' | 'edit'>('view');
const jsonEditBuffer = ref('');
const currentEditingId = ref<string | null>(null);
const isCreating = ref(false);
const validationResult = ref<any>(null);
const previewModalSpec = ref<AgentSpec | null>(null);
const draggingIdx = ref<number | null>(null);

// 切换 JSON 查看/编辑模式
// 进入编辑模式时：把当前 formData 序列化填充到编辑区
// 切回预览模式时：把编辑区的修改应用回 formData
function setJsonMode(mode: 'view' | 'edit') {
  if (mode === 'edit') {
    // 先尝试把现有缓冲区应用回去（如果有未保存的编辑）
    if (jsonEditBuffer.value.trim()) {
      try {
        applyJsonEdit();
      } catch {
        /* 忽略无效 JSON，继续用当前 formData 初始化 */
      }
    }
    jsonEditBuffer.value = previewJson.value;
  } else {
    // 切回预览时，如果用户已经改过 JSON，先应用回 formData
    if (jsonEditBuffer.value.trim()) {
      try {
        applyJsonEdit();
      } catch {
        /* 保持原样 */
      }
    }
  }
  jsonEditMode.value = mode;
}

const formData = ref<Partial<AgentSpec>>(defaultFormData());

const constraintsText = ref<string[]>([]);

function defaultFormData(): Partial<AgentSpec> {
  return {
    id: '',
    name: '',
    version: '1.0.0',
    description: '',
    model: {
      provider: 'qwen',
      model: 'qwen-plus',
      temperature: 0.7,
      maxTokens: 4000,
      topP: 0.9,
    },
    behavior: {
      systemPrompt: '',
      constraints: [],
      outputFormat: 'markdown',
      tone: 'professional',
      language: 'zh-CN',
    },
    skills: [],
    tools: [],
    mcpServers: [],
  };
}

// 约束同步：用一个版本号 token 作为"正在同步"标记
// 当 A 写入 B 时附带 token，B 收到后忽略本次反向写回，避免循环
const constraintsSyncToken = ref(0);

watch(
  constraintsText,
  (list) => {
    const next = list.filter((s) => s.trim().length > 0);
    if (!formData.value.behavior) return;
    const current = formData.value.behavior.constraints || [];
    // 值相同就不写
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    // 写入时递增 token，表示这是"由 constraintsText 驱动"的同步
    constraintsSyncToken.value++;
    formData.value.behavior.constraints = next;
  },
  { deep: true }
);

watch(
  () => formData.value.behavior?.constraints,
  (list) => {
    if (!Array.isArray(list)) return;
    // 如果 token 刚被递增，说明是从 constraintsText 同步过来的，跳过反向写回
    if (constraintsSyncToken.value > 0) {
      constraintsSyncToken.value--;
      return;
    }
    const current = constraintsText.value;
    if (JSON.stringify(list) === JSON.stringify(current)) return;
    constraintsText.value = [...list];
  }
);

// 模型建议
const suggestedModels = computed<string[]>(() => {
  const p = (formData.value.model?.provider || '').toString().toLowerCase();
  if (p === 'qwen' || p === 'dashscope') {
    return ['qwen-turbo', 'qwen-plus', 'qwen-max', 'qwen-long', 'qwen2.5-7b', 'qwen2.5-14b'];
  }
  if (p === 'openai') return ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'];
  if (p === 'anthropic') return ['claude-3-opus', 'claude-3-sonnet', 'claude-3-haiku'];
  return [];
});

function onProviderChange() {
  const provider = (formData.value.model?.provider || '').toString().toLowerCase();
  const current = (formData.value.model?.model || '').toLowerCase();
  if (
    (provider === 'qwen' || provider === 'dashscope') &&
    (!current || current.startsWith('gpt') || current.startsWith('claude'))
  ) {
    formData.value.model!.model = 'qwen-plus';
  } else if (provider === 'openai' && (!current || current.startsWith('qwen') || current.startsWith('claude'))) {
    formData.value.model!.model = 'gpt-4o';
  } else if (provider === 'anthropic' && (!current || current.startsWith('qwen') || current.startsWith('gpt'))) {
    formData.value.model!.model = 'claude-3-sonnet';
  }
}

// Skills
const availableSkills = computed(() => {
  const selectedIds = new Set(formData.value.skills?.map((s) => s.id) || []);
  return skillStore.discoveredSkills.filter((s) => !selectedIds.has(s.id));
});

const selectedSkills = computed<SkillReference[]>({
  get() {
    return (formData.value.skills || []).map((s) => ({
      id: s.id,
      name: s.name,
      enabled: s.enabled,
      priority: s.priority ?? 1,
    }));
  },
  set(list) {
    formData.value.skills = list;
  },
});

function getSkillName(id: string): string {
  return skillStore.discoveredSkills.find((s) => s.id === id)?.name || id;
}

function toggleSkill(skill: { id: string; name: string }) {
  const existing = formData.value.skills?.find((s) => s.id === skill.id);
  if (existing) {
    formData.value.skills = (formData.value.skills || []).filter((s) => s.id !== skill.id);
    rePrioritizeSkills();
  } else {
    const newRef: SkillReference = {
      id: skill.id,
      name: skill.name,
      enabled: true,
      priority: (formData.value.skills?.length || 0) + 1,
    };
    formData.value.skills = [...(formData.value.skills || []), newRef];
  }
}

function toggleSkillById(id: string) {
  formData.value.skills = (formData.value.skills || []).filter((s) => s.id !== id);
  rePrioritizeSkills();
}

function rePrioritizeSkills() {
  (formData.value.skills || []).forEach((s, i) => (s.priority = i + 1));
}

function onSkillDragStart(idx: number) {
  draggingIdx.value = idx;
}
function onSkillDrop(idx: number) {
  if (draggingIdx.value === null || draggingIdx.value === idx) return;
  const list = [...(formData.value.skills || [])];
  const [item] = list.splice(draggingIdx.value, 1);
  list.splice(idx, 0, item);
  formData.value.skills = list;
  rePrioritizeSkills();
}
function onSkillDragEnd() {
  draggingIdx.value = null;
}

// 约束
function addConstraint() {
  constraintsText.value = [...constraintsText.value, ''];
}
function removeConstraint(i: number) {
  constraintsText.value.splice(i, 1);
}

// MCP 服务器
function addMCPServer() {
  const newServer: MCPServerConfig & { argsJson?: string } = {
    id: `mcp-${Date.now()}`,
    name: '新 MCP 服务器',
    transport: 'stdio',
    command: '',
    args: [],
    enabled: true,
    argsJson: '[]',
  };
  formData.value.mcpServers = [...(formData.value.mcpServers || []), newServer as any];
}

function removeMCPServer(idx: number) {
  formData.value.mcpServers = (formData.value.mcpServers || []).filter((_, i) => i !== idx);
}

function parseArgs(server: any) {
  try {
    const parsed = JSON.parse(server.argsJson || '[]');
    server.args = Array.isArray(parsed) ? parsed : [];
  } catch {
    // 保持原值
  }
}

function transportIcon(t: string) {
  if (t === 'stdio') return '⚙️';
  if (t === 'sse') return '🌐';
  if (t === 'websocket') return '🔗';
  return '📦';
}

// JSON 预览
const previewJson = computed(() => JSON.stringify(buildSpecForSave(), null, 2));

function buildSpecForSave(): Partial<AgentSpec> {
  const raw = formData.value as any;
  // 清理 MCP argsJson 临时字段
  const mcpServers = (raw.mcpServers || []).map((s: any) => {
    const { argsJson, ...rest } = s;
    return rest;
  });
  return {
    ...raw,
    behavior: {
      ...raw.behavior,
      constraints: constraintsText.value.filter((c) => c.trim().length > 0),
    },
    mcpServers,
  };
}

function buildSpecForSaveStrict(): AgentSpec {
  return buildSpecForSave() as AgentSpec;
}

// 验证（仅在必要时更新，避免递归）
let validating = false;
let validateTimer: ReturnType<typeof setTimeout> | null = null;
function validateCurrentForm() {
  if (validating) return validationResult.value;
  validating = true;
  try {
    validationResult.value = specStore.validateSpec(buildSpecForSaveStrict());
  } finally {
    validating = false;
  }
  return validationResult.value;
}

// 监听关键字段触发验证（使用 nextTick + 防抖，避免递归）
watch(
  [currentEditingId, isCreating, () => formData.value.name, () => formData.value.model?.provider, () => formData.value.model?.model],
  () => {
    if (!isCreating.value && !currentEditingId.value) return;
    if (validateTimer) clearTimeout(validateTimer);
    validateTimer = setTimeout(() => {
      validateCurrentForm();
    }, 200);
  }
);

// 保存 / 取消
function resetForm() {
  const d = defaultFormData();
  formData.value.id = d.id;
  formData.value.name = d.name;
  formData.value.version = d.version;
  formData.value.description = d.description;
  formData.value.model = { ...d.model };
  // 下面这行会触发 watch2，用 token 标记为"初始化方向"，跳过写回
  constraintsSyncToken.value++;
  formData.value.behavior = { ...d.behavior, constraints: [...(d.behavior?.constraints || [])] };
  formData.value.skills = [];
  formData.value.tools = [];
  formData.value.mcpServers = [];
  constraintsText.value = [...(d.behavior?.constraints || [])];
  // 用默认 formData 初始化 JSON 缓冲区，避免 JSON 编辑空白
  jsonEditBuffer.value = JSON.stringify(buildSpecForSaveSafe(), null, 2);
  jsonEditMode.value = 'view';
  validationResult.value = null;
  activeTab.value = 'basic';
}

// 生成当前 formData 的可序列化副本（用于 JSON 预览/初始化）
function buildSpecForSaveSafe() {
  const raw = formData.value as any;
  const mcpServers = (raw.mcpServers || []).map((s: any) => {
    const { argsJson, ...rest } = s;
    return rest;
  });
  return {
    ...raw,
    behavior: {
      ...raw.behavior,
      constraints: constraintsText.value.filter((c) => c && c.trim().length > 0),
    },
    mcpServers,
  };
}

function startCreate() {
  isCreating.value = true;
  currentEditingId.value = null;
  resetForm();
}

async function startEdit(id: string) {
  const spec = specStore.specs.find((s) => s.id === id);
  if (!spec) return;

  // 先切换状态（此时 formData 还是旧的默认值，不会触发 deep watch 递归）
  isCreating.value = false;
  currentEditingId.value = id;

  // 用 nextTick 错开响应式更新时序，避免"写 formData → 触发 watch → 又写"的循环
  await nextTick();

  const cloned = JSON.parse(JSON.stringify(spec));

  // patch 现有对象的字段（不替换 ref），减少响应式触发
  formData.value.id = cloned.id;
  formData.value.name = cloned.name;
  formData.value.version = cloned.version;
  formData.value.description = cloned.description;
  formData.value.model = { ...cloned.model };

  // patch behavior 前用 token 锁住同步，防止 watch2 反向写回
  constraintsSyncToken.value++;
  formData.value.behavior = {
    ...cloned.behavior,
    constraints: [...(cloned.behavior?.constraints || [])],
  };
  formData.value.skills = cloned.skills ? [...cloned.skills] : [];
  formData.value.tools = cloned.tools ? [...cloned.tools] : [];
  formData.value.mcpServers = (cloned.mcpServers || []).map((s: any) => ({
    ...s,
    argsJson: JSON.stringify(s.args || []),
  }));

  constraintsText.value = [...(cloned.behavior?.constraints || [])];

  // 同步初始化 JSON 缓冲区，避免 JSON 编辑空白
  jsonEditBuffer.value = JSON.stringify(buildSpecForSaveSafe(), null, 2);
  jsonEditMode.value = 'view';

  validationResult.value = null;
  activeTab.value = 'basic';

  // 最后手动触发一次验证
  nextTick(() => validateCurrentForm());
}

function cancelEditing() {
  if (!confirm('确定放弃编辑吗？未保存的修改将丢失。')) return;
  isCreating.value = false;
  currentEditingId.value = null;
  resetForm();
}

async function saveSpec() {
  const result = validateCurrentForm();
  if (!result.isValid) {
    alert('请先修复验证错误后再保存（查看"预览 / JSON"标签页）');
    activeTab.value = 'preview';
    return;
  }

  const payload = buildSpecForSave();
  try {
    if (isCreating.value) {
      await specStore.createSpec(payload as any);
      alert('🎉 创建成功！');
    } else if (currentEditingId.value) {
      await specStore.updateSpec(currentEditingId.value, payload);
      alert('🎉 保存成功！');
    }
    isCreating.value = false;
    currentEditingId.value = null;
    resetForm();
    await specStore.fetchSpecs();
  } catch (error) {
    console.error('保存失败:', error);
    alert('保存失败：' + (error instanceof Error ? error.message : String(error)));
  }
}

async function refreshSpecs() {
  await specStore.fetchSpecs();
}

function testSpec(id: string) {
  router.push(`/chat?spec=${id}`);
}

function previewSpec(spec: AgentSpec) {
  previewModalSpec.value = spec;
}

async function duplicateSpec(spec: AgentSpec) {
  const newSpec: AgentSpec = JSON.parse(JSON.stringify(spec));
  newSpec.id = `${spec.id}-copy-${Date.now().toString().slice(-4)}`;
  newSpec.name = `${spec.name} (副本)`;
  try {
    await specStore.createSpec(newSpec as any);
    await specStore.fetchSpecs();
  } catch (err) {
    alert('复制失败：' + (err instanceof Error ? err.message : String(err)));
  }
}

async function deleteSpec(id: string) {
  if (!confirm(`确定删除 Spec "${id}" 吗？此操作不可恢复。`)) return;
  await specStore.deleteSpec(id);
  if (currentEditingId.value === id) cancelEditing();
}

// JSON 导入/导出
function copyJson() {
  navigator.clipboard?.writeText(previewJson.value).then(
    () => alert('已复制到剪贴板'),
    () => alert('复制失败')
  );
}
function downloadJson() {
  const blob = new Blob([previewJson.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${formData.value.id || 'spec'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
function importJson(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const raw = reader.result as string;
    const direct = parseJsonWithLocator(raw);
    let value: any;
    if (direct.ok) {
      value = direct.value;
    } else {
      // 自动清理尾逗号再试一次
      const stripped = stripTrailingCommas(raw);
      const retry = parseJsonWithLocator(stripped);
      if (!retry.ok) {
        alert('❌ JSON 文件解析失败：\n\n' + direct.message);
        return;
      }
      value = retry.value;
    }

    try {
      constraintsSyncToken.value++;
      formData.value = { ...defaultFormData(), ...value } as any;
      constraintsText.value = [...(value.behavior?.constraints || [])];
      isCreating.value = !value.id;
      currentEditingId.value = value.id || null;
      activeTab.value = 'preview';
      validateCurrentForm();
      alert('✅ 导入成功');
    } catch (err) {
      alert('JSON 应用失败：' + (err instanceof Error ? err.message : String(err)));
    }
  };
  reader.readAsText(file);
  e.target.value = '';
}
/**
 * 自动清理 JSON 中的尾逗号（trailing comma）
 *  JSON 规范不允许在对象/数组最后一个元素后加逗号，但从 JS/TS 代码复制过来时很常见
 *  此函数通过删除 "},"、"]," 中的逗号来修复
 */
function stripTrailingCommas(json: string): string {
  return json.replace(/,\s*([}\]])/g, '$1');
}

/**
 * 尝试解析 JSON，失败时返回含列号的错误信息
 */
function parseJsonWithLocator(json: string): { ok: true; value: any } | { ok: false; message: string } {
  try {
    return { ok: true, value: JSON.parse(json) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 尝试提取 error 中的 position 信息（Chrome 等浏览器会提供）
    const posMatch = msg.match(/position\s+(\d+)/i);
    let detail = msg;
    if (posMatch) {
      const pos = parseInt(posMatch[1], 10);
      const before = json.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      // 截取错误位置附近的片段
      const snippetStart = Math.max(0, pos - 20);
      const snippetEnd = Math.min(json.length, pos + 20);
      const snippet = json.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ');
      detail = `${msg}\n位置：第 ${line} 行 / 第 ${col} 列\n附近片段：...${snippet}...`;
    }
    return { ok: false, message: detail };
  }
}

/**
 * 尝试把 jsonEditBuffer 解析为对象（自动清理尾逗号）
 */
function tryParseBuffer(): { ok: true; value: any } | { ok: false; message: string } {
  const raw = jsonEditBuffer.value;
  const direct = parseJsonWithLocator(raw);
  if (direct.ok) return direct;
  const stripped = stripTrailingCommas(raw);
  if (stripped !== raw) {
    const retry = parseJsonWithLocator(stripped);
    if (retry.ok) {
      // 自动回写清理后的版本
      jsonEditBuffer.value = stripped;
      return retry;
    }
  }
  return direct;
}

/**
 * 格式化 JSON：解析后用 2 空格缩进重新序列化
 */
function formatJsonBuffer() {
  const result = tryParseBuffer();
  if (!result.ok) {
    alert('❌ 无法格式化：\n\n' + result.message);
    return;
  }
  jsonEditBuffer.value = JSON.stringify(result.value, null, 2);
}

/**
 * 压缩 JSON 为单行（删除所有空白）
 */
function minifyJsonBuffer() {
  const result = tryParseBuffer();
  if (!result.ok) {
    alert('❌ 无法压缩：\n\n' + result.message);
    return;
  }
  jsonEditBuffer.value = JSON.stringify(result.value);
}

/**
 * 快捷键支持：
 *  - Tab / Shift+Tab：缩进/反缩进当前行
 *  - Enter：智能缩进（在 {、[、: 后自动多一级缩进）
 *  - Ctrl/Cmd + Shift + F：格式化
 *  - Ctrl/Cmd + Enter：应用修改
 */
function onJsonEditorKeydown(e: KeyboardEvent) {
  const ta = e.target as HTMLTextAreaElement;
  if (!ta) return;

  // Ctrl/Cmd + Shift + F → 格式化
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
    e.preventDefault();
    formatJsonBuffer();
    return;
  }

  // Ctrl/Cmd + Enter → 应用修改
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    applyJsonEdit();
    return;
  }

  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const value = jsonEditBuffer.value;

  // 选区跨行时：Tab / Shift+Tab 批量缩进
  if (start !== end && (e.key === 'Tab' || (e.key === 'Enter' && e.shiftKey))) {
    // 仅 Tab 做批量缩进；Shift+Tab 做反向
    if (e.key === 'Tab') {
      e.preventDefault();
      const indentUnit = '  ';
      // 扩展选区到行首/行尾
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = value.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const selected = value.slice(lineStart, lineEnd);
      const modified = e.shiftKey
        ? selected.replace(new RegExp(`^${indentUnit}`, 'gm'), '')
        : selected.replace(/^/gm, indentUnit);
      jsonEditBuffer.value = value.slice(0, lineStart) + modified + value.slice(lineEnd);
      requestAnimationFrame(() => {
        ta.selectionStart = lineStart;
        ta.selectionEnd = lineStart + modified.length;
      });
      return;
    }
  }

  // Tab：在光标位置插入两个空格
  if (e.key === 'Tab') {
    e.preventDefault();
    jsonEditBuffer.value = value.slice(0, start) + '  ' + value.slice(end);
    requestAnimationFrame(() => {
      ta.selectionStart = ta.selectionEnd = start + 2;
    });
    return;
  }

  // Enter：智能缩进
  if (e.key === 'Enter') {
    e.preventDefault();
    // 计算当前行的缩进
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const currentLine = value.slice(lineStart, start);
    const match = currentLine.match(/^[ \t]*/);
    const currentIndent = match ? match[0] : '';
    const indentUnit = '  ';

    let nextIndent = currentIndent;
    const trimmedRight = value.slice(lineStart, start).replace(/\s+$/, '');
    const lastChar = trimmedRight.slice(-1);

    if (lastChar === '{' || lastChar === '[') {
      nextIndent = currentIndent + indentUnit;
    }

    // 若当前行结尾是 : 或 , 也多一级缩进
    if (lastChar === ':' || lastChar === ',') {
      nextIndent = currentIndent + indentUnit;
    }

    // 如果光标在 } 或 ] 之前，把该闭合符的缩进对齐到当前层级
    const rest = value.slice(end);
    const firstRest = rest.match(/^[ \t]*[}\]]/);
    let insert = '\n' + nextIndent;
    if (firstRest) {
      const after = firstRest[0].replace(/^[ \t]*/, '');
      insert = '\n' + nextIndent + '\n' + currentIndent + after;
      jsonEditBuffer.value = value.slice(0, start) + insert + rest.slice(firstRest[0].length);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 1 + nextIndent.length;
      });
      return;
    }

    jsonEditBuffer.value = value.slice(0, start) + insert + rest;
    requestAnimationFrame(() => {
      ta.selectionStart = ta.selectionEnd = start + insert.length;
    });
    return;
  }
}

/**
 * 粘贴时自动清理多余空白（若粘贴内容是 JSON，自动格式化）
 */
function onJsonEditorPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text') ?? '';
  const trimmed = text.trim();
  // 只有看起来像 JSON 的才自动格式化，避免干扰普通粘贴
  const looksLikeJson =
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'));

  if (looksLikeJson) {
    e.preventDefault();
    const parsed = parseJsonWithLocator(stripTrailingCommas(trimmed));
    if (parsed.ok) {
      const formatted = JSON.stringify(parsed.value, null, 2);
      const ta = e.target as HTMLTextAreaElement;
      const start = ta.selectionStart ?? jsonEditBuffer.value.length;
      const end = ta.selectionEnd ?? jsonEditBuffer.value.length;
      jsonEditBuffer.value =
        jsonEditBuffer.value.slice(0, start) + formatted + jsonEditBuffer.value.slice(end);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + formatted.length;
      });
    } else {
      // 解析不了就原样粘贴
      jsonEditBuffer.value =
        jsonEditBuffer.value.slice(0, start) + trimmed + jsonEditBuffer.value.slice(end);
    }
  }
}

function applyJsonEdit() {
  const raw = jsonEditBuffer.value;

  // 1) 先尝试直接解析
  const direct = parseJsonWithLocator(raw);
  if (!direct.ok) {
    // 2) 自动清理尾逗号再试一次
    const stripped = stripTrailingCommas(raw);
    if (stripped !== raw) {
      const retry = parseJsonWithLocator(stripped);
      if (retry.ok) {
        // 清理成功，把修复后的版本回写到编辑区
        jsonEditBuffer.value = stripped;
        try {
          constraintsSyncToken.value++;
          formData.value = { ...defaultFormData(), ...retry.value } as any;
          constraintsText.value = [...(retry.value.behavior?.constraints || [])];
          jsonEditBuffer.value = JSON.stringify(buildSpecForSaveSafe(), null, 2);
          validateCurrentForm();
          alert('✅ 已自动修复尾逗号并应用修改');
          return;
        } catch (e) {
          alert('JSON 应用失败：' + (e instanceof Error ? e.message : String(e)));
          return;
        }
      }
    }

    // 3) 真的解析不了，给出详细错误
    alert('❌ JSON 解析失败：\n\n' + direct.message);
    return;
  }

  // 正常流程
  try {
    constraintsSyncToken.value++;
    formData.value = { ...defaultFormData(), ...direct.value } as any;
    constraintsText.value = [...(direct.value.behavior?.constraints || [])];
    jsonEditBuffer.value = JSON.stringify(buildSpecForSaveSafe(), null, 2);
    validateCurrentForm();
  } catch (err) {
    alert('JSON 应用失败：' + (err instanceof Error ? err.message : String(err)));
  }
}

onMounted(async () => {
  await specStore.fetchSpecs();
  await skillStore.fetchDiscoveredSkills();
  // 页面加载后初始化 JSON 缓冲区，避免 JSON 编辑空白
  jsonEditBuffer.value = JSON.stringify(buildSpecForSaveSafe(), null, 2);
});
</script>

<style scoped>
.spec-manager {
  padding: 24px 28px;
  max-width: 1280px;
  margin: 0 auto;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  flex-wrap: wrap;
  gap: 12px;
}
.header h1 {
  margin: 0;
  font-size: 26px;
  color: #2d3748;
}
.subtitle {
  margin: 4px 0 0;
  color: #718096;
  font-size: 13px;
}
.actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.editing-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  background: linear-gradient(90deg, #e6f4ff, #f0e6ff);
  border: 1px solid #bee3f8;
  border-radius: 8px;
  padding: 10px 14px;
  margin-bottom: 16px;
  color: #2c5282;
}
.editing-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
}

.btn {
  padding: 8px 16px;
  border: 1px solid #e2e8f0;
  background: white;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  transition: all 0.15s;
  color: #2d3748;
}
.btn:hover:not(:disabled) {
  background: #f7fafc;
  border-color: #cbd5e0;
}
.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.btn-primary {
  background: linear-gradient(135deg, #667eea, #764ba2);
  color: white;
  border-color: transparent;
}
.btn-primary:hover:not(:disabled) {
  filter: brightness(1.05);
  box-shadow: 0 4px 10px rgba(102, 126, 234, 0.35);
}
.btn-secondary {
  background: #edf2f7;
  color: #2d3748;
}
.btn-success {
  background: #48bb78;
  color: white;
  border-color: transparent;
}
.btn-danger {
  background: #f56565;
  color: white;
  border-color: transparent;
}
.btn-cancel {
  background: #a0aec0;
  color: white;
  border-color: transparent;
}
.btn-small {
  padding: 4px 10px;
  font-size: 12px;
}
.btn-sm {
  padding: 4px 10px;
  font-size: 12px;
}

.spec-picker {
  margin-top: 12px;
}
.loading,
.empty-state {
  text-align: center;
  padding: 60px 20px;
  color: #718096;
}
.spec-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
}
.spec-card {
  background: white;
  border: 2px solid #e2e8f0;
  border-radius: 10px;
  padding: 18px;
  cursor: pointer;
  transition: all 0.2s;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.04);
}
.spec-card:hover {
  border-color: #667eea;
  transform: translateY(-2px);
  box-shadow: 0 6px 14px rgba(102, 126, 234, 0.15);
}
.spec-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.spec-header h3 {
  margin: 0;
  font-size: 17px;
  color: #2d3748;
}
.version {
  background: #e6f4ff;
  color: #2b6cb0;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
}
.description {
  color: #718096;
  font-size: 13px;
  margin: 8px 0;
  min-height: 36px;
}
.spec-meta {
  display: flex;
  gap: 10px;
  margin: 10px 0;
  font-size: 12px;
  color: #4a5568;
  flex-wrap: wrap;
}
.spec-meta span {
  background: #f7fafc;
  padding: 3px 8px;
  border-radius: 4px;
}
.spec-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 2px solid #e2e8f0;
  margin: 20px 0 0;
  overflow-x: auto;
}
.tab {
  background: none;
  border: none;
  padding: 10px 16px;
  cursor: pointer;
  font-size: 14px;
  color: #4a5568;
  border-bottom: 3px solid transparent;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  transition: all 0.15s;
}
.tab:hover {
  color: #667eea;
}
.tab.active {
  color: #667eea;
  border-bottom-color: #667eea;
  font-weight: 600;
}
.tab-icon {
  font-size: 16px;
}
.tab-badge {
  background: #ed64a6;
  color: white;
  padding: 1px 6px;
  border-radius: 10px;
  font-size: 11px;
}

.tab-content {
  padding: 24px 4px;
  animation: fadein 0.25s ease;
}
@keyframes fadein {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
.tab-title {
  margin: 0 0 4px;
  font-size: 20px;
  color: #2d3748;
}
.tab-desc {
  margin: 0 0 20px;
  color: #718096;
  font-size: 13px;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-group.full-width {
  grid-column: 1 / -1;
}
.form-group label {
  font-size: 13px;
  font-weight: 600;
  color: #4a5568;
}
.form-group input,
.form-group textarea,
.form-group select {
  padding: 9px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  font-size: 14px;
  font-family: inherit;
  background: white;
  color: #2d3748;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.form-group input:focus,
.form-group textarea:focus,
.form-group select:focus {
  outline: none;
  border-color: #667eea;
  box-shadow: 0 0 0 3px rgba(102, 126, 234, 0.15);
}
.form-group input:disabled {
  background: #f7fafc;
  color: #a0aec0;
}
.form-group textarea {
  resize: vertical;
  line-height: 1.5;
}
.range-val {
  color: #667eea;
  font-weight: 600;
  margin-left: 4px;
}
.req {
  color: #e53e3e;
}
.hint {
  font-size: 12px;
  color: #a0aec0;
}
.empty-hint {
  color: #a0aec0;
  font-size: 13px;
  padding: 10px;
  text-align: center;
  background: #f7fafc;
  border-radius: 6px;
  border: 1px dashed #e2e8f0;
}

.model-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.model-input-row input {
  flex: 1;
}
.quick-select {
  max-width: 140px;
}

.constraint-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.chip-input {
  display: flex;
  gap: 6px;
  align-items: center;
}
.chip-input input {
  flex: 1;
}
.chip-remove {
  background: #fed7d7;
  color: #c53030;
  border: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: pointer;
  font-size: 14px;
}

.skill-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
}
.skill-column h3 {
  margin: 0 0 10px;
  font-size: 14px;
  color: #2d3748;
}
.skill-column h3 small {
  color: #a0aec0;
  font-weight: normal;
  font-size: 11px;
}
.skill-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  margin-bottom: 6px;
  background: white;
  cursor: pointer;
  transition: all 0.15s;
  user-select: none;
}
.skill-chip.available:hover {
  border-color: #48bb78;
  background: #f0fff4;
}
.skill-chip.selected {
  border-color: #667eea;
  background: #ebf4ff;
  cursor: grab;
}
.skill-chip.dragging {
  opacity: 0.5;
}
.skill-name {
  font-weight: 600;
  color: #2d3748;
}
.skill-desc {
  flex: 1;
  font-size: 12px;
  color: #718096;
  margin-left: 6px;
}
.skill-arrow {
  color: #48bb78;
  font-weight: bold;
}
.skill-arrow.remove {
  color: #e53e3e;
}
.skill-prio {
  background: #667eea;
  color: white;
  padding: 1px 6px;
  border-radius: 8px;
  font-size: 10px;
  font-weight: 600;
}
.drag-handle {
  color: #a0aec0;
  cursor: grab;
  font-weight: bold;
}

.mcp-card {
  background: #f7fafc;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  margin: 12px 0;
  padding: 12px;
}
.mcp-header {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.mcp-icon {
  font-size: 20px;
}
.mcp-id {
  width: 160px !important;
}
.mcp-name {
  width: 180px !important;
}
.mcp-body {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #e2e8f0;
}
.switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #4a5568;
  cursor: pointer;
}

.preview-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  flex-wrap: wrap;
  gap: 10px;
}
.segmented {
  display: inline-flex;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  overflow: hidden;
}
.segmented button {
  background: white;
  border: none;
  padding: 6px 14px;
  cursor: pointer;
  font-size: 13px;
  color: #4a5568;
}
.segmented button.active {
  background: #667eea;
  color: white;
}
.file-label {
  cursor: pointer;
}

.json-preview,
.json-editor {
  background: #1a202c;
  color: #e2e8f0;
  border-radius: 8px;
  padding: 16px;
  font-family: 'Menlo', 'Monaco', 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.6;
  overflow: auto;
  white-space: pre-wrap;
  max-height: 480px;
}
.json-editor {
  width: 100%;
  min-height: 480px;
  color: #e2e8f0;
  border: 1px solid #2d3748;
}

.validation-result {
  margin-top: 16px;
  padding: 14px;
  background: #f7fafc;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}
.validation-result h4 {
  margin: 0 0 8px;
  color: #2d3748;
}
.validation-result .error {
  color: #e53e3e;
  padding: 3px 0;
  font-size: 13px;
}
.validation-result .warning {
  color: #dd6b20;
  padding: 3px 0;
  font-size: 13px;
}
.validation-result .success {
  color: #38a169;
  font-weight: 600;
}

.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}
.modal {
  background: white;
  border-radius: 10px;
  width: 90%;
  max-width: 800px;
  max-height: 90vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid #e2e8f0;
}
.modal-header h2 {
  margin: 0;
  font-size: 18px;
  color: #333;
}
.close-btn {
  background: none;
  border: none;
  font-size: 28px;
  cursor: pointer;
  color: #718096;
}
.modal-body {
  padding: 20px;
  overflow: auto;
}

@media (max-width: 768px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
  .skill-columns {
    grid-template-columns: 1fr;
  }
  .header {
    flex-direction: column;
  }
}
</style>
