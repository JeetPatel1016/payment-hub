/**
 * The internal event types every provider event is mapped onto. Anything a
 * provider sends that is not one of these is stored but ignored.
 */
export const NORMALIZED_EVENT_TYPES = [
  'payment.succeeded',
  'payment.failed',
  'refund.created',
  'dispute.opened',
  'subscription.created',
  'subscription.renewed',
  'subscription.canceled',
  'invoice.paid',
] as const;

export type NormalizedEventType = (typeof NORMALIZED_EVENT_TYPES)[number];

/** What the worker needs from a provider event, in provider-neutral terms. */
export interface NormalizedEvent {
  type: NormalizedEventType;
  /** The payment, refund, dispute, subscription or invoice the event is about. */
  objectRef: string;
  /** For refunds and disputes: the payment they belong to. */
  parentRef: string | null;
  customerRef: string | null;
  /** Integer minor units (cents, paise). Never a float. */
  amountMinor: number | null;
  /** ISO 4217, upper case. */
  currency: string | null;
  /** Stripe `metadata` / Razorpay `notes` of the object, as strings. */
  metadata: Record<string, string>;
}
