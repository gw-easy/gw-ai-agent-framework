import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { SkillDiscovery, Skill, SkillLoadStatus } from '@shared/types/skill';
import api from '../services/api';

/**
 * 技能管理 Store
 * 负责技能的发现、加载、缓存及状态管理
 */
export const useSkillStore = defineStore('skill', () => {
  // ==================== State (状态) ====================
  
  /** 已发现的技能列表（元数据） */
  const discoveredSkills = ref<SkillDiscovery[]>([]);
  
  /** 已加载的技能详情缓存 (Key: Skill ID, Value: Skill Detail) */
  const loadedSkills = ref<Map<string, Skill>>(new Map());
  
  /** 技能加载状态映射 (Key: Skill ID, Value: Load Status) */
  const loadStatuses = ref<Map<string, SkillLoadStatus>>(new Map());
  
  /** 全局加载状态标识 */
  const loading = ref(false);
  
  /** 全局错误信息 */
  const error = ref<string | null>(null);

  // ==================== Getters (计算属性) ====================

  /** 获取所有已启用的技能 */
  const enabledSkills = computed(() => 
    discoveredSkills.value.filter(skill => skill.enabled)
  );

  /** 获取技能总数 */
  const totalSkills = computed(() => discoveredSkills.value.length);

  /** 按分类分组的技能列表 */
  const skillsByCategory = computed(() => {
    const categories: Record<string, SkillDiscovery[]> = {};
    discoveredSkills.value.forEach(skill => {
      if (!categories[skill.category]) {
        categories[skill.category] = [];
      }
      categories[skill.category].push(skill);
    });
    return categories;
  });

  // ==================== Actions (动作) ====================

  /**
   * 从服务器获取已发现的技能列表
   * 同时初始化所有技能的加载状态为 'not-loaded'
   */
  async function fetchDiscoveredSkills() {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.get('/api/skills');
      discoveredSkills.value = response.data;
      
      // 初始化加载状态
      response.data.forEach((skill: SkillDiscovery) => {
        loadStatuses.value.set(skill.id, {
          id: skill.id,
          status: 'not-loaded'
        });
      });
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to fetch skills';
      console.error('Error fetching skills:', err);
    } finally {
      loading.value = false;
    }
  }

  /**
   * 加载指定 ID 的技能详情
   * 包含缓存检查、状态更新及错误处理
   * @param id - 技能 ID
   * @returns 加载后的 Skill 对象，失败则返回 null
   */
  async function loadSkill(id: string): Promise<Skill | null> {
    // 检查缓存：如果已加载，直接返回
    if (loadedSkills.value.has(id)) {
      return loadedSkills.value.get(id) || null;
    }

    // 更新状态为加载中
    loadStatuses.value.set(id, {
      id,
      status: 'loading'
    });

    loading.value = true;
    error.value = null;

    try {
      const response = await api.get(`/api/skills/${id}`);
      const skill: Skill = response.data;
      
      // 缓存技能详情
      loadedSkills.value.set(id, skill);
      
      // 更新状态为已加载，并记录加载时间
      loadStatuses.value.set(id, {
        id,
        status: 'loaded',
        loadedAt: new Date().toISOString()
      });
      
      return skill;
    } catch (err) {
      // 更新状态为错误
      loadStatuses.value.set(id, {
        id,
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to load skill'
      });
      error.value = err instanceof Error ? err.message : 'Failed to load skill';
      console.error('Error loading skill:', err);
      return null;
    } finally {
      loading.value = false;
    }
  }

  /**
   * 创建新技能
   * 创建成功后自动刷新技能列表
   * @param skillData - 新技能的数据
   * @returns 创建后的技能数据，失败则返回 null
   */
  async function createSkill(skillData: any) {
    loading.value = true;
    error.value = null;
    try {
      const response = await api.post('/api/skills', skillData);
      await fetchDiscoveredSkills(); // 刷新列表以包含新创建的技能
      return response.data;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to create skill';
      console.error('Error creating skill:', err);
      throw err;
    } finally {
      loading.value = false;
    }
  }

  /**
   * 删除指定 ID 的技能
   * 删除成功后自动刷新技能列表
   * @param id - 技能 ID
   */
  async function deleteSkill(id: string) {
    loading.value = true;
    error.value = null;
    try {
      await api.delete(`/api/skills/${id}`);
      await fetchDiscoveredSkills(); // 刷新列表
      // 从缓存中移除
      loadedSkills.value.delete(id);
      loadStatuses.value.delete(id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to delete skill';
      console.error('Error deleting skill:', err);
      throw err;
    } finally {
      loading.value = false;
    }
  }

  /**
   * 卸载指定 ID 的技能（从缓存中移除）
   * 并将状态重置为 'not-loaded'
   * @param id - 技能 ID
   */
  function unloadSkill(id: string) {
    loadedSkills.value.delete(id);
    loadStatuses.value.set(id, {
      id,
      status: 'not-loaded'
    });
  }

  /**
   * 清空所有已加载的技能缓存
   * 将所有技能状态重置为 'not-loaded'
   */
  function clearLoadedSkills() {
    loadedSkills.value.clear();
    loadStatuses.value.forEach((status, id) => {
      loadStatuses.value.set(id, {
        id,
        status: 'not-loaded'
      });
    });
  }

  /**
   * 搜索技能
   * 支持按名称、描述、标签和触发关键词进行模糊搜索
   * @param query - 搜索关键词
   * @returns 匹配的技能列表
   */
  function searchSkills(query: string): SkillDiscovery[] {
    if (!query.trim()) {
      return discoveredSkills.value;
    }
    
    const lowerQuery = query.toLowerCase();
    return discoveredSkills.value.filter(skill => 
      skill.name.toLowerCase().includes(lowerQuery) ||
      skill.description.toLowerCase().includes(lowerQuery) ||
      skill.tags.some(tag => tag.toLowerCase().includes(lowerQuery)) ||
      skill.triggerKeywords.some(keyword => keyword.toLowerCase().includes(lowerQuery))
    );
  }

  /**
   * 按分类过滤技能
   * @param category - 分类名称，若为 'all' 或空则返回全部
   * @returns 过滤后的技能列表
   */
  function filterByCategory(category: string): SkillDiscovery[] {
    if (!category || category === 'all') {
      return discoveredSkills.value;
    }
    return discoveredSkills.value.filter(skill => skill.category === category);
  }

  /**
   * 切换技能的启用/禁用状态
   * @param id - 技能 ID
   */
  function toggleSkillEnabled(id: string) {
    const skill = discoveredSkills.value.find(s => s.id === id);
    if (skill) {
      skill.enabled = !skill.enabled;
    }
  }

  return {
    // State
    discoveredSkills,
    loadedSkills,
    loadStatuses,
    loading,
    error,
    
    // Getters
    enabledSkills,
    totalSkills,
    skillsByCategory,
    
    // Actions
    fetchDiscoveredSkills,
    loadSkill,
    createSkill,
    deleteSkill,
    unloadSkill,
    clearLoadedSkills,
    searchSkills,
    filterByCategory,
    toggleSkillEnabled
  };
});
