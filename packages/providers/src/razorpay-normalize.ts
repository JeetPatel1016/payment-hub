import type { NormalizedEvent } from '@payment-hub/shared';
import { z } from 'zod';
import { metadataSchema, parseShape, type Normalizer } from './types.js';

/** Razorpay puts each object under `payload.<kind>.entity`. */
const entityOf = <T extends z.ZodType>(
  payload: unknown,
  kind: string,
  schema: T,
  type: string,
): z.infer<T> => {
  const wrapper = z.object({ payload: z.object({ [kind]: z.object({ entity: z.unknown() }) }) });
  const entity = parseShape(wrapper, payload, `${type} payload`).payload[kind]?.entity;
  return parseShape(schema, entity, `${type} ${kind}`);
};

const payment = z.object({
  id: z.string().startsWith('pay_'),
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  customer_id: z.string().nullish(),
  notes: metadataSchema,
});

/** Refunds and disputes: both point at the payment they belong to. */
const paymentChild = z.object({
  id: z.string(),
  payment_id: z.string().startsWith('pay_'),
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  notes: metadataSchema,
});

const subscription = z.object({
  id: z.string().startsWith('sub_'),
  customer_id: z.string().nullish(),
  notes: metadataSchema,
});

const invoice = z.object({
  id: z.string().startsWith('inv_'),
  customer_id: z.string().nullish(),
  amount_paid: z.number().int().nonnegative(),
  currency: z.string().length(3),
  notes: metadataSchema,
});

const SUBSCRIPTION_TYPES = {
  'subscription.activated': 'subscription.created',
  'subscription.charged': 'subscription.renewed',
  'subscription.cancelled': 'subscription.canceled',
} as const;

export const normalizeRazorpay: Normalizer = (type, payload): NormalizedEvent | null => {
  switch (type) {
    case 'payment.captured':
    case 'payment.failed': {
      const pay = entityOf(payload, 'payment', payment, type);
      return {
        type: type === 'payment.captured' ? 'payment.succeeded' : 'payment.failed',
        objectRef: pay.id,
        parentRef: null,
        customerRef: pay.customer_id ?? null,
        amountMinor: pay.amount,
        currency: pay.currency.toUpperCase(),
        metadata: pay.notes,
      };
    }
    case 'refund.created':
    case 'payment.dispute.created': {
      const refund = type === 'refund.created';
      const child = entityOf(payload, refund ? 'refund' : 'dispute', paymentChild, type);
      return {
        type: refund ? 'refund.created' : 'dispute.opened',
        objectRef: child.id,
        parentRef: child.payment_id,
        customerRef: null, // taken from the order when the effect is applied
        amountMinor: child.amount,
        currency: child.currency.toUpperCase(),
        metadata: child.notes,
      };
    }
    case 'subscription.activated':
    case 'subscription.charged':
    case 'subscription.cancelled': {
      const sub = entityOf(payload, 'subscription', subscription, type);
      return {
        type: SUBSCRIPTION_TYPES[type],
        objectRef: sub.id,
        parentRef: null,
        customerRef: sub.customer_id ?? null,
        amountMinor: null,
        currency: null,
        metadata: sub.notes,
      };
    }
    case 'invoice.paid': {
      const inv = entityOf(payload, 'invoice', invoice, type);
      return {
        type: 'invoice.paid',
        objectRef: inv.id,
        parentRef: null,
        customerRef: inv.customer_id ?? null,
        amountMinor: inv.amount_paid,
        currency: inv.currency.toUpperCase(),
        metadata: inv.notes,
      };
    }
    default:
      return null;
  }
};
