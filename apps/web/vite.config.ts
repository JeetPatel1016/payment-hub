import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// In development Vite proxies /api to the API on :3000, stripping the prefix.
// In Docker, nginx does the same (see nginx.conf), so the app always calls /api.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
