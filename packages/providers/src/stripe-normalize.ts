import type { NormalizedEvent } from '@payment-hub/shared';
import { z } from 'zod';
import { metadataSchema, parseShape, type Normalizer } from './types.js';

/** Stripe wraps the object in `data.object`. */
const wrapper = z.object({ data: z.object({ object: z.unknown() }) });
const objectOf = <T extends z.ZodType>(payload: unknown, schema: T, type: string): z.infer<T> =>
  parseShape(schema, parseShape(wrapper, payload, `${type} payload`).data.object, `${type} object`);

const paymentIntent = z.object({
  id: z.string().startsWith('pi_'),
  amount: z.number().int().nonnegative(),
  amount_received: z.number().int().nonnegative(),
  currency: z.string().length(3),
  customer: z.string().nullish(),
  metadata: metadataSchema,
});

/** Refunds and disputes: both point at the PaymentIntent they belong to. */
const paymentChild = z.object({
  id: z.string(),
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  payment_intent: z.string().startsWith('pi_'),
  metadata: metadataSchema,
});

const subscription = z.object({
  id: z.string().startsWith('sub_'),
  customer: z.string().nullish(),
  metadata: metadataSchema,
});

const invoice = z.object({
  id: z.string().startsWith('in_'),
  customer: z.string().nullish(),
  amount_paid: z.number().int().nonnegative(),
  currency: z.string().length(3),
  billing_reason: z.string().nullish(),
  // Older API versions put the subscription here, newer ones under `parent`.
  subscription: z.string().nullish(),
  parent: z
    .object({ subscription_details: z.object({ subscription: z.string() }).nullish() })
    .nullish(),
  metadata: metadataSchema,
});

const money = (amount: number, currency: string) => ({
  amountMinor: amount,
  currency: currency.toUpperCase(),
});

export const normalizeStripe: Normalizer = (type, payload): NormalizedEvent | null => {
  switch (type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed': {
      const pi = objectOf(payload, paymentIntent, type);
      const succeeded = type === 'payment_intent.succeeded';
      return {
        type: succeeded ? 'payment.succeeded' : 'payment.failed',
        objectRef: pi.id,
        parentRef: null,
        customerRef: pi.customer ?? null,
        ...money(succeeded ? pi.amount_received : pi.amount, pi.currency),
        metadata: pi.metadata,
      };
    }
    case 'refund.created':
    case 'charge.dispute.created': {
      const child = objectOf(payload, paymentChild, type);
      return {
        type: type === 'refund.created' ? 'refund.created' : 'dispute.opened',
        objectRef: child.id,
        parentRef: child.payment_intent,
        customerRef: null, // taken from the order when the effect is applied
        ...money(child.amount, child.currency),
        metadata: child.metadata,
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.deleted': {
      const sub = objectOf(payload, subscription, type);
      return {
        type:
          type === 'customer.subscription.created'
            ? 'subscription.created'
            : 'subscription.canceled',
        objectRef: sub.id,
        parentRef: null,
        customerRef: sub.customer ?? null,
        amountMinor: null,
        currency: null,
        metadata: sub.metadata,
      };
    }
    case 'invoice.paid': {
      const inv = objectOf(payload, invoice, type);
      const subscriptionRef = inv.subscription ?? inv.parent?.subscription_details?.subscription;
      const renewal = inv.billing_reason === 'subscription_cycle' && subscriptionRef;
      return {
        type: renewal ? 'subscription.renewed' : 'invoice.paid',
        objectRef: renewal ? subscriptionRef : inv.id,
        parentRef: null,
        customerRef: inv.customer ?? null,
        ...money(inv.amount_paid, inv.currency),
        metadata: inv.metadata,
      };
    }
    default:
      return null;
  }
};
