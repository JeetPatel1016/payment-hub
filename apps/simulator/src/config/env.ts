import { z } from 'zod';
import { baseEnvSchema } from '@payment-hub/server-kit';

export const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().default(3002),
  /** Where webhooks are sent: the API's base URL. */
  API_URL: z.url().default('http://localhost:3000'),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(16),
});
export type Env = z.infer<typeof envSchema>;
