export type HealthCheckName = 'database' | 'redis';

export interface HealthModuleOptions {
  checks: HealthCheckName[];
}

/** The indicator functions for the configured checks, in order. */
export const HEALTH_CHECKS = Symbol('HEALTH_CHECKS');
