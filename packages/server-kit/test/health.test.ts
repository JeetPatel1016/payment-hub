import { Global, type INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthModule, type HealthCheckName } from '../src/health/health.module.js';
import { PrismaService } from '../src/database.module.js';
import { REDIS } from '../src/redis.module.js';

const prisma = { $queryRaw: vi.fn() };
const redis = { ping: vi.fn() };

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: prisma },
    { provide: REDIS, useValue: redis },
  ],
  exports: [PrismaService, REDIS],
})
class FakeInfraModule {}

async function createApp(checks: HealthCheckName[], withInfra = true): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [HealthModule.forRoot({ checks }), ...(withInfra ? [FakeInfraModule] : [])],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return app;
}

describe('HealthModule', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    vi.resetAllMocks();
  });

  it('is ready when every configured dependency answers', async () => {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    redis.ping.mockResolvedValue('PONG');
    app = await createApp(['database', 'redis']);

    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(res.body.details).toEqual({ database: { status: 'up' }, redis: { status: 'up' } });
  });

  it('returns 503 and names the failing dependency', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    redis.ping.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    app = await createApp(['database', 'redis']);

    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);

    expect(res.body.status).toBe('error');
    expect(res.body.error).toEqual({
      redis: { status: 'down', message: 'connect ECONNREFUSED 127.0.0.1:6379' },
    });
  });

  it('only runs the checks it was configured with', async () => {
    redis.ping.mockResolvedValue('PONG');
    app = await createApp(['redis']);

    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(res.body.details).toEqual({ redis: { status: 'up' } });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('needs no infrastructure when configured with no checks', async () => {
    app = await createApp([], false);

    await request(app.getHttpServer()).get('/health/ready').expect(200);
  });

  it('fails at boot when a configured check has no module behind it', async () => {
    await expect(createApp(['database'], false)).rejects.toThrow(/PrismaService/);
  });
});
