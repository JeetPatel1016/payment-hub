import { defineConfig } from 'vitest/config';

// Real Postgres and Redis in throwaway containers (Testcontainers). Needs Docker.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.int.test.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
