import { describe, expect, it } from 'vitest';
import { MalformedPayloadError, normalizeRazorpay, normalizeStripe } from '../src/index.js';

/** Stripe events wrap the object in `data.object`. */
const stripe = (object: object) => ({ data: { object } });
/** Razorpay events put each object under `payload.<kind>.entity`. */
const razorpay = (objects: Record<string, object>) => ({
  payload: Object.fromEntries(Object.entries(objects).map(([k, entity]) => [k, { entity }])),
});

const paymentIntent = {
  id: 'pi_1',
  amount: 2000,
  amount_received: 2000,
  currency: 'usd',
  customer: 'cus_1',
  metadata: { order: '42' },
};
const rzpPayment = {
  id: 'pay_1',
  amount: 50000,
  currency: 'INR',
  customer_id: 'cust_1',
  notes: [], // Razorpay sends an empty array for empty notes
};

describe('normalizeStripe', () => {
  it('maps a succeeded PaymentIntent to payment.succeeded', () => {
    expect(normalizeStripe('payment_intent.succeeded', stripe(paymentIntent))).toEqual({
      type: 'payment.succeeded',
      objectRef: 'pi_1',
      parentRef: null,
      customerRef: 'cus_1',
      amountMinor: 2000,
      currency: 'USD',
      metadata: { order: '42' },
    });
  });

  it('maps a failed PaymentIntent to payment.failed with the attempted amount', () => {
    const failed = { ...paymentIntent, amount_received: 0 };
    expect(normalizeStripe('payment_intent.payment_failed', stripe(failed))).toMatchObject({
      type: 'payment.failed',
      amountMinor: 2000,
    });
  });

  it.each([
    ['refund.created', 're_1', 'refund.created'],
    ['charge.dispute.created', 'dp_1', 'dispute.opened'],
  ])('maps %s to %s, pointing at its PaymentIntent', (type, id, normalized) => {
    const child = { id, amount: 500, currency: 'usd', payment_intent: 'pi_1', metadata: {} };
    expect(normalizeStripe(type, stripe(child))).toEqual({
      type: normalized,
      objectRef: id,
      parentRef: 'pi_1',
      customerRef: null,
      amountMinor: 500,
      currency: 'USD',
      metadata: {},
    });
  });

  it.each([
    ['customer.subscription.created', 'subscription.created'],
    ['customer.subscription.deleted', 'subscription.canceled'],
  ])('maps %s to %s', (type, normalized) => {
    const sub = { id: 'sub_1', customer: 'cus_1', metadata: {} };
    expect(normalizeStripe(type, stripe(sub))).toMatchObject({
      type: normalized,
      objectRef: 'sub_1',
      customerRef: 'cus_1',
      amountMinor: null,
    });
  });

  const invoice = {
    id: 'in_1',
    customer: 'cus_1',
    amount_paid: 900,
    currency: 'usd',
    metadata: {},
  };

  it('maps a subscription-cycle invoice to subscription.renewed (either API shape)', () => {
    const legacy = { ...invoice, billing_reason: 'subscription_cycle', subscription: 'sub_1' };
    const current = {
      ...invoice,
      billing_reason: 'subscription_cycle',
      parent: { subscription_details: { subscription: 'sub_1' } },
    };
    for (const inv of [legacy, current]) {
      expect(normalizeStripe('invoice.paid', stripe(inv))).toMatchObject({
        type: 'subscription.renewed',
        objectRef: 'sub_1',
        amountMinor: 900,
      });
    }
  });

  it('maps any other paid invoice to invoice.paid', () => {
    const manual = { ...invoice, billing_reason: 'manual' };
    expect(normalizeStripe('invoice.paid', stripe(manual))).toMatchObject({
      type: 'invoice.paid',
      objectRef: 'in_1',
    });
  });

  it('returns null for types the hub does not handle', () => {
    expect(normalizeStripe('charge.updated', stripe({ id: 'ch_1' }))).toBeNull();
  });

  it('rejects a handled type with an unexpected shape', () => {
    const noAmount = { ...paymentIntent, amount_received: undefined };
    expect(() => normalizeStripe('payment_intent.succeeded', stripe(noAmount))).toThrow(
      MalformedPayloadError,
    );
  });
});

describe('normalizeRazorpay', () => {
  it('maps payment.captured to payment.succeeded, with empty notes as {}', () => {
    expect(normalizeRazorpay('payment.captured', razorpay({ payment: rzpPayment }))).toEqual({
      type: 'payment.succeeded',
      objectRef: 'pay_1',
      parentRef: null,
      customerRef: 'cust_1',
      amountMinor: 50000,
      currency: 'INR',
      metadata: {},
    });
  });

  it('maps payment.failed and keeps notes as metadata', () => {
    const withNotes = { ...rzpPayment, notes: { hub_fail_attempts: 2 } };
    expect(normalizeRazorpay('payment.failed', razorpay({ payment: withNotes }))).toMatchObject({
      type: 'payment.failed',
      metadata: { hub_fail_attempts: '2' },
    });
  });

  it.each([
    ['refund.created', 'refund', 'rfnd_1', 'refund.created'],
    ['payment.dispute.created', 'dispute', 'disp_1', 'dispute.opened'],
  ])('maps %s to its payment', (type, kind, id, normalized) => {
    const child = { id, payment_id: 'pay_1', amount: 10000, currency: 'INR' };
    expect(normalizeRazorpay(type, razorpay({ [kind]: child, payment: rzpPayment }))).toEqual({
      type: normalized,
      objectRef: id,
      parentRef: 'pay_1',
      customerRef: null,
      amountMinor: 10000,
      currency: 'INR',
      metadata: {},
    });
  });

  it.each([
    ['subscription.activated', 'subscription.created'],
    ['subscription.charged', 'subscription.renewed'],
    ['subscription.cancelled', 'subscription.canceled'],
  ])('maps %s to %s', (type, normalized) => {
    const sub = { id: 'sub_1', customer_id: 'cust_1', notes: [] };
    expect(normalizeRazorpay(type, razorpay({ subscription: sub }))).toMatchObject({
      type: normalized,
      objectRef: 'sub_1',
      customerRef: 'cust_1',
    });
  });

  it('maps invoice.paid', () => {
    const inv = { id: 'inv_1', customer_id: 'cust_1', amount_paid: 9900, currency: 'INR' };
    expect(normalizeRazorpay('invoice.paid', razorpay({ invoice: inv }))).toMatchObject({
      type: 'invoice.paid',
      objectRef: 'inv_1',
      amountMinor: 9900,
    });
  });

  it('returns null for types the hub does not handle', () => {
    expect(normalizeRazorpay('order.paid', razorpay({ order: { id: 'order_1' } }))).toBeNull();
  });

  it('rejects a handled type whose entity is missing', () => {
    expect(() => normalizeRazorpay('refund.created', razorpay({ payment: rzpPayment }))).toThrow(
      /Unexpected refund.created payload/,
    );
  });
});
