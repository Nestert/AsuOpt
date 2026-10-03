import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@contracts': path.resolve(import.meta.dirname, '../server/src/contracts') }, dedupe: ['react', 'react-dom', 'zod'] },
  server: { host: '127.0.0.1', watch: { ignored: ['**/coverage/**', '**/playwright-report/**', '**/test-results/**'] }, fs: { allow: ['..'] }, proxy: {
    '/api': process.env.ASUOPT_API_PROXY ?? 'http://127.0.0.1:3001',
  } },
  build: { outDir: 'dist', sourcemap: true },
});
