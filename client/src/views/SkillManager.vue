<template>
  <div class="skill-manager">
    <div class="header">
      <h1>🛠️ Skills 管理器</h1>
      <div class="actions">
        <button @click="showCreateModal = true" class="btn btn-primary">
          ➕ 新建 Skill
        </button>
        <button @click="refreshSkills" class="btn btn-secondary">
          🔄 刷新
        </button>
      </div>
    </div>

    <!-- 搜索和过滤 -->
    <div class="filters">
      <input 
        v-model="searchQuery" 
        type="text" 
        placeholder="🔍 搜索 Skills..."
        class="search-input"
      />
      <select v-model="selectedCategory" class="category-select">
        <option value="all">所有分类</option>
        <option v-for="category in categories" :key="category" :value="category">
          {{ category }}
        </option>
      </select>
    </div>

    <!-- 统计信息 -->
    <div class="stats">
      <span class="stat-item">总计: <strong>{{ skillStore.totalSkills }}</strong></span>
      <span class="stat-item">已启用: <strong>{{ skillStore.enabledSkills.length }}</strong></span>
      <span class="stat-item">已加载: <strong>{{ loadedCount }}</strong></span>
    </div>

    <!-- Skills 列表 -->
    <div v-if="skillStore.loading" class="loading">
      <p>加载中...</p>
    </div>

    <div v-else-if="filteredSkills.length === 0" class="empty-state">
      <p>没有找到匹配的 Skills，点击"新建 Skill"开始创建</p>
    </div>

    <div v-else class="skill-list">
      <div 
        v-for="skill in filteredSkills" 
        :key="skill.id"
        class="skill-card"
        :class="{ disabled: !skill.enabled }"
      >
        <div class="skill-header">
          <div class="skill-title-section">
            <h3 class="skill-name">{{ skill.name }}</h3>
            <span class="version">v{{ skill.version }}</span>
          </div>
          <label class="toggle-switch">
            <input 
              type="checkbox" 
              :checked="skill.enabled"
              @change="toggleSkill(skill.id)"
            />
            <span class="slider"></span>
          </label>
        </div>

        <p class="description">{{ skill.description }}</p>

        <div class="skill-meta">
          <span class="category-tag">{{ skill.category }}</span>
          <span class="tokens">≈{{ skill.estimatedTokens }} tokens</span>
          <span class="author">by {{ skill.author }}</span>
        </div>

        <div class="tags">
          <span 
            v-for="tag in (skill.tags || []).slice(0, 5)" 
            :key="tag"
            class="tag"
          >
            {{ tag }}
          </span>
          <span v-if="(skill.tags || []).length > 5" class="more-tags">
            +{{ (skill.tags || []).length - 5 }}
          </span>
        </div>

        <div class="trigger-keywords">
          <strong>触发关键词:</strong>
          <span 
            v-for="keyword in (skill.triggerKeywords || []).slice(0, 8)" 
            :key="keyword"
            class="keyword"
          >
            {{ keyword }}
          </span>
        </div>

        <div class="skill-actions">
          <button @click="viewSkillDetail(skill.id)" class="btn btn-small btn-info">
            👁️ 查看
          </button>
          <button @click="editSkill(skill.id)" class="btn btn-small btn-danger">
            ✏️ 编辑
          </button>
          <button @click="loadSkillContent(skill.id)" class="btn btn-small btn-info">
            📥 加载内容
          </button>
          <button @click="deleteSkill(skill.id)" class="btn btn-small btn-danger">
            🗑️ 删除
          </button>
        </div>

        <!-- 加载状态指示器 -->
        <div v-if="getLoadStatus(skill.id) !== 'not-loaded'" class="load-status">
          <span v-if="getLoadStatus(skill.id) === 'loading'" class="status-loading">
            ⏳ 加载中...
          </span>
          <span v-else-if="getLoadStatus(skill.id) === 'loaded'" class="status-loaded">
            ✅ 已加载
          </span>
          <span v-else-if="getLoadStatus(skill.id) === 'error'" class="status-error">
            ❌ 加载失败
          </span>
        </div>
      </div>
    </div>

    <!-- 查看详情 Modal -->
    <div v-if="showDetailModal && selectedSkill" class="modal-overlay" @click="closeDetailModal">
      <div class="modal modal-large" @click.stop>
        <div class="modal-header">
          <h2>{{ selectedSkill.name }}</h2>
          <button @click="closeDetailModal" class="close-btn">×</button>
        </div>
        
        <div class="modal-body">
          <div class="skill-detail">
            <div class="detail-section">
              <h4>基本信息</h4>
              <table class="info-table">
                <tbody>
                  <tr>
                    <td>ID:</td>
                    <td><code>{{ selectedSkill.id }}</code></td>
                  </tr>
                  <tr>
                    <td>版本:</td>
                    <td>{{ selectedSkill.version }}</td>
                  </tr>
                  <tr>
                    <td>分类:</td>
                    <td>{{ selectedSkill.category }}</td>
                  </tr>
                  <tr>
                    <td>作者:</td>
                    <td>{{ selectedSkill.author }}</td>
                  </tr>
                  <tr>
                    <td>预估 Tokens:</td>
                    <td>{{ selectedSkill.estimatedTokens }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="detail-section">
              <h4>标签</h4>
              <div class="tags">
                <span v-for="tag in selectedSkill.tags" :key="tag" class="tag">
                  {{ tag }}
                </span>
              </div>
            </div>

            <div class="detail-section">
              <h4>触发关键词</h4>
              <div class="keywords-list">
                <span v-for="keyword in selectedSkill.triggerKeywords" :key="keyword" class="keyword">
                  {{ keyword }}
                </span>
              </div>
            </div>

            <div class="detail-section" v-if="selectedSkillContent">
              <h4>完整内容</h4>
              <div class="content-preview" v-html="renderedContent"></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 创建/编辑 Modal -->
    <div v-if="showCreateModal || showEditModal" class="modal-overlay" @click="closeEditModal">
      <div class="modal modal-xlarge" @click.stop>
        <div class="modal-header">
          <h2>{{ showCreateModal ? '新建 Skill' : '编辑 Skill' }}</h2>
          <button @click="closeEditModal" class="close-btn">×</button>
        </div>
        
        <div class="modal-body">
          <form @submit.prevent="saveSkill">
            <!-- 元数据 -->
            <fieldset>
              <legend>元数据 (YAML Frontmatter)</legend>
              <div class="form-row">
                <div class="form-group">
                  <label>ID *</label>
                  <input 
                    v-model="formData.id" 
                    type="text" 
                    required
                    :disabled="showEditModal"
                    placeholder="my-skill"
                  />
                </div>
                <div class="form-group">
                  <label>名称 *</label>
                  <input 
                    v-model="formData.name" 
                    type="text" 
                    required
                    placeholder="My Skill"
                  />
                </div>
              </div>

              <div class="form-row">
                <div class="form-group">
                  <label>版本</label>
                  <input 
                    v-model="formData.version" 
                    type="text" 
                    placeholder="1.0.0"
                  />
                </div>
                <div class="form-group">
                  <label>分类</label>
                  <select v-model="formData.category">
                    <option value="development">开发</option>
                    <option value="analysis">分析</option>
                    <option value="writing">写作</option>
                    <option value="research">研究</option>
                    <option value="legal">法律</option>
                    <option value="custom">自定义</option>
                  </select>
                </div>
              </div>

              <div class="form-group">
                <label>描述</label>
                <textarea 
                  v-model="formData.description" 
                  rows="2"
                  placeholder="简要描述这个Skill的功能..."
                ></textarea>
              </div>

              <div class="form-group">
                <label>作者</label>
                <input 
                  v-model="formData.author" 
                  type="text" 
                  placeholder="Your Name"
                />
              </div>

              <div class="form-group">
                <label>标签（逗号分隔）</label>
                <input 
                  v-model="tagsText" 
                  type="text" 
                  placeholder="tag1, tag2, tag3"
                />
                <small class="hint">例如: legal, consultation, advice</small>
              </div>

              <div class="form-group">
                <label>触发关键词（逗号分隔）*</label>
                <input 
                  v-model="triggerKeywordsText" 
                  type="text" 
                  required
                  placeholder="keyword1, keyword2, 中文关键词"
                />
                <small class="hint">用户输入包含这些词时会触发此Skill</small>
              </div>

              <div class="form-group">
                <label>预估 Tokens</label>
                <input 
                  v-model.number="formData.estimatedTokens" 
                  type="number" 
                  placeholder="500"
                />
              </div>
            </fieldset>

            <!-- 内容 -->
            <fieldset>
              <legend>Skill 内容 (Markdown)</legend>
              <div class="form-group">
                <label>指令内容 *</label>
                <textarea 
                  v-model="formData.content" 
                  rows="15"
                  required
                  placeholder="# Skill 名称&#10;&#10;## 使用说明&#10;&#10;在这里编写详细的指令内容..."
                ></textarea>
                <small class="hint">支持 Markdown 格式，包括标题、列表、代码块等</small>
              </div>
            </fieldset>

            <div class="modal-footer">
              <button type="button" @click="closeEditModal" class="btn btn-cancel">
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useSkillStore } from '@/stores/skillStore';
import { marked } from 'marked';
import type { SkillDiscovery } from '@shared/types/skill';

const skillStore = useSkillStore();

const showCreateModal = ref(false);
const showEditModal = ref(false);
const showDetailModal = ref(false);
const searchQuery = ref('');
const selectedCategory = ref('all');
const selectedSkill = ref<SkillDiscovery | null>(null);
const selectedSkillContent = ref<string>('');

const formData = ref({
  id: '',
  name: '',
  version: '1.0.0',
  description: '',
  category: 'custom',
  author: '',
  tags: [] as string[],
  triggerKeywords: [] as string[],
  estimatedTokens: 500,
  content: ''
});

const tagsText = ref('');
const triggerKeywordsText = ref('');

// 监听文本字段变化，转换为数组
watch(tagsText, (newVal) => {
  formData.value.tags = newVal
    .split(',')
    .map(t => t.trim())
    .filter(t => t.length > 0);
});

watch(triggerKeywordsText, (newVal) => {
  formData.value.triggerKeywords = newVal
    .split(',')
    .map(t => t.trim())
    .filter(t => t.length > 0);
});

// 计算属性
const categories = computed(() => {
  const cats = new Set(skillStore.discoveredSkills.map(s => s.category));
  return Array.from(cats).sort();
});

const filteredSkills = computed(() => {
  let skills = skillStore.discoveredSkills;

  // 按分类过滤
  if (selectedCategory.value !== 'all') {
    skills = skillStore.filterByCategory(selectedCategory.value);
  }

  // 按搜索词过滤
  if (searchQuery.value) {
    skills = skillStore.searchSkills(searchQuery.value);
  }

  return skills;
});

const loadedCount = computed(() => {
  return Array.from(skillStore.loadStatuses.values())
    .filter(s => s.status === 'loaded').length;
});

const renderedContent = computed(() => {
  if (!selectedSkillContent.value) return '';
  return marked.parse(selectedSkillContent.value);
});

onMounted(async () => {
  await skillStore.fetchDiscoveredSkills();
});

async function refreshSkills() {
  await skillStore.fetchDiscoveredSkills();
}

function toggleSkill(id: string) {
  skillStore.toggleSkillEnabled(id);
}

async function viewSkillDetail(id: string) {
  const skill = skillStore.discoveredSkills.find(s => s.id === id);
  if (!skill) return;

  selectedSkill.value = skill;
  
  // 加载完整内容
  const fullSkill = await skillStore.loadSkill(id);
  if (fullSkill) {
    selectedSkillContent.value = fullSkill.content.instructions;
  }
  
  showDetailModal.value = true;
}

function editSkill(id: string) {
  const skill = skillStore.discoveredSkills.find(s => s.id === id);
  if (!skill) return;

  formData.value = {
    id: skill.id,
    name: skill.name,
    version: skill.version,
    description: skill.description,
    category: skill.category,
    author: skill.author,
    tags: [...(skill.tags || [])],
    triggerKeywords: [...(skill.triggerKeywords || [])],
    estimatedTokens: skill.estimatedTokens,
    content: ''
  };

  tagsText.value = (skill.tags || []).join(', ');
  triggerKeywordsText.value = (skill.triggerKeywords || []).join(', ');

  // 加载当前内容以便编辑
  skillStore.loadSkill(id).then(fullSkill => {
    if (fullSkill) {
      formData.value.content = fullSkill.content.instructions;
    }
  });

  showEditModal.value = true;
}

async function loadSkillContent(id: string) {
  await skillStore.loadSkill(id);
}

async function deleteSkill(id: string) {
  if (confirm(`确定要删除 Skill "${id}" 吗？\n\n注意：这将从文件系统中永久删除该Skill。`)) {
    try {
      await skillStore.deleteSkill(id);
      alert('删除成功！');
    } catch (error) {
      console.error('删除失败:', error);
      alert('删除失败，请重试');
    }
  }
}

function closeDetailModal() {
  showDetailModal.value = false;
  selectedSkill.value = null;
  selectedSkillContent.value = '';
}

function closeEditModal() {
  showCreateModal.value = false;
  showEditModal.value = false;
  resetForm();
}

function resetForm() {
  formData.value = {
    id: '',
    name: '',
    version: '1.0.0',
    description: '',
    category: 'custom',
    author: '',
    tags: [],
    triggerKeywords: [],
    estimatedTokens: 500,
    content: ''
  };
  tagsText.value = '';
  triggerKeywordsText.value = '';
}

async function saveSkill() {
  try {
    const skillData = {
      ...formData.value,
      enabled: true
    };

    await skillStore.createSkill(skillData);
    
    closeEditModal();
    await skillStore.fetchDiscoveredSkills();
    alert('保存成功！');
  } catch (error) {
    console.error('保存失败:', error);
    alert('保存失败，请重试');
  }
}

function getLoadStatus(id: string): string {
  const status = skillStore.loadStatuses.get(id);
  return status?.status || 'not-loaded';
}
</script>

<style scoped>
.skill-manager {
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

.filters {
  display: flex;
  gap: 15px;
  margin-bottom: 20px;
}

.search-input {
  flex: 1;
  padding: 10px 15px;
  border: 1px solid #ddd;
  border-radius: 6px;
  font-size: 14px;
}

.category-select {
  padding: 10px 15px;
  border: 1px solid #ddd;
  border-radius: 6px;
  font-size: 14px;
  min-width: 150px;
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

.btn:hover {
  background: #f5f5f5;
}

.btn-primary {
  background: #4CAF50;
  color: white;
  border-color: #4CAF50;
}

.btn-primary:hover {
  background: #45a049;
}

.btn-secondary {
  background: #2196F3;
  color: white;
  border-color: #2196F3;
}

.btn-info {
  background: #17a2b8;
  color: white;
  border-color: #17a2b8;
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

.loading, .empty-state {
  text-align: center;
  padding: 60px 20px;
  color: #666;
}

.skill-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(400px, 1fr));
  gap: 20px;
}

.skill-card {
  border: 2px solid #e0e0e0;
  border-radius: 8px;
  padding: 20px;
  background: white;
  transition: all 0.2s;
}

.skill-card:hover {
  border-color: #2196F3;
  box-shadow: 0 2px 8px rgba(33, 150, 243, 0.2);
}

.skill-card.disabled {
  opacity: 0.6;
  background: #f9f9f9;
}

.skill-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 10px;
}

.skill-title-section {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
}

.skill-title-section h3 {
  margin: 0;
  font-size: 18px;
  color: #333;
}

.version {
  background: #e3f2fd;
  color: #1976D2;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
}

/* Toggle Switch */
.toggle-switch {
  position: relative;
  display: inline-block;
  width: 50px;
  height: 24px;
}

.toggle-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.slider {
  position: absolute;
  cursor: pointer;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #ccc;
  transition: .4s;
  border-radius: 24px;
}

.slider:before {
  position: absolute;
  content: "";
  height: 18px;
  width: 18px;
  left: 3px;
  bottom: 3px;
  background-color: white;
  transition: .4s;
  border-radius: 50%;
}

input:checked + .slider {
  background-color: #4CAF50;
}

input:checked + .slider:before {
  transform: translateX(26px);
}

.description {
  color: #666;
  margin: 10px 0;
  font-size: 14px;
  line-height: 1.5;
}

.skill-meta {
  display: flex;
  gap: 15px;
  margin: 10px 0;
  font-size: 13px;
  color: #888;
}

.category-tag {
  background: #fff3e0;
  color: #f57c00;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 500;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0;
}

.tag {
  background: #e8f5e9;
  color: #388e3c;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 12px;
}

.more-tags {
  background: #f5f5f5;
  color: #666;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 12px;
}

.trigger-keywords {
  margin: 10px 0;
  font-size: 12px;
}

.trigger-keywords strong {
  display: block;
  margin-bottom: 5px;
  color: #555;
}

.keyword {
  display: inline-block;
  background: #fce4ec;
  color: #c2185b;
  padding: 2px 6px;
  border-radius: 4px;
  margin: 2px;
  font-size: 11px;
}

.skill-actions {
  display: flex;
  gap: 8px;
  margin-top: 15px;
}

.load-status {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #e0e0e0;
  font-size: 13px;
}

.status-loading {
  color: #ff9800;
}

.status-loaded {
  color: #4caf50;
}

.status-error {
  color: #f44336;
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

.skill-detail {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.detail-section h4 {
  margin: 0 0 10px 0;
  color: #333;
  font-size: 16px;
}

.info-table {
  width: 100%;
  border-collapse: collapse;
}

.info-table td {
  padding: 8px;
  border-bottom: 1px solid #e0e0e0;
}

.info-table td:first-child {
  width: 150px;
  font-weight: 500;
  color: #666;
}

code {
  background: #f5f5f5;
  padding: 2px 6px;
  border-radius: 4px;
  font-family: monospace;
  font-size: 13px;
}

.keywords-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.content-preview {
  background: #f9f9f9;
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  padding: 15px;
  max-height: 400px;
  overflow-y: auto;
  line-height: 1.6;
}

.content-preview :deep(h1),
.content-preview :deep(h2),
.content-preview :deep(h3) {
  margin-top: 20px;
  margin-bottom: 10px;
}

.content-preview :deep(code) {
  background: #e0e0e0;
  padding: 2px 4px;
  border-radius: 3px;
}

.content-preview :deep(pre) {
  background: #2d2d2d;
  color: #f8f8f2;
  padding: 15px;
  border-radius: 6px;
  overflow-x: auto;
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

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid #e0e0e0;
}
</style>
