import { z } from 'zod';

/**
 * Shape of the readiness response returned by every backend service
 * (the @nestjs/terminus format). The dashboard parses it with this schema.
 */
const componentSchema = z
  .object({
    status: z.enum(['up', 'down']),
    message: z.string().optional(),
  })
  .loose();

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error', 'shutting_down']),
  info: z.record(z.string(), componentSchema).optional(),
  error: z.record(z.string(), componentSchema).optional(),
  details: z.record(z.string(), componentSchema),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type HealthComponent = z.infer<typeof componentSchema>;
