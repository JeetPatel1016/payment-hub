import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { signRazorpay } from '@payment-hub/providers';
import { EVENTS_QUEUE, PrismaService } from '@payment-hub/server-kit';
import type { Queue } from 'bullmq';
import Stripe from 'stripe';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

const STRIPE_SECRET = 'whsec_integration_secret';
const RAZORPAY_SECRET = 'razorpay_integration_secret';

// AppModule validates the environment on import, so set it first.
Object.assign(process.env, {
  PORT: '3999',
  LOG_LEVEL: 'fatal', // keep request logs out of the test output
  DATABASE_URL: inject('databaseUrl'),
  REDIS_URL: inject('redisUrl'),
  STRIPE_WEBHOOK_SECRET: STRIPE_SECRET,
  RAZORPAY_WEBHOOK_SECRET: RAZORPAY_SECRET,
});
const { AppModule } = await import('../../src/app.module.js');
const { configureApp } = await import('../../src/app.setup.js');

function stripeDelivery(eventId: string) {
  const body = JSON.stringify({
    id: eventId,
    object: 'event',
    type: 'payment_intent.succeeded',
    created: 1765000000,
    data: { object: { id: 'pi_123', amount: 2500, currency: 'usd' } },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret: STRIPE_SECRET,
  });
  const headers: Record<string, string> = { 'stripe-signature': signature };
  return { body, headers };
}

function razorpayDelivery(eventId: string, body = razorpayBody()) {
  return {
    body,
    headers: {
      'x-razorpay-signature': signRazorpay(body, RAZORPAY_SECRET),
      'x-razorpay-event-id': eventId,
    },
  };
}

function razorpayBody() {
  return JSON.stringify({
    entity: 'event',
    account_id: 'acc_test',
    event: 'payment.captured',
    contains: ['payment'],
    payload: { payment: { entity: { id: 'pay_123', amount: 50000, currency: 'INR' } } },
    created_at: 1765000000,
  });
}

describe('POST /webhooks/:provider', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let queue: Queue;

  const post = (provider: string, delivery: { body: string; headers: Record<string, string> }) =>
    request(app.getHttpServer())
      .post(`/webhooks/${provider}`)
      .set({ 'content-type': 'application/json', ...delivery.headers })
      .send(delivery.body);

  const outcomes = async () =>
    (await prisma.rawEvent.findMany({ orderBy: { receivedAt: 'asc' } })).map((r) => r.outcome);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(getQueueToken(EVENTS_QUEUE));
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await prisma.$executeRaw`TRUNCATE raw_events, event_attempts, events`;
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('stores a Stripe event, records the delivery and enqueues one job keyed by event id', async () => {
    const delivery = stripeDelivery('evt_stripe_1');
    delivery.headers.authorization = 'Bearer not-for-the-audit-log';

    const res = await post('stripe', delivery).expect(200);

    expect(res.body).toEqual({ outcome: 'accepted', eventId: expect.any(String) });
    const event = await prisma.event.findUniqueOrThrow({ where: { id: res.body.eventId } });
    expect(event).toMatchObject({
      provider: 'stripe',
      providerEventId: 'evt_stripe_1',
      type: 'payment_intent.succeeded',
      status: 'received',
      occurredAt: new Date(1765000000 * 1000),
    });
    const [raw] = await prisma.rawEvent.findMany();
    expect(raw).toMatchObject({ outcome: 'accepted', eventId: event.id, body: delivery.body });
    expect(raw!.headers).toHaveProperty('stripe-signature');
    expect(raw!.headers).not.toHaveProperty('authorization');
    expect(await queue.getJob(event.id)).toMatchObject({ data: { eventId: event.id } });
  });

  it('delivers the same Razorpay event 5 times: 1 event, 4 duplicates, 1 job', async () => {
    const delivery = razorpayDelivery('evt_rzp_dup');

    const responses = [];
    for (let i = 0; i < 5; i++) responses.push((await post('razorpay', delivery).expect(200)).body);

    expect(responses.map((r) => r.outcome)).toEqual([
      'accepted',
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ]);
    expect(new Set(responses.map((r) => r.eventId)).size).toBe(1);
    expect(await prisma.event.count()).toBe(1);
    expect(await outcomes()).toEqual([
      'accepted',
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ]);
    expect(await queue.count()).toBe(1);
  });

  it('dedupes concurrent deliveries of one event through the unique index', async () => {
    const delivery = razorpayDelivery('evt_rzp_race');

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => post('razorpay', delivery).expect(200)),
    );

    const accepted = responses.filter((r) => r.body.outcome === 'accepted');
    expect(accepted).toHaveLength(1);
    expect(await prisma.event.count()).toBe(1);
    expect(await prisma.rawEvent.count({ where: { outcome: 'duplicate' } })).toBe(9);
    expect(await queue.count()).toBe(1);
  });

  it('rejects a bad signature with 400, records it, and never stores or enqueues an event', async () => {
    const delivery = razorpayDelivery('evt_rzp_forged');
    delivery.headers['x-razorpay-signature'] = signRazorpay(delivery.body, 'attacker_guess_secret');

    const res = await post('razorpay', delivery).expect(400);

    expect(res.body).toEqual({ outcome: 'invalid_signature' });
    const [raw] = await prisma.rawEvent.findMany();
    expect(raw).toMatchObject({
      outcome: 'invalid_signature',
      providerEventId: null,
      eventId: null,
      rejectReason: 'Signature does not match',
    });
    expect(await prisma.event.count()).toBe(0);
    expect(await queue.count()).toBe(0);
  });

  it('rejects a correctly signed but unparseable body with 400 and records it', async () => {
    const res = await post('razorpay', razorpayDelivery('evt_rzp_bad', '{"truncated":')).expect(
      400,
    );

    expect(res.body).toEqual({ outcome: 'malformed' });
    expect(await outcomes()).toEqual(['malformed']);
    expect(await prisma.event.count()).toBe(0);
  });

  it('returns 404 for an unknown provider and records nothing', async () => {
    await post('acme', razorpayDelivery('evt_x')).expect(404);

    expect(await prisma.rawEvent.count()).toBe(0);
  });

  it('still answers 200 when enqueueing fails, leaving the event for the sweep', async () => {
    vi.spyOn(queue, 'add').mockRejectedValueOnce(new Error('Redis unavailable'));

    const res = await post('razorpay', razorpayDelivery('evt_rzp_noqueue')).expect(200);

    expect(res.body.outcome).toBe('accepted');
    expect(await prisma.event.findUniqueOrThrow({ where: { id: res.body.eventId } })).toMatchObject(
      {
        status: 'received',
      },
    );
    expect(await queue.count()).toBe(0);
  });
});
