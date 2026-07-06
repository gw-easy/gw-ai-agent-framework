import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import { cleanupAllTransports } from './stores/mcpStore'
import './style.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)
app.mount('#app')

// 页面卸载时同步清理所有 MCP 传输，防止轮询定时器泄漏
window.addEventListener('beforeunload', () => {
  cleanupAllTransports()
})
