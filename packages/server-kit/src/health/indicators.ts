import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Redis } from 'ioredis';
import { PrismaService } from '../database.module.js';
import { REDIS } from '../redis.module.js';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly prisma: PrismaService,
  ) {}

  async check(key = 'database') {
    const result = this.indicator.check(key);
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return result.up();
    } catch (err) {
      return result.down({ message: errorMessage(err) });
    }
  }
}

@Injectable()
export class RedisHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async check(key = 'redis') {
    const result = this.indicator.check(key);
    try {
      await this.redis.ping();
      return result.up();
    } catch (err) {
      return result.down({ message: errorMessage(err) });
    }
  }
}
