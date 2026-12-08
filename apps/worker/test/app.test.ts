import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { EVENTS_QUEUE, PrismaService, REDIS } from '@payment-hub/server-kit';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EventsProcessor } from '../src/processing/events.processor.js';

// Wiring test: the real AppModule with Postgres and Redis replaced by fakes.
// Live dependencies are exercised by the compose smoke test in CI.
describe('AppModule', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: async () => [1] })
      .overrideProvider(REDIS)
      .useValue({ ping: async () => 'PONG', quit: async () => 'OK' })
      .overrideProvider(getQueueToken(EVENTS_QUEUE))
      .useValue({ add: async () => ({}), addBulk: async () => [] })
      // A plain value has no @Processor metadata, so no BullMQ worker connects.
      .overrideProvider(EventsProcessor)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('checks the database and Redis for readiness', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(Object.keys(res.body.details)).toEqual(['database', 'redis']);
  });
});
