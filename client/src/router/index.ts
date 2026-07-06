import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '../views/HomeView.vue';
import LoginView from '../views/Login.vue';
import { useAuthStore } from '../stores/authStore';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: LoginView,
      meta: { public: true }
    },
    {
      path: '/',
      name: 'home',
      component: HomeView
    },
    {
      path: '/spec',
      name: 'spec',
      component: () => import('../views/SpecManager.vue')
    },
    {
      path: '/skills',
      name: 'skills',
      component: () => import('../views/SkillManager.vue')
    },
    {
      path: '/mcp',
      name: 'mcp',
      component: () => import('../views/MCPManager.vue')
    },
    {
      path: '/chat',
      name: 'chat',
      component: () => import('../views/AgentChat.vue')
    }
  ]
});

const PROTECTED_PATHS = ['/', '/spec', '/skills', '/mcp', '/chat'];

router.beforeEach(async (to, _from, next) => {
  const authStore = useAuthStore();

  if (to.meta.public) {
    next();
    return;
  }

  const needsAuth = PROTECTED_PATHS.includes(to.path);
  if (!needsAuth) {
    next();
    return;
  }

  // 如已认证则直接放行
  if (authStore.isAuthenticated) {
    next();
    return;
  }

  // 首次进入尝试 bootstrap（从 localStorage 恢复会话）
  if (!authStore.initialized) {
    await authStore.bootstrap();
  }

  if (authStore.isAuthenticated) {
    next();
    return;
  }

  // 未认证则跳转到登录页，并记录返回路径
  next({
    path: '/login',
    query: { redirect: to.fullPath }
  });
});

export default router;
