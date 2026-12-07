import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // AppModule validates the environment when it is imported.
    env: { PORT: '3999', RAZORPAY_WEBHOOK_SECRET: 'razorpay_test_secret_0123' },
  },
});
