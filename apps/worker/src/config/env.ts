import { z } from 'zod';
import { baseEnvSchema, databaseEnvSchema, redisEnvSchema } from '@payment-hub/server-kit';

export const envSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend({
    PORT: z.coerce.number().int().positive().default(3001),
    /** Test-only: lets an event's metadata make processing fail (see ProcessingService). */
    WORKER_FAULT_INJECTION: z.stringbool().default(false),
  });
export type Env = z.infer<typeof envSchema>;
