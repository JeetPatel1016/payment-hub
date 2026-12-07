import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { MalformedPayloadError, createStripeAdapter } from '../src/index.js';

const secret = 'whsec_test_secret';
const adapter = createStripeAdapter({ webhookSecret: secret });

const event = {
  id: 'evt_123',
  object: 'event',
  type: 'payment_intent.succeeded',
  created: 1765000000,
};
const body = JSON.stringify(event);

const sign = (payload: string, opts: { secret?: string; timestamp?: number } = {}) => ({
  'stripe-signature': Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: opts.secret ?? secret,
    timestamp: opts.timestamp,
  }),
});

describe('Stripe adapter: signature', () => {
  it('accepts a correctly signed delivery', () => {
    expect(adapter.verifySignature(Buffer.from(body), sign(body))).toEqual({ ok: true });
  });

  it('rejects a body changed after signing', () => {
    const tampered = body.replace('evt_123', 'evt_999');
    expect(adapter.verifySignature(Buffer.from(tampered), sign(body)).ok).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    expect(
      adapter.verifySignature(Buffer.from(body), sign(body, { secret: 'whsec_other' })).ok,
    ).toBe(false);
  });

  it('rejects a signature older than 5 minutes (replay)', () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const result = adapter.verifySignature(
      Buffer.from(body),
      sign(body, { timestamp: tenMinutesAgo }),
    );
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/tolerance/i) });
  });

  it('rejects a delivery without the header', () => {
    expect(adapter.verifySignature(Buffer.from(body), {})).toEqual({
      ok: false,
      reason: 'Missing stripe-signature header',
    });
  });
});

describe('Stripe adapter: envelope', () => {
  it('reads id, type and event time', () => {
    expect(adapter.parseEnvelope(Buffer.from(body), {})).toEqual({
      eventId: 'evt_123',
      type: 'payment_intent.succeeded',
      occurredAt: new Date(1765000000 * 1000),
      payload: event,
    });
  });

  it('rejects a body that is not JSON', () => {
    expect(() => adapter.parseEnvelope(Buffer.from('{not json'), {})).toThrow(
      MalformedPayloadError,
    );
  });

  it('rejects JSON that is not a Stripe event', () => {
    expect(() => adapter.parseEnvelope(Buffer.from('{"type":"x"}'), {})).toThrow(
      /Not a Stripe event/,
    );
  });
});
