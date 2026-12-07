import { healthResponseSchema, type HealthResponse } from '@payment-hub/shared';

/**
 * Readiness answers 200 when healthy and 503 when a dependency is down.
 * Both carry a body worth showing, so only a missing or malformed body is an error.
 */
export async function fetchReadiness(): Promise<HealthResponse> {
  const res = await fetch('/api/health/ready');
  const body: unknown = await res.json().catch(() => null);
  const parsed = healthResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(`API unreachable (HTTP ${res.status})`);
  }
  return parsed.data;
}
