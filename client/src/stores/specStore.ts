import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { AgentSpec, SpecValidationResult, ValidationError, ValidationWarning } from '@shared/types/spec';
import api from '../services/api';

export const useSpecStore = defineStore('spec', () => {
  // State
  const specs = ref<AgentSpec[]>([]);
  const currentSpec = ref<AgentSpec | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);

  // Getters
  const specCount = computed(() => specs.value.length);
  const hasCurrentSpec = computed(() => currentSpec.value !== null);

  // Actions
  async function fetchSpecs() {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.get('/api/spec');
      specs.value = response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to fetch specs';
      console.error('Error fetching specs:', err);
    } finally {
      loading.value = false;
    }
  }

  async function fetchSpecById(id: string) {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.get(`/api/spec/${id}`);
      currentSpec.value = response.data;
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to fetch spec';
      console.error('Error fetching spec:', err);
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function createSpec(spec: Omit<AgentSpec, 'id' | 'createdAt' | 'updatedAt'>) {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.post('/api/spec', spec);
      specs.value.push(response.data);
      currentSpec.value = response.data;
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to create spec';
      console.error('Error creating spec:', err);
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function updateSpec(id: string, updates: Partial<AgentSpec>) {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.put(`/api/spec/${id}`, updates);
      const index = specs.value.findIndex(s => s.id === id);
      if (index !== -1) {
        specs.value[index] = response.data;
      }
      if (currentSpec.value?.id === id) {
        currentSpec.value = response.data;
      }
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to update spec';
      console.error('Error updating spec:', err);
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function deleteSpec(id: string) {
    loading.value = true;
    error.value = null;
    try {
      await api.delete(`/api/spec/${id}`);
      specs.value = specs.value.filter(s => s.id !== id);
      if (currentSpec.value?.id === id) {
        currentSpec.value = null;
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to delete spec';
      console.error('Error deleting spec:', err);
    } finally {
      loading.value = false;
    }
  }

  function setCurrentSpec(spec: AgentSpec | null) {
    currentSpec.value = spec;
  }

  function validateSpec(spec: AgentSpec): SpecValidationResult {
    const errors: ValidationError[] = [];
    const warnings: ValidationWarning[] = [];

    // 必填字段验证
    if (!spec.name || spec.name.trim() === '') {
      errors.push({ field: 'name', message: 'Spec名称不能为空', severity: 'error' });
    }

    if (!spec.description || spec.description.trim() === '') {
      warnings.push({ field: 'description', message: '建议添加描述信息', severity: 'warning' });
    }

    // Model配置验证
    if (!spec.model.provider) {
      errors.push({ field: 'model.provider', message: '必须选择模型提供商', severity: 'error' });
    }

    if (!spec.model.model || spec.model.model.trim() === '') {
      errors.push({ field: 'model.model', message: '必须指定模型名称', severity: 'error' });
    }

    if (spec.model.temperature !== undefined && (spec.model.temperature < 0 || spec.model.temperature > 2)) {
      errors.push({ field: 'model.temperature', message: 'Temperature必须在0-2之间', severity: 'error' });
    }

    // Behavior验证
    if (!spec.behavior.systemPrompt || spec.behavior.systemPrompt.trim() === '') {
      warnings.push({ field: 'behavior.systemPrompt', message: '建议设置系统提示词', severity: 'warning' });
    }

    if (!spec.behavior.constraints || spec.behavior.constraints.length === 0) {
      warnings.push({ field: 'behavior.constraints', message: '建议添加行为约束', severity: 'warning' });
    }

    // Skills验证
    if (!spec.skills || spec.skills.length === 0) {
      warnings.push({ field: 'skills', message: '没有启用任何Skills', severity: 'warning' });
    }

    // MCP Servers验证
    if (spec.mcpServers && spec.mcpServers.length > 0) {
      spec.mcpServers.forEach((server, index) => {
        if (!server.transport) {
          errors.push({ 
            field: `mcpServers[${index}].transport`, 
            message: `Server "${server.name}" 必须指定传输方式`, 
            severity: 'error' 
          });
        }
        
        if (server.transport === 'stdio' && !server.command) {
          errors.push({ 
            field: `mcpServers[${index}].command`, 
            message: `Server "${server.name}" 使用stdio模式必须指定命令`, 
            severity: 'error' 
          });
        }
        
        if ((server.transport === 'sse' || server.transport === 'websocket') && !server.url) {
          errors.push({ 
            field: `mcpServers[${index}].url`, 
            message: `Server "${server.name}" 使用${server.transport}模式必须指定URL`, 
            severity: 'error' 
          });
        }
      });
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings
    };
  }

  function exportSpec(spec: AgentSpec, format: 'json' | 'yaml' = 'json'): string {
    if (format === 'json') {
      return JSON.stringify(spec, null, 2);
    }
    // TODO: 实现YAML导出
    return JSON.stringify(spec, null, 2);
  }

  function importSpec(content: string): AgentSpec | null {
    try {
      const spec = JSON.parse(content);
      // 基本验证
      if (!spec.name || !spec.model) {
        throw new Error('Invalid spec format');
      }
      return spec as AgentSpec;
    } catch (err) {
      console.error('Error importing spec:', err);
      return null;
    }
  }

  return {
    // State
    specs,
    currentSpec,
    loading,
    error,
    
    // Getters
    specCount,
    hasCurrentSpec,
    
    // Actions
    fetchSpecs,
    fetchSpecById,
    createSpec,
    updateSpec,
    deleteSpec,
    setCurrentSpec,
    validateSpec,
    exportSpec,
    importSpec
  };
});
