import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import api, { getStoredAPIKey, setStoredAPIKey } from '../services/api';

export interface CurrentUser {
  id: string;
  username: string;
  created_at?: string;
}

export interface StoredAPIKey {
  key: string;
  prefix: string;
  label: string;
  created_at: string;
}

export const useAuthStore = defineStore('auth', () => {
  const apiKey = ref<string | null>(getStoredAPIKey());
  const user = ref<CurrentUser | null>(null);
  const keys = ref<StoredAPIKey[]>([]);
  const initialized = ref(false);

  const isAuthenticated = computed(() => !!apiKey.value && !!user.value);

  /** 尝试用本地存储的 API Key 登录（静默） */
  async function bootstrap(): Promise<boolean> {
    const stored = getStoredAPIKey();
    if (!stored) {
      initialized.value = true;
      return false;
    }
    try {
      const { data } = await api.get('/api/auth/me');
      user.value = { id: data.user.id, username: data.user.username, created_at: data.user.created_at };
      apiKey.value = stored;
      setStoredAPIKey(stored);
      initialized.value = true;
      return true;
    } catch {
      // 401 或其他错误，清理本地 key
      logout();
      initialized.value = true;
      return false;
    }
  }

  /** 登录（用户名 + 密码） */
  async function login(username: string, password: string): Promise<StoredAPIKey> {
    const { data } = await api.post('/api/auth/login', { username, password });
    user.value = { id: data.user.id, username: data.user.username, created_at: data.user.created_at };
    const stored: StoredAPIKey = {
      key: data.apiKey.key,
      prefix: data.apiKey.prefix,
      label: data.apiKey.label,
      created_at: data.apiKey.created_at,
    };
    apiKey.value = stored.key;
    setStoredAPIKey(stored.key);
    // 获取当前用户的 keys 列表
    refreshKeys();
    initialized.value = true;
    return stored;
  }

  /** 注册新用户 */
  async function register(username: string, password: string): Promise<StoredAPIKey> {
    const { data } = await api.post('/api/auth/register', { username, password });
    user.value = { id: data.user.id, username: data.user.username, created_at: data.user.created_at };
    const stored: StoredAPIKey = {
      key: data.apiKey.key,
      prefix: data.apiKey.prefix,
      label: data.apiKey.label,
      created_at: data.apiKey.created_at,
    };
    apiKey.value = stored.key;
    setStoredAPIKey(stored.key);
    refreshKeys();
    initialized.value = true;
    return stored;
  }

  /** 登出（清除本地 token，不影响服务端 key） */
  function logout(): void {
    apiKey.value = null;
    user.value = null;
    keys.value = [];
    setStoredAPIKey(null);
  }

  /** 刷新当前用户的 key 列表 */
  async function refreshKeys(): Promise<void> {
    try {
      const { data } = await api.get('/api/auth/keys');
      keys.value = data.keys.map((k: any) => ({
        key: '', // 不缓存明文 key
        prefix: k.prefix,
        label: k.label,
        created_at: k.created_at,
      }));
    } catch {
      // ignore
    }
  }

  /** 创建新的 API Key */
  async function createKey(label: string): Promise<{ id: string; key: string }> {
    const { data } = await api.post('/api/auth/keys', { label });
    await refreshKeys();
    return { id: data.key.id, key: data.key.key };
  }

  /** 撤销某个 key */
  async function revokeKey(id: string): Promise<void> {
    await api.post(`/api/auth/keys/${id}/revoke`);
    await refreshKeys();
  }

  return {
    apiKey,
    user,
    keys,
    initialized,
    isAuthenticated,
    bootstrap,
    login,
    register,
    logout,
    refreshKeys,
    createKey,
    revokeKey,
  };
});
