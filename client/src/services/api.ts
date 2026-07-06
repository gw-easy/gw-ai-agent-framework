import axios, { AxiosInstance, AxiosRequestConfig, InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import router from '../router';

const api: AxiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/',
  timeout: 60000,
});

const API_KEY_STORAGE_KEY = 'agent_api_key';

export function getStoredAPIKey(): string | null {
  try {
    return localStorage.getItem(API_KEY_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAPIKey(key: string | null): void {
  try {
    if (key) {
      localStorage.setItem(API_KEY_STORAGE_KEY, key);
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const key = getStoredAPIKey();
  if (key) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${key}`;
  }
  return config;
});

api.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error) => {
    if (error && error.response && error.response.status === 401) {
      // 401 时清除本地保存的 key 并跳转到登录页
      setStoredAPIKey(null);
      if (!location.pathname.startsWith('/login')) {
        router.push('/login');
      }
    }
    return Promise.reject(error);
  }
);

// 兼容原始 axios 的所有使用场景
export function request<T = any>(config: AxiosRequestConfig): Promise<AxiosResponse<T>> {
  return api.request<T>(config);
}

export default api;
