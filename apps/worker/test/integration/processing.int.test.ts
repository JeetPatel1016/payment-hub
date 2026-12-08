import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Prisma, PrismaClient } from '@payment-hub/db';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

// The real worker (BullMQ consumer included) against real Postgres and Redis.
// Events are inserted directly, as the API would have stored them.
let app: INestApplication;
let prisma: PrismaClient;
let queue: Queue;
let processing: import('../../src/processing/processing.service.js').ProcessingService;
let jobOptions: typeof import('@payment-hub/server-kit').processEventJobOptions;

beforeAll(async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    PORT: '3999',
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    WORKER_FAULT_INJECTION: 'true',
  });
  // Imported after the env is set: the config module validates it on import.
  const { AppModule } = await import('../../src/app.module.js');
  const { ProcessingService } = await import('../../src/processing/processing.service.js');
  const kit = await import('@payment-hub/server-kit');

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  prisma = app.get(kit.PrismaService);
  queue = app.get(getQueueToken(kit.EVENTS_QUEUE));
  processing = app.get(ProcessingService);
  jobOptions = kit.processEventJobOptions;
});

afterAll(async () => {
  await app?.close();
});

// ---- helpers

const uid = () => randomUUID().slice(0, 8);

async function storeEvent(
  provider: 'stripe' | 'razorpay',
  type: string,
  payload: object,
  occurredAt = new Date(),
) {
  const event = await prisma.event.create({
    data: {
      provider,
      providerEventId: `evt_${uid()}`,
      type,
      occurredAt,
      payload: payload as Prisma.InputJsonValue,
    },
  });
  return event.id;
}

/** Queues like production, but with short fixed retry delays so tests stay fast. */
async function enqueue(eventId: string) {
  await queue.add(
    'process-event',
    { eventId },
    { ...jobOptions(eventId), backoff: { type: 'fixed', delay: 50 } },
  );
}

async function waitForStatus(eventId: string, status: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    if (event.status === status) return event;
    if (Date.now() > deadline) {
      throw new Error(`Event ${eventId} is ${event.status}, expected ${status}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const attempts = (eventId: string) =>
  prisma.eventAttempt.findMany({ where: { eventId }, orderBy: { number: 'asc' } });

const balance = async (customerRef: string, currency = 'USD') =>
  (
    await prisma.customerBalance.findUnique({
      where: {
        provider_customerRef_currency: { provider: 'stripe', customerRef, currency },
      },
    })
  )?.balanceMinor;

const stripePayment = (pi: string, customer: string, metadata: Record<string, string> = {}) => ({
  data: {
    object: {
      id: pi,
      amount: 2000,
      amount_received: 2000,
      currency: 'usd',
      customer,
      metadata,
    },
  },
});

// ---- tests

describe('processing', () => {
  it('turns a payment into a paid order and a customer balance', async () => {
    const pi = `pi_${uid()}`;
    const customer = `cus_${uid()}`;
    const id = await storeEvent('stripe', 'payment_intent.succeeded', stripePayment(pi, customer));

    await enqueue(id);
    const event = await waitForStatus(id, 'processed');

    expect(event).toMatchObject({
      normalizedType: 'payment.succeeded',
      objectRef: pi,
      amountMinor: 2000n,
      attempts: 1,
    });
    expect(
      await prisma.order.findUnique({
        where: { provider_paymentRef: { provider: 'stripe', paymentRef: pi } },
      }),
    ).toMatchObject({ status: 'paid', amountMinor: 2000n, currency: 'USD' });
    expect(await balance(customer)).toBe(2000n);
  });

  it('applies an event once, however many times it is processed at the same moment', async () => {
    const customer = `cus_${uid()}`;
    const id = await storeEvent(
      'stripe',
      'payment_intent.succeeded',
      stripePayment(`pi_${uid()}`, customer),
    );

    const results = await Promise.all(Array.from({ length: 5 }, () => processing.process(id)));

    expect(results.sort()).toEqual(['processed', 'skipped', 'skipped', 'skipped', 'skipped']);
    expect(await balance(customer)).toBe(2000n);
    expect(await attempts(id)).toHaveLength(1);
  });

  it('parks a refund that arrives before its payment, then applies it when the payment lands', async () => {
    const pi = `pi_${uid()}`;
    const customer = `cus_${uid()}`;
    const refundId = await storeEvent('stripe', 'refund.created', {
      data: {
        object: {
          id: `re_${uid()}`,
          amount: 500,
          currency: 'usd',
          payment_intent: pi,
          metadata: {},
        },
      },
    });

    await enqueue(refundId);
    const parked = await waitForStatus(refundId, 'parked');
    expect(parked.parentRef).toBe(pi);

    const paymentId = await storeEvent(
      'stripe',
      'payment_intent.succeeded',
      stripePayment(pi, customer),
    );
    await enqueue(paymentId);
    await waitForStatus(paymentId, 'processed');
    await waitForStatus(refundId, 'processed'); // woken by the payment, not the sweep

    expect(
      await prisma.order.findUnique({
        where: { provider_paymentRef: { provider: 'stripe', paymentRef: pi } },
      }),
    ).toMatchObject({ status: 'partially_refunded', refundedMinor: 500n });
    expect(await balance(customer)).toBe(1500n);
    expect((await attempts(refundId)).map((a) => a.outcome)).toEqual(['parked', 'processed']);
  });

  it('ignores a subscription update older than the state already applied', async () => {
    const sub = `sub_${uid()}`;
    const payload = { data: { object: { id: sub, customer: 'cus_1', metadata: {} } } };
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 12, minute));

    const created = await storeEvent('stripe', 'customer.subscription.created', payload, at(0));
    const canceled = await storeEvent('stripe', 'customer.subscription.deleted', payload, at(10));
    // A renewal from minute 5 that is delivered last.
    const renewed = await storeEvent(
      'stripe',
      'invoice.paid',
      {
        data: {
          object: {
            id: `in_${uid()}`,
            customer: 'cus_1',
            amount_paid: 900,
            currency: 'usd',
            billing_reason: 'subscription_cycle',
            subscription: sub,
          },
        },
      },
      at(5),
    );

    for (const id of [created, canceled, renewed]) {
      await processing.process(id);
    }

    const stale = await prisma.event.findUniqueOrThrow({ where: { id: renewed } });
    expect(stale.status).toBe('ignored');
    expect((await attempts(renewed))[0]!.detail).toMatch(/^Stale/);
    expect(
      await prisma.subscription.findUnique({
        where: { provider_subscriptionRef: { provider: 'stripe', subscriptionRef: sub } },
      }),
    ).toMatchObject({ status: 'canceled', lastEventAt: at(10) });
  });

  it('retries a failing event and applies it exactly once when it succeeds', async () => {
    const customer = `cus_${uid()}`;
    // Fault injected after the effects: the failed attempts must roll them back.
    const id = await storeEvent(
      'stripe',
      'payment_intent.succeeded',
      stripePayment(`pi_${uid()}`, customer, { hub_fail_attempts: '2' }),
    );

    await enqueue(id);
    const event = await waitForStatus(id, 'processed');

    expect(event).toMatchObject({ attempts: 3, lastError: null });
    expect((await attempts(id)).map((a) => a.outcome)).toEqual(['failed', 'failed', 'processed']);
    expect(await balance(customer)).toBe(2000n);
  });

  it('moves an event that keeps failing to the DLQ with its last error', async () => {
    const customer = `cus_${uid()}`;
    const id = await storeEvent(
      'stripe',
      'payment_intent.succeeded',
      stripePayment(`pi_${uid()}`, customer, { hub_fail_attempts: '99' }),
    );

    await enqueue(id);
    const event = await waitForStatus(id, 'dead');

    expect(event.attempts).toBe(5);
    expect(event.lastError).toMatch(/Injected fault: attempt 5/);
    expect((await attempts(id)).map((a) => a.outcome)).toEqual([
      'failed',
      'failed',
      'failed',
      'failed',
      'dead',
    ]);
    expect(await balance(customer)).toBeUndefined();
  });

  it('sends a handled type with an unreadable payload straight to the DLQ', async () => {
    const id = await storeEvent('stripe', 'payment_intent.succeeded', { data: { object: {} } });

    await enqueue(id);
    const event = await waitForStatus(id, 'dead');

    expect(event.attempts).toBe(1);
    expect(event.lastError).toMatch(/Unexpected payment_intent.succeeded object/);
  });

  it('ignores event types the hub does not handle', async () => {
    const id = await storeEvent('stripe', 'charge.updated', { data: { object: { id: 'ch_1' } } });

    await expect(processing.process(id)).resolves.toBe('ignored');
    expect((await attempts(id))[0]!.detail).toBe('stripe charge.updated is not handled');
  });

  it('processes Razorpay events through the same pipeline', async () => {
    const pay = `pay_${uid()}`;
    const id = await storeEvent('razorpay', 'payment.captured', {
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: pay, amount: 50000, currency: 'INR', customer_id: 'cust_1', notes: [] },
        },
      },
    });

    await enqueue(id);
    await waitForStatus(id, 'processed');

    expect(
      await prisma.order.findUnique({
        where: { provider_paymentRef: { provider: 'razorpay', paymentRef: pay } },
      }),
    ).toMatchObject({ status: 'paid', amountMinor: 50000n, currency: 'INR' });
  });
});
