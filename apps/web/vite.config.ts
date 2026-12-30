import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/WorkBot/' : '/',
  build: { outDir: mode === 'pages' ? 'dist-pages' : 'dist' },
  plugins: process.env.VITEST ? [] : [react()],
  css: { postcss: { plugins: [] } },
  server: {
    fs: { strict: true, deny: ['**/.local/**', '**/*.sqlite*', '**/.env*', '**/.git/**'] },
  },
}));
