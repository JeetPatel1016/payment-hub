import { type DynamicModule, Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HEALTH_CHECKS, type HealthCheckName, type HealthModuleOptions } from './health.options.js';
import { HealthController } from './health.controller.js';
import { DatabaseHealthIndicator, RedisHealthIndicator } from './indicators.js';

export type { HealthCheckName, HealthModuleOptions } from './health.options.js';

const INDICATORS = {
  database: DatabaseHealthIndicator,
  redis: RedisHealthIndicator,
} satisfies Record<HealthCheckName, unknown>;

/**
 * GET /health/ready answers 200 when every dependency in `checks` responds,
 * 503 naming the failing ones otherwise. Compose healthchecks use it.
 *
 * Only the requested indicators are registered, so a check whose module
 * (DatabaseModule / RedisModule) is not imported fails at boot.
 */
@Module({})
export class HealthModule {
  static forRoot({ checks }: HealthModuleOptions): DynamicModule {
    const indicators = checks.map((name) => INDICATORS[name]);
    return {
      module: HealthModule,
      imports: [TerminusModule],
      controllers: [HealthController],
      providers: [
        ...indicators,
        {
          provide: HEALTH_CHECKS,
          inject: indicators,
          useFactory: (...instances: { check: () => Promise<unknown> }[]) =>
            instances.map((indicator) => () => indicator.check()),
        },
      ],
    };
  }
}
