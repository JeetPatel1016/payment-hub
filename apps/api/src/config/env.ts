import { z } from 'zod';
import { baseEnvSchema, databaseEnvSchema, redisEnvSchema } from '@payment-hub/server-kit';

export const envSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend({ PORT: z.coerce.number().int().positive().default(3000) });
export type Env = z.infer<typeof envSchema>;
