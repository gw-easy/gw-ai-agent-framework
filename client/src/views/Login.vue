<template>
  <div class="login-container">
    <div class="login-card">
      <div class="login-header">
        <div class="logo">
          <span class="logo-icon">🤖</span>
          <h1>AI Agent Framework</h1>
        </div>
        <p class="subtitle">使用账号密码登录，或粘贴 API Key 访问系统</p>
      </div>

      <div class="tabs">
        <button
          class="tab"
          :class="{ active: mode === 'password' }"
          @click="mode = 'password'"
          type="button"
        >
          账号密码
        </button>
        <button
          class="tab"
          :class="{ active: mode === 'apikey' }"
          @click="mode = 'apikey'"
          type="button"
        >
          API Key
        </button>
        <button
          class="tab"
          :class="{ active: mode === 'register' }"
          @click="mode = 'register'"
          type="button"
        >
          注册
        </button>
      </div>

      <form v-if="mode === 'password'" @submit.prevent="handleLogin">
        <div class="form-group">
          <label>用户名</label>
          <input v-model="loginForm.username" type="text" placeholder="请输入用户名" required />
        </div>
        <div class="form-group">
          <label>密码</label>
          <input v-model="loginForm.password" type="password" placeholder="请输入密码" required />
        </div>
        <div v-if="errorMessage" class="error">{{ errorMessage }}</div>
        <button type="submit" class="btn-primary" :disabled="loading">
          {{ loading ? '登录中...' : '登 录' }}
        </button>
      </form>

      <form v-else-if="mode === 'apikey'" @submit.prevent="handleAPIKeySubmit">
        <div class="form-group">
          <label>API Key</label>
          <textarea
            v-model="apiKey"
            placeholder="粘贴你的 API Key (sk-xxxxxxxxxxxxxxxx)"
            rows="3"
            required
          ></textarea>
        </div>
        <div v-if="errorMessage" class="error">{{ errorMessage }}</div>
        <button type="submit" class="btn-primary" :disabled="loading">
          {{ loading ? '验证中...' : '使用 Key 访问' }}
        </button>
      </form>

      <form v-else @submit.prevent="handleRegister">
        <div class="form-group">
          <label>用户名</label>
          <input v-model="registerForm.username" type="text" placeholder="3-64 个字符" required />
        </div>
        <div class="form-group">
          <label>密码</label>
          <input v-model="registerForm.password" type="password" placeholder="至少 6 位" required />
        </div>
        <div class="form-group">
          <label>确认密码</label>
          <input
            v-model="registerForm.confirm"
            type="password"
            placeholder="再次输入密码"
            required
          />
        </div>
        <div v-if="errorMessage" class="error">{{ errorMessage }}</div>
        <div v-if="registerSuccess" class="success">
          ✅ 注册成功！已自动为你生成一个默认 API Key。
        </div>
        <button type="submit" class="btn-primary" :disabled="loading">
          {{ loading ? '注册中...' : '创 建 账 号' }}
        </button>
      </form>

      <div class="login-footer">
        <p v-if="mode !== 'register'">
          没有账号？ <a href="#" @click.prevent="mode = 'register'">点击注册</a>
        </p>
        <p v-else>
          已有账号？ <a href="#" @click.prevent="mode = 'password'">返回登录</a>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '../stores/authStore';

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();

const mode = ref<'password' | 'apikey' | 'register'>('password');
const loading = ref(false);
const errorMessage = ref('');
const registerSuccess = ref(false);
const apiKey = ref('');

const loginForm = reactive({ username: '', password: '' });
const registerForm = reactive({ username: '', password: '', confirm: '' });

async function handleLogin() {
  errorMessage.value = '';
  loading.value = true;
  try {
    await authStore.login(loginForm.username, loginForm.password);
    const redirect = (route.query.redirect as string) || '/';
    router.replace(redirect);
  } catch (err: any) {
    errorMessage.value =
      err?.response?.data?.error ||
      err?.response?.data?.message ||
      '登录失败，请检查用户名和密码';
  } finally {
    loading.value = false;
  }
}

async function handleAPIKeySubmit() {
  errorMessage.value = '';
  loading.value = true;
  try {
    // 直接存入 localStorage 并尝试用 /api/auth/me 验证
    localStorage.setItem('agent_api_key', apiKey.value.trim());
    try {
      await authStore.bootstrap();
      if (authStore.isAuthenticated) {
        const redirect = (route.query.redirect as string) || '/';
        router.replace(redirect);
      } else {
        errorMessage.value = 'API Key 无效';
        localStorage.removeItem('agent_api_key');
      }
    } catch (e: any) {
      errorMessage.value = 'API Key 无效或已撤销';
      localStorage.removeItem('agent_api_key');
    }
  } catch (err: any) {
    errorMessage.value = err?.message || '提交失败';
  } finally {
    loading.value = false;
  }
}

async function handleRegister() {
  errorMessage.value = '';
  registerSuccess.value = false;
  if (registerForm.password !== registerForm.confirm) {
    errorMessage.value = '两次输入的密码不一致';
    return;
  }
  loading.value = true;
  try {
    await authStore.register(registerForm.username, registerForm.password);
    registerSuccess.value = true;
    setTimeout(() => {
      const redirect = (route.query.redirect as string) || '/';
      router.replace(redirect);
    }, 800);
  } catch (err: any) {
    errorMessage.value =
      err?.response?.data?.error || '注册失败（用户名可能已存在）';
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-container {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
  padding: 20px;
}

.login-card {
  background: #fff;
  border-radius: 16px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
  padding: 40px;
  width: 100%;
  max-width: 440px;
}

.login-header {
  text-align: center;
  margin-bottom: 24px;
}

.logo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-bottom: 6px;
}

.logo-icon {
  font-size: 32px;
}

.logo h1 {
  font-size: 22px;
  margin: 0;
  color: #2d3748;
}

.subtitle {
  color: #718096;
  font-size: 13px;
  margin: 0;
}

.tabs {
  display: flex;
  gap: 4px;
  background: #f7fafc;
  border-radius: 8px;
  padding: 4px;
  margin-bottom: 20px;
}

.tab {
  flex: 1;
  padding: 10px;
  background: transparent;
  border: none;
  border-radius: 6px;
  font-size: 13px;
  color: #718096;
  cursor: pointer;
  transition: all 0.2s;
  font-weight: 500;
}

.tab:hover {
  color: #2d3748;
}

.tab.active {
  background: #fff;
  color: #4299e1;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
}

.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #4a5568;
  margin-bottom: 6px;
}

.form-group input,
.form-group textarea {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 14px;
  transition: all 0.2s;
  box-sizing: border-box;
  font-family: inherit;
}

.form-group input:focus,
.form-group textarea:focus {
  outline: none;
  border-color: #4299e1;
  box-shadow: 0 0 0 3px rgba(66, 153, 225, 0.1);
}

.form-group textarea {
  resize: vertical;
  font-family: 'Menlo', 'Consolas', monospace;
  font-size: 13px;
}

.btn-primary {
  width: 100%;
  padding: 12px;
  background: linear-gradient(135deg, #4299e1 0%, #3182ce 100%);
  color: #fff;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  letter-spacing: 2px;
}

.btn-primary:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(66, 153, 225, 0.4);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.error {
  background: #fed7d7;
  color: #c53030;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 12px;
}

.success {
  background: #c6f6d5;
  color: #276749;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 12px;
}

.login-footer {
  text-align: center;
  margin-top: 16px;
}

.login-footer p {
  font-size: 13px;
  color: #718096;
  margin: 0;
}

.login-footer a {
  color: #4299e1;
  text-decoration: none;
  font-weight: 500;
}

.login-footer a:hover {
  text-decoration: underline;
}
</style>
