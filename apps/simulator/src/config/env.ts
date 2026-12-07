import { z } from 'zod';
import { baseEnvSchema } from '@payment-hub/server-kit';

export const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().default(3002),
});
export type Env = z.infer<typeof envSchema>;
