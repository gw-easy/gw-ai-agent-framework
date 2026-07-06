<template>
  <div class="home">
    <nav class="navbar">
      <h1>AI Agent Framework</h1>
      <div class="nav-links">
        <router-link to="/spec">Spec配置</router-link>
        <router-link to="/skills">Skills管理</router-link>
        <router-link to="/mcp">MCP Servers</router-link>
        <router-link to="/chat">Agent对话</router-link>
      </div>
      <div v-if="authStore.isAuthenticated" class="user-area">
        <span class="user-name">👤 {{ authStore.user?.username }}</span>
        <button class="logout-btn" @click="handleLogout">退出</button>
      </div>
    </nav>

    <main class="main-content">
      <div class="hero">
        <h2>基于Vue 3的完整AI Agent开发框架</h2>
        <p class="subtitle">集成Spec规范、Skills技能系统和MCP协议</p>
        
        <div class="feature-cards">
          <div class="card" @click="$router.push('/spec')">
            <h3>📋 Spec系统</h3>
            <p>定义AI Agent的行为规范和配置标准</p>
          </div>
          
          <div class="card" @click="$router.push('/skills')">
            <h3>🎯 Skills系统</h3>
            <p>模块化技能管理,支持渐进式披露</p>
          </div>
          
          <div class="card" @click="$router.push('/mcp')">
            <h3>🔌 MCP Client</h3>
            <p>完整的Model Context Protocol客户端实现</p>
          </div>
        </div>

        <div class="cta-section">
          <button class="primary-btn" @click="$router.push('/chat')">
            开始使用 Agent
          </button>
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/authStore';

const router = useRouter();
const authStore = useAuthStore();

function handleLogout() {
  authStore.logout();
  router.replace('/login');
}
</script>

<style scoped>
.home {
  height: 100vh;
  display: flex;
  flex-direction: column;
}

.navbar {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  padding: 1rem 2rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.navbar h1 {
  color: white;
  font-size: 1.5rem;
}

.nav-links {
  display: flex;
  gap: 2rem;
}

.nav-links a {
  color: white;
  text-decoration: none;
  font-weight: 500;
  transition: opacity 0.3s;
}

.nav-links a:hover {
  opacity: 0.8;
}

.main-content {
  flex: 1;
  overflow-y: auto;
  padding: 3rem 2rem;
  background: #f5f7fa;
}

.hero {
  max-width: 1200px;
  margin: 0 auto;
  text-align: center;
}

.hero h2 {
  font-size: 2.5rem;
  color: #2d3748;
  margin-bottom: 1rem;
}

.subtitle {
  font-size: 1.2rem;
  color: #718096;
  margin-bottom: 3rem;
}

.feature-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 2rem;
  margin-bottom: 3rem;
}

.card {
  background: white;
  padding: 2rem;
  border-radius: 12px;
  box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
  cursor: pointer;
  transition: transform 0.3s, box-shadow 0.3s;
}

.card:hover {
  transform: translateY(-5px);
  box-shadow: 0 8px 16px rgba(0, 0, 0, 0.15);
}

.card h3 {
  font-size: 1.5rem;
  color: #2d3748;
  margin-bottom: 1rem;
}

.card p {
  color: #718096;
  line-height: 1.6;
}

.cta-section {
  margin-top: 2rem;
}

.primary-btn {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
  border: none;
  padding: 1rem 2.5rem;
  font-size: 1.1rem;
  border-radius: 8px;
  cursor: pointer;
  transition: transform 0.2s, box-shadow 0.2s;
}

.primary-btn:hover {
  transform: scale(1.05);
  box-shadow: 0 6px 12px rgba(102, 126, 234, 0.4);
}
</style>
