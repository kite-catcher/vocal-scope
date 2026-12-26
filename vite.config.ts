import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/*.svg', 'worklets/*.js', 'models/*.onnx', 'ort/*'],
      manifest: {
        name: '声域视界 VocalScope',
        short_name: '声域视界',
        description: '跨平台高精度人声音高、真声/混声/假声/气声与音域实时检测工具',
        theme_color: '#090B14',
        background_color: '#090B14',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        scope: './',
        lang: 'zh-CN',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 35 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,onnx,wasm,mjs}'],
        globIgnores: ['**/assets/ort-wasm-*.wasm'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        // 让 ORT 内置 URL 与 public/ort 下的显式 wasmPaths 共享同一文件。
        assetFileNames: asset => asset.names.includes('ort-wasm-simd-threaded.wasm')
          ? 'ort/[name][extname]' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  test: {
    environment: 'node',
    globals: true,
  },
});
