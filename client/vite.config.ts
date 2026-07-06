import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, '../shared/src')
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        ws: true,
        // http-proxy 选项：禁用响应缓冲以支持 SSE 流式
        proxyTimeout: 300_000,      // 5 分钟超时
        timeout: 300_000,
        // 关键：通过 configure 禁用 http-proxy 的响应缓冲
        configure: (proxy, options) => {
          proxy.on('proxyRes', (proxyRes, req, res) => {
            if (proxyRes.headers['content-type']?.includes('text/event-stream')) {
              // 移除 content-length（避免缓冲）
              delete proxyRes.headers['content-length'];
              // 标记为无缓冲
              proxyRes.headers['x-accel-buffering'] = 'no';
              proxyRes.headers['cache-control'] = 'no-cache, no-transform';
              // 立即 flush
              res.flushHeaders?.();
            }
          });
          proxy.on('error', (err) => {
            console.error('[vite-proxy] error:', err.message);
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['vue', 'vue-router', 'pinia']
        }
      }
    }
  }
})
