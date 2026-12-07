import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '../src/health.js';

describe('healthResponseSchema', () => {
  it('accepts a terminus readiness response with a failing component', () => {
    const parsed = healthResponseSchema.parse({
      status: 'error',
      info: { database: { status: 'up' } },
      error: { redis: { status: 'down', message: 'connect ECONNREFUSED' } },
      details: {
        database: { status: 'up' },
        redis: { status: 'down', message: 'connect ECONNREFUSED' },
      },
    });

    expect(parsed.details.redis?.status).toBe('down');
  });

  it('rejects an unknown overall status', () => {
    expect(() => healthResponseSchema.parse({ status: 'degraded', details: {} })).toThrow();
  });
});
