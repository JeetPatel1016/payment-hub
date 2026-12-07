import path from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { z } from 'zod';

/** Variables every backend service understands. Apps extend this schema. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  PORT: z.coerce.number().int().positive(),
});
export type BaseEnv = z.infer<typeof baseEnvSchema>;

export const databaseEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export const redisEnvSchema = z.object({
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

/**
 * Global ConfigModule that validates the environment with a Zod schema at boot,
 * so a misconfigured service fails immediately with every problem listed.
 *
 * Locally, values come from the repo-root .env (pnpm runs scripts from the app
 * folder, two levels down). In containers they come from the environment.
 */
export function createConfigModule(schema: z.ZodType) {
  return ConfigModule.forRoot({
    isGlobal: true,
    cache: true,
    envFilePath: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    validate: (raw) => {
      const result = schema.safeParse(raw);
      if (!result.success) {
        throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
      }
      return result.data as Record<string, unknown>;
    },
  });
}
