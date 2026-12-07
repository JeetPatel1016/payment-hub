import { describe, expect, it } from 'vitest';
import { MalformedPayloadError, createRazorpayAdapter, signRazorpay } from '../src/index.js';

const secret = 'razorpay_test_secret';
const adapter = createRazorpayAdapter({ webhookSecret: secret });

const event = {
  entity: 'event',
  account_id: 'acc_test',
  event: 'payment.captured',
  contains: ['payment'],
  payload: { payment: { entity: { id: 'pay_123', amount: 50000, currency: 'INR' } } },
  created_at: 1765000000,
};
const body = JSON.stringify(event);
const headers = (overrides: Record<string, string> = {}) => ({
  'x-razorpay-signature': signRazorpay(body, secret),
  'x-razorpay-event-id': 'evt_rzp_1',
  ...overrides,
});

describe('Razorpay adapter: signature', () => {
  it('accepts a correctly signed delivery', () => {
    expect(adapter.verifySignature(Buffer.from(body), headers())).toEqual({ ok: true });
  });

  it('rejects a body changed after signing', () => {
    const tampered = body.replace('50000', '5000000');
    expect(adapter.verifySignature(Buffer.from(tampered), headers()).ok).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    const forged = headers({ 'x-razorpay-signature': signRazorpay(body, 'other_secret') });
    expect(adapter.verifySignature(Buffer.from(body), forged).ok).toBe(false);
  });

  it('rejects a signature that is not hex of the right length', () => {
    const garbage = headers({ 'x-razorpay-signature': 'abc' });
    expect(adapter.verifySignature(Buffer.from(body), garbage).ok).toBe(false);
  });

  it('rejects a delivery without the header', () => {
    expect(adapter.verifySignature(Buffer.from(body), {})).toEqual({
      ok: false,
      reason: 'Missing x-razorpay-signature header',
    });
  });
});

describe('Razorpay adapter: envelope', () => {
  it('takes the event id from the header and type and time from the body', () => {
    expect(adapter.parseEnvelope(Buffer.from(body), headers())).toEqual({
      eventId: 'evt_rzp_1',
      type: 'payment.captured',
      occurredAt: new Date(1765000000 * 1000),
      payload: event,
    });
  });

  it('rejects a delivery without the event id header', () => {
    const withoutId = { 'x-razorpay-signature': signRazorpay(body, secret) };
    expect(() => adapter.parseEnvelope(Buffer.from(body), withoutId)).toThrow(
      /Missing x-razorpay-event-id/,
    );
  });

  it('rejects a body that is not JSON', () => {
    expect(() => adapter.parseEnvelope(Buffer.from('nope'), headers())).toThrow(
      MalformedPayloadError,
    );
  });

  it('rejects JSON that is not a Razorpay event', () => {
    expect(() => adapter.parseEnvelope(Buffer.from('{"event":"x"}'), headers())).toThrow(
      /Not a Razorpay event/,
    );
  });
});
