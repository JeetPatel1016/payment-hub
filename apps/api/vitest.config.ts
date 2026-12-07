import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**'],
    // AppModule validates the environment when it is imported.
    env: {
      PORT: '3999',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      STRIPE_WEBHOOK_SECRET: 'whsec_test_secret',
      RAZORPAY_WEBHOOK_SECRET: 'razorpay_test_secret_0123',
    },
  },
});
