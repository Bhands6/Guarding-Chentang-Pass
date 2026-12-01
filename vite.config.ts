import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径，dist 可直接用 file:// 或任意子目录托管
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});
