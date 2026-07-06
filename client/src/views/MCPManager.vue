<template>
  <div class="mcp-manager">
    <div class="header">
      <h1>🔌 MCP Servers 管理器</h1>
      <div class="actions">
        <button @click="showCreateModal = true" class="btn btn-primary">
          ➕ 新建 Server
        </button>
        <button @click="refreshServers" class="btn btn-secondary">
          🔄 刷新
        </button>
      </div>
    </div>

    <!-- 统计信息 -->
    <div class="stats">
      <span class="stat-item">总计: <strong>{{ mcpStore.servers.length }}</strong></span>
      <span class="stat-item">已连接: <strong>{{ mcpStore.connectedServers.length }}</strong></span>
      <span class="stat-item">可用工具: <strong>{{ mcpStore.totalTools }}</strong></span>
    </div>

    <!-- Servers 列表 -->
    <div v-if="mcpStore.loading" class="loading">
      <p>加载中...</p>
    </div>

    <div v-else-if="mcpStore.servers.length === 0" class="empty-state">
      <div class="empty-icon">🔌</div>
      <h3>还没有配置 MCP Servers</h3>
      <p>MCP (Model Context Protocol) 允许 Agent 与外部工具和服务集成</p>
      <button @click="showCreateModal = true" class="btn btn-primary">
        创建第一个 Server
      </button>
    </div>

    <div v-else class="server-list">
      <div 
        v-for="server in mcpStore.servers" 
        :key="server.id"
        class="server-card"
        :class="getServerStatusClass(server.id)"
      >
        <div class="server-header">
          <div class="server-title-section">
            <h3>{{ server.name }}</h3>
            <span class="transport-badge">{{ server.transport }}</span>
          </div>
          <div
            class="status-indicator"
            :class="getConnectionStatus(server.id)"
            :title="buildStatusTooltip(server.id)"
          >
            <span class="status-dot"></span>
            {{ getConnectionStatusLabel(server.id) }}
          </div>
        </div>

        <p class="description">{{ server.description || '暂无描述' }}</p>

        <div class="server-config">
          <div v-if="server.transport === 'stdio'" class="config-item">
            <strong>命令:</strong>
            <code>{{ server.command }}</code>
          </div>
          <div v-if="server.url" class="config-item">
            <strong>URL:</strong>
            <code>{{ server.url }}</code>
          </div>
          <div v-if="server.timeout" class="config-item">
            <strong>超时:</strong>
            <span>{{ server.timeout }}ms</span>
          </div>
        </div>

        <div class="server-capabilities" v-if="hasCapabilities(server.id)">
          <strong>能力:</strong>
          <div class="capabilities-list">
            <span v-if="hasToolCapability(server.id)" class="capability-badge tools">
              🛠️ Tools
            </span>
            <span v-if="hasResourceCapability(server.id)" class="capability-badge resources">
              📄 Resources
            </span>
            <span v-if="hasPromptCapability(server.id)" class="capability-badge prompts">
              💬 Prompts
            </span>
          </div>
        </div>

        <div class="server-actions">
          <button 
            v-if="!isConnected(server.id)"
            @click="connectToServer(server)" 
            class="btn btn-small btn-success"
            :disabled="isConnecting(server.id)"
          >
            {{ isConnecting(server.id) ? '⏳ 连接中...' : '🔗 连接' }}
          </button>
          <button 
            v-else
            @click="disconnectFromServer(server.id)" 
            class="btn btn-small btn-warning"
          >
            ⏹️ 断开
          </button>
          <button @click="viewServerDetails(server.id)" class="btn btn-small btn-success">
            👁️ 详情
          </button>
          <button @click="editServer(server.id)" class="btn btn-small btn-warning">
            ✏️ 编辑
          </button>
          <button @click="deleteServer(server.id)" class="btn btn-small btn-danger">
            🗑️ 删除
          </button>
        </div>
      </div>
    </div>

    <!-- 创建/编辑 Modal -->
    <div v-if="showCreateModal || showEditModal" class="modal-overlay" @click="closeModal">
      <div class="modal modal-large" @click.stop>
        <div class="modal-header">
          <h2>{{ showCreateModal ? '新建 MCP Server' : '编辑 MCP Server' }}</h2>
          <button @click="closeModal" class="close-btn">×</button>
        </div>
        
        <div class="modal-body">
          <form @submit.prevent="saveServer">
            <!-- 基本信息 -->
            <fieldset>
              <legend>基本信息</legend>
              <div class="form-row">
                <div class="form-group">
                  <label>ID *</label>
                  <input 
                    v-model="formData.id" 
                    type="text" 
                    required
                    :disabled="showEditModal"
                    placeholder="my-mcp-server"
                  />
                </div>
                <div class="form-group">
                  <label>名称 *</label>
                  <input 
                    v-model="formData.name" 
                    type="text" 
                    required
                    placeholder="My MCP Server"
                  />
                </div>
              </div>

              <div class="form-group">
                <label>描述</label>
                <textarea 
                  v-model="formData.description" 
                  rows="2"
                  placeholder="描述这个MCP Server的功能..."
                ></textarea>
              </div>
            </fieldset>

            <!-- 传输配置 -->
            <fieldset>
              <legend>传输配置</legend>
              <div class="form-group">
                <label>传输协议 *</label>
                <select v-model="formData.transport" required @change="onTransportChange">
                  <option value="stdio">Stdio (本地进程)</option>
                  <option value="sse">SSE (Server-Sent Events)</option>
                  <option value="websocket">WebSocket</option>
                </select>
                <small class="hint">
                  Stdio: 启动本地进程 | SSE/WebSocket: 连接到远程服务器
                </small>
              </div>

              <!-- Stdio 配置 -->
              <template v-if="formData.transport === 'stdio'">
                <div class="form-group">
                  <label>启动命令 *</label>
                  <input 
                    v-model="formData.command" 
                    type="text" 
                    required
                    placeholder="node /path/to/server.js"
                  />
                </div>
                <div class="form-group">
                  <label>命令参数（每行一个）</label>
                  <textarea 
                    v-model="argsText" 
                    rows="3"
                    placeholder="--port 3000&#10;--verbose"
                  ></textarea>
                </div>
              </template>

              <!-- SSE/WebSocket 配置 -->
              <template v-else>
                <div class="form-group">
                  <label>服务器 URL *</label>
                  <input 
                    v-model="formData.url" 
                    type="url" 
                    required
                    placeholder="http://localhost:8080/sse"
                  />
                </div>
              </template>

              <div class="form-group">
                <label>超时时间 (毫秒)</label>
                <input 
                  v-model.number="formData.timeout" 
                  type="number" 
                  placeholder="5000"
                />
              </div>
            </fieldset>

            <!-- 环境变量 -->
            <fieldset>
              <legend>环境变量（可选）</legend>
              <div class="env-vars">
                <div 
                  v-for="(value, key, index) in formData.env" 
                  :key="index"
                  class="env-var-row"
                >
                  <input 
                    v-model="formData.env[key]" 
                    type="text" 
                    :placeholder="'Value for ' + key"
                  />
                  <button 
                    type="button" 
                    @click="removeEnvVar(key)"
                    class="btn-remove"
                  >
                    ×
                  </button>
                </div>
                <div class="env-var-row">
                  <input 
                    v-model="newEnvKey" 
                    type="text" 
                    placeholder="KEY_NAME"
                  />
                  <input 
                    v-model="newEnvValue" 
                    type="text" 
                    placeholder="value"
                  />
                  <button 
                    type="button" 
                    @click="addEnvVar"
                    class="btn-add"
                  >
                    +
                  </button>
                </div>
              </div>
            </fieldset>

            <!-- HTTP Headers (SSE/WebSocket) -->
            <fieldset v-if="formData.transport !== 'stdio'">
              <legend>HTTP Headers（可选）</legend>
              <div class="env-vars">
                <div 
                  v-for="(value, key, index) in formData.headers" 
                  :key="index"
                  class="env-var-row"
                >
                  <input 
                    v-model="formData.headers[key]" 
                    type="text" 
                    :placeholder="'Value for ' + key"
                  />
                  <button 
                    type="button" 
                    @click="removeHeader(key)"
                    class="btn-remove"
                  >
                    ×
                  </button>
                </div>
                <div class="env-var-row">
                  <input 
                    v-model="newHeaderKey" 
                    type="text" 
                    placeholder="Header-Name"
                  />
                  <input 
                    v-model="newHeaderValue" 
                    type="text" 
                    placeholder="value"
                  />
                  <button 
                    type="button" 
                    @click="addHeader"
                    class="btn-add"
                  >
                    +
                  </button>
                </div>
              </div>
            </fieldset>

            <div class="modal-footer">
              <button type="button" @click="closeModal" class="btn btn-cancel">
                取消
              </button>
              <button type="submit" class="btn btn-primary">
                💾 保存
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>

    <!-- 详情 Modal -->
    <div v-if="showDetailModal && selectedServerId" class="modal-overlay" @click="closeDetailModal">
      <div class="modal modal-xlarge" @click.stop>
        <div class="modal-header">
          <h2>{{ getServerName(selectedServerId) }} - 详细信息</h2>
          <button @click="closeDetailModal" class="close-btn">×</button>
        </div>
        
        <div class="modal-body">
          <div class="detail-tabs">
            <button 
              :class="{ active: activeTab === 'tools' }"
              @click="activeTab = 'tools'"
              class="tab-btn"
            >
              🛠️ Tools ({{ getServerTools(selectedServerId).length }})
            </button>
            <button 
              :class="{ active: activeTab === 'resources' }"
              @click="activeTab = 'resources'"
              class="tab-btn"
            >
              📄 Resources ({{ getServerResources(selectedServerId).length }})
            </button>
            <button 
              :class="{ active: activeTab === 'prompts' }"
              @click="activeTab = 'prompts'"
              class="tab-btn"
            >
              💬 Prompts ({{ getServerPrompts(selectedServerId).length }})
            </button>
          </div>

          <div class="tab-content">
            <!-- Tools Tab -->
            <div v-if="activeTab === 'tools'" class="tools-list">
              <div v-if="getServerTools(selectedServerId).length === 0" class="empty-tab">
                <p>此服务器没有可用的 Tools</p>
              </div>
              <div 
                v-for="tool in getServerTools(selectedServerId)" 
                :key="tool.name"
                class="tool-item"
              >
                <h4>{{ tool.name }}</h4>
                <p>{{ tool.description }}</p>
                <details>
                  <summary>输入 Schema</summary>
                  <pre>{{ JSON.stringify(tool.inputSchema, null, 2) }}</pre>
                </details>
              </div>
            </div>

            <!-- Resources Tab -->
            <div v-if="activeTab === 'resources'" class="resources-list">
              <div v-if="getServerResources(selectedServerId).length === 0" class="empty-tab">
                <p>此服务器没有可用的 Resources</p>
              </div>
              <div 
                v-for="resource in getServerResources(selectedServerId)" 
                :key="resource.uri"
                class="resource-item"
              >
                <h4>{{ resource.name }}</h4>
                <p><strong>URI:</strong> <code>{{ resource.uri }}</code></p>
                <p v-if="resource.description">{{ resource.description }}</p>
                <p v-if="resource.mimeType"><strong>Type:</strong> {{ resource.mimeType }}</p>
              </div>
            </div>

            <!-- Prompts Tab -->
            <div v-if="activeTab === 'prompts'" class="prompts-list">
              <div v-if="getServerPrompts(selectedServerId).length === 0" class="empty-tab">
                <p>此服务器没有可用的 Prompts</p>
              </div>
              <div 
                v-for="prompt in getServerPrompts(selectedServerId)" 
                :key="prompt.name"
                class="prompt-item"
              >
                <h4>{{ prompt.name }}</h4>
                <p v-if="prompt.description">{{ prompt.description }}</p>
                <div v-if="prompt.arguments && prompt.arguments.length > 0" class="prompt-args">
                  <strong>参数:</strong>
                  <ul>
                    <li v-for="arg in prompt.arguments" :key="arg.name">
                      {{ arg.name }} {{ arg.required ? '*' : '' }} - {{ arg.description }}
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useMcpStore } from '@/stores/mcpStore';
import type { MCPServerConfig } from '@shared/types/spec';

const mcpStore = useMcpStore();

const showCreateModal = ref(false);
const showEditModal = ref(false);
const showDetailModal = ref(false);
const selectedServerId = ref<string | null>(null);
const activeTab = ref<'tools' | 'resources' | 'prompts'>('tools');

const formData = ref<Partial<MCPServerConfig>>({
  id: '',
  name: '',
  description: '',
  transport: 'stdio',
  command: '',
  args: [],
  url: '',
  env: {},
  headers: {},
  timeout: 5000,
  enabled: true
});

const argsText = ref('');
const newEnvKey = ref('');
const newEnvValue = ref('');
const newHeaderKey = ref('');
const newHeaderValue = ref('');

// 监听 argsText 变化，转换为数组
watch(argsText, (newVal) => {
  formData.value.args = newVal
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);
});

onMounted(async () => {
  await mcpStore.fetchServers();
});

async function refreshServers() {
  await mcpStore.fetchServers();
}

function onTransportChange() {
  // 切换传输协议时重置相关字段
  if (formData.value.transport === 'stdio') {
    formData.value.url = '';
  } else {
    formData.value.command = '';
    formData.value.args = [];
  }
}

function addEnvVar() {
  if (newEnvKey.value && !formData.value.env) {
    formData.value.env = {};
  }
  if (newEnvKey.value) {
    formData.value.env![newEnvKey.value] = newEnvValue.value;
    newEnvKey.value = '';
    newEnvValue.value = '';
  }
}

function removeEnvVar(key: string) {
  if (formData.value.env) {
    delete formData.value.env[key];
  }
}

function addHeader() {
  if (newHeaderKey.value && !formData.value.headers) {
    formData.value.headers = {};
  }
  if (newHeaderKey.value) {
    formData.value.headers![newHeaderKey.value] = newHeaderValue.value;
    newHeaderKey.value = '';
    newHeaderValue.value = '';
  }
}

function removeHeader(key: string) {
  if (formData.value.headers) {
    delete formData.value.headers[key];
  }
}

function getServerStatusClass(serverId: string): string {
  const status = getConnectionStatus(serverId);
  return `status-${status}`;
}

function getConnectionStatus(serverId: string): string {
  const status = mcpStore.getConnectionStatus(serverId);
  return status?.status || 'disconnected';
}

function getConnectionStatusLabel(serverId: string): string {
  const status = getConnectionStatus(serverId);
  const labels: Record<string, string> = {
    'disconnected': '未连接',
    'connecting': '连接中...',
    'connected': '已连接',
    'reconnecting': '重连中...',
    'error': '错误',
  };
  return labels[status] || status;
}

/** 构建状态指示器 tooltip，展示心跳/重连详情 */
function buildStatusTooltip(serverId: string): string {
  const s = mcpStore.getConnectionStatus(serverId);
  if (!s) return '未连接';
  const parts: string[] = [];
  parts.push(`状态：${getConnectionStatusLabel(serverId)}`);
  if (s.lastHeartbeat) {
    parts.push(`最近心跳：${new Date(s.lastHeartbeat).toLocaleTimeString()}`);
  }
  if (s.heartbeatFailCount && s.heartbeatFailCount > 0) {
    parts.push(`连续心跳失败：${s.heartbeatFailCount} 次`);
  }
  if (s.reconnectCount && s.reconnectCount > 0) {
    parts.push(`已重连 ${s.reconnectCount} 次`);
  }
  if (s.nextReconnectAt) {
    const ms = Math.max(0, new Date(s.nextReconnectAt).getTime() - Date.now());
    parts.push(`下次重连：${Math.round(ms / 1000)}s 后`);
  }
  if (s.error) {
    parts.push(`错误：${s.error}`);
  }
  return parts.join('\n');
}

function isConnected(serverId: string): boolean {
  return getConnectionStatus(serverId) === 'connected';
}

function isConnecting(serverId: string): boolean {
  return getConnectionStatus(serverId) === 'connecting';
}

function hasCapabilities(serverId: string): boolean {
  return isConnected(serverId);
}

function hasToolCapability(serverId: string): boolean {
  return mcpStore.getServerTools(serverId).length > 0;
}

function hasResourceCapability(serverId: string): boolean {
  return mcpStore.getServerResources(serverId).length > 0;
}

function hasPromptCapability(serverId: string): boolean {
  return mcpStore.getServerPrompts(serverId).length > 0;
}

async function connectToServer(server: MCPServerConfig) {
  try {
    await mcpStore.connectServer(server);
    alert('连接成功！');
  } catch (error) {
    console.error('连接失败:', error);
    alert('连接失败，请检查配置');
  }
}

async function disconnectFromServer(serverId: string) {
  try {
    await mcpStore.disconnectServer(serverId);
    alert('已断开连接');
  } catch (error) {
    console.error('断开失败:', error);
    alert('断开失败');
  }
}

function viewServerDetails(serverId: string) {
  selectedServerId.value = serverId;
  activeTab.value = 'tools';
  showDetailModal.value = true;
}

function editServer(serverId: string) {
  const server = mcpStore.servers.find(s => s.id === serverId);
  if (!server) return;

  formData.value = JSON.parse(JSON.stringify(server));
  argsText.value = (server.args || []).join('\n');
  showEditModal.value = true;
}

async function deleteServer(serverId: string) {
  if (confirm(`确定要删除 MCP Server "${serverId}" 吗？`)) {
    try {
      await mcpStore.removeServer(serverId);
      alert('删除成功！');
    } catch (error) {
      console.error('删除失败:', error);
      alert('删除失败，请重试');
    }
  }
}

function closeModal() {
  showCreateModal.value = false;
  showEditModal.value = false;
  resetForm();
}

function closeDetailModal() {
  showDetailModal.value = false;
  selectedServerId.value = null;
}

function resetForm() {
  formData.value = {
    id: '',
    name: '',
    description: '',
    transport: 'stdio',
    command: '',
    args: [],
    url: '',
    env: {},
    headers: {},
    timeout: 5000,
    enabled: true
  };
  argsText.value = '';
  newEnvKey.value = '';
  newEnvValue.value = '';
  newHeaderKey.value = '';
  newHeaderValue.value = '';
}

async function saveServer() {
  try {
    const serverData = {
      ...formData.value,
      enabled: true
    } as MCPServerConfig;

    if (showEditModal.value && formData.value.id) {
      // 更新现有 Server
      await mcpStore.updateServer(formData.value.id, serverData);
    } else {
      // 创建新 Server
      await mcpStore.addServer(serverData);
    }
    
    closeModal();
    await mcpStore.fetchServers();
    alert(showEditModal.value ? '更新成功！' : '保存成功！');
  } catch (error) {
    console.error('保存失败:', error);
    alert('保存失败，请重试');
  }
}

function getServerName(serverId: string): string {
  const server = mcpStore.servers.find(s => s.id === serverId);
  return server?.name || serverId;
}

function getServerTools(serverId: string) {
  return mcpStore.getServerTools(serverId);
}

function getServerResources(serverId: string) {
  return mcpStore.getServerResources(serverId);
}

function getServerPrompts(serverId: string) {
  return mcpStore.getServerPrompts(serverId);
}
</script>

<style scoped>
.mcp-manager {
  padding: 20px;
  max-width: 1400px;
  margin: 0 auto;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.header h1 {
  margin: 0;
  font-size: 28px;
}

.actions {
  display: flex;
  gap: 10px;
}

.stats {
  display: flex;
  gap: 20px;
  margin-bottom: 20px;
  padding: 15px;
  background: #f5f7fa;
  border-radius: 8px;
}

.stat-item {
  color: #666;
  font-size: 14px;
}

.stat-item strong {
  color: #2d3748;
  font-size: 18px;
}

.btn {
  padding: 10px 20px;
  border: 1px solid #ddd;
  background: white;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  transition: all 0.2s;
}

.btn:hover:not(:disabled) {
  background: #f5f5f5;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-primary {
  background: #4CAF50;
  color: white;
  border-color: #4CAF50;
}

.btn-primary:hover:not(:disabled) {
  background: #45a049;
}

.btn-secondary {
  background: #2196F3;
  color: white;
  border-color: #2196F3;
}

.btn-success {
  background: #4CAF50;
  color: white;
  border-color: #4CAF50;
}

.btn-warning {
  background: #ff9800;
  color: white;
  border-color: #ff9800;
}

.btn-danger {
  background: #f44336;
  color: white;
  border-color: #f44336;
}

.btn-cancel {
  background: #9e9e9e;
  color: white;
  border-color: #9e9e9e;
}

.btn-cancel:hover {
  background: #757575;
  border-color: #757575;
}

.btn-small {
  padding: 5px 12px;
  font-size: 12px;
}

.loading {
  text-align: center;
  padding: 60px 20px;
  color: #666;
}

.empty-state {
  text-align: center;
  padding: 80px 20px;
  background: white;
  border-radius: 8px;
  border: 2px dashed #ddd;
}

.empty-icon {
  font-size: 64px;
  margin-bottom: 20px;
}

.empty-state h3 {
  margin: 0 0 10px 0;
  color: #333;
}

.empty-state p {
  color: #666;
  margin-bottom: 20px;
}

.server-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(450px, 1fr));
  gap: 20px;
}

.server-card {
  border: 2px solid #e0e0e0;
  border-radius: 8px;
  padding: 20px;
  background: white;
  transition: all 0.2s;
}

.server-card:hover {
  border-color: #2196F3;
  box-shadow: 0 2px 8px rgba(33, 150, 243, 0.2);
}

.server-card.status-connected {
  border-color: #4CAF50;
  background: #f1f8f4;
}

.server-card.status-connecting,
.server-card.status-reconnecting {
  border-color: #ff9800;
  background: #fff8e1;
}

.server-card.status-error {
  border-color: #f44336;
  background: #ffebee;
}

.server-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 10px;
}

.server-title-section {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
}

.server-title-section h3 {
  margin: 0;
  font-size: 18px;
  color: #333;
}

.transport-badge {
  background: #e3f2fd;
  color: #1976D2;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
}

.status-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: help;
}

.status-indicator .status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  display: inline-block;
  flex-shrink: 0;
}

.status-indicator.connected .status-dot {
  animation: none;
}

.status-indicator.connecting .status-dot,
.status-indicator.reconnecting .status-dot {
  animation: status-pulse 1s ease-in-out infinite;
}

@keyframes status-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.4; transform: scale(0.7); }
}

.status-indicator.disconnected {
  background: #f5f5f5;
  color: #666;
}

.status-indicator.connecting {
  background: #fff3e0;
  color: #f57c00;
}

.status-indicator.reconnecting {
  background: #fff8e1;
  color: #f57f17;
}

.status-indicator.connected {
  background: #e8f5e9;
  color: #388e3c;
}

.status-indicator.error {
  background: #ffebee;
  color: #d32f2f;
}

.description {
  color: #666;
  margin: 10px 0;
  font-size: 14px;
  line-height: 1.5;
}

.server-config {
  margin: 15px 0;
  padding: 10px;
  background: #f9f9f9;
  border-radius: 6px;
  font-size: 13px;
}

.config-item {
  margin: 5px 0;
}

.config-item strong {
  color: #555;
  margin-right: 8px;
}

.config-item span {
  color: #555;
  margin-right: 8px;
}

.config-item code {
  background: #e0e0e0;
  padding: 2px 6px;
  border-radius: 4px;
  font-family: monospace;
  font-size: 12px;
  color: #555;
}

.server-capabilities {
  margin: 15px 0;
}

.server-capabilities strong {
  display: block;
  margin-bottom: 8px;
  color: #555;
  font-size: 13px;
}

.capabilities-list {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.capability-badge {
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
}

.capability-badge.tools {
  background: #e1f5fe;
  color: #0277bd;
}

.capability-badge.resources {
  background: #f3e5f5;
  color: #7b1fa2;
}

.capability-badge.prompts {
  background: #fce4ec;
  color: #c2185b;
}

.server-actions {
  display: flex;
  gap: 8px;
  margin-top: 15px;
  flex-wrap: wrap;
}

/* Modal Styles */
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
  border-radius: 8px;
  width: 90%;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
}

.modal-large {
  max-width: 800px;
}

.modal-xlarge {
  max-width: 1000px;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid #e0e0e0;
}

.modal-header h2 {
  margin: 0;
  font-size: 22px;
  color: #333;
}

.close-btn {
  background: none;
  border: none;
  font-size: 28px;
  cursor: pointer;
  color: #666;
  padding: 0;
  width: 30px;
  height: 30px;
  line-height: 1;
}

.close-btn:hover {
  color: #000;
}

.modal-body {
  padding: 20px;
}

form fieldset {
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  padding: 15px;
  margin-bottom: 20px;
}

form legend {
  font-weight: bold;
  padding: 0 10px;
  color: #333;
}

.form-group {
  margin-bottom: 15px;
}

.form-group label {
  display: block;
  margin-bottom: 5px;
  font-weight: 500;
  color: #555;
}

.form-group input,
.form-group textarea,
.form-group select {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #ddd;
  border-radius: 4px;
  font-size: 14px;
  font-family: inherit;
}

.form-group input:focus,
.form-group textarea:focus,
.form-group select:focus {
  outline: none;
  border-color: #2196F3;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 15px;
}

.hint {
  display: block;
  margin-top: 5px;
  color: #888;
  font-size: 12px;
}

.env-vars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.env-var-row {
  display: flex;
  gap: 10px;
  align-items: center;
}

.env-var-row input {
  flex: 1;
}

.btn-add,
.btn-remove {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn-add {
  background: #4CAF50;
  color: white;
}

.btn-remove {
  background: #f44336;
  color: white;
}

.detail-tabs {
  display: flex;
  gap: 10px;
  margin-bottom: 20px;
  border-bottom: 2px solid #e0e0e0;
}

.tab-btn {
  padding: 10px 20px;
  border: none;
  background: none;
  cursor: pointer;
  font-size: 14px;
  color: #666;
  border-bottom: 2px solid transparent;
  margin-bottom: -2px;
  transition: all 0.2s;
}

.tab-btn:hover {
  color: #2196F3;
}

.tab-btn.active {
  color: #2196F3;
  border-bottom-color: #2196F3;
  font-weight: 500;
}

.tab-content {
  min-height: 200px;
}

.empty-tab {
  text-align: center;
  padding: 40px;
  color: #888;
}

.tool-item,
.resource-item,
.prompt-item {
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  padding: 15px;
  margin-bottom: 15px;
}

.tool-item h4,
.resource-item h4,
.prompt-item h4 {
  margin: 0 0 8px 0;
  color: #333;
}

.tool-item p,
.resource-item p,
.prompt-item p {
  margin: 5px 0;
  color: #666;
  font-size: 14px;
}

.tool-item details {
  margin-top: 10px;
}

.tool-item summary {
  cursor: pointer;
  color: #2196F3;
  font-size: 13px;
}

.tool-item pre {
  background: #f5f5f5;
  padding: 10px;
  border-radius: 4px;
  overflow-x: auto;
  font-size: 12px;
  margin-top: 10px;
  color: #333;
}

.prompt-args {
  margin-top: 10px;
  padding: 10px;
  background: #f9f9f9;
  border-radius: 4px;
}

.prompt-args ul {
  margin: 8px 0 0 20px;
  padding: 0;
}

.prompt-args li {
  margin: 4px 0;
  font-size: 13px;
  color: #666;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid #e0e0e0;
}
</style>
