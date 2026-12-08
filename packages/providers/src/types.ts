import type { NormalizedEvent } from '@payment-hub/shared';
import { z } from 'zod';

export const PROVIDER_NAMES = ['stripe', 'razorpay'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export const isProviderName = (value: string): value is ProviderName =>
  (PROVIDER_NAMES as readonly string[]).includes(value);

/** Lower-cased header names, as Node gives them. */
export type WebhookHeaders = Record<string, string | string[] | undefined>;

/** The minimum every provider's delivery must yield before it can be stored as an event. */
export interface Envelope {
  /** The provider's unique event id: the dedupe key, together with the provider name. */
  eventId: string;
  /** The provider's own event type, e.g. `payment_intent.succeeded` or `payment.captured`. */
  type: string;
  /** When the provider says the event happened (used for ordering in milestone 3). */
  occurredAt: Date;
  payload: unknown;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export interface ProviderAdapter {
  readonly name: ProviderName;
  /** Checks the signature against the exact bytes received. Never throws. */
  verifySignature(rawBody: Buffer, headers: WebhookHeaders): VerifyResult;
  /** Reads the envelope. Throws MalformedPayloadError if the delivery has no usable id, type or time. */
  parseEnvelope(rawBody: Buffer, headers: WebhookHeaders): Envelope;
}

export class MalformedPayloadError extends Error {
  override readonly name = 'MalformedPayloadError';
}

/**
 * Maps one provider event to the internal model. Returns null for event types
 * the hub does not handle; throws MalformedPayloadError if a handled type does
 * not have the expected shape (retrying cannot fix that).
 */
export type Normalizer = (type: string, payload: unknown) => NormalizedEvent | null;

/**
 * Stripe `metadata` / Razorpay `notes`. Razorpay sends an empty array instead
 * of an empty object, and either may be missing.
 */
export const metadataSchema = z
  .union([z.record(z.string(), z.coerce.string()), z.array(z.unknown())])
  .nullish()
  .transform((value): Record<string, string> => (value && !Array.isArray(value) ? value : {}));

export function parseShape<T extends z.ZodType>(
  schema: T,
  value: unknown,
  what: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new MalformedPayloadError(`Unexpected ${what}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export function singleHeader(headers: WebhookHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function parseJson(rawBody: Buffer): unknown {
  try {
    return JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new MalformedPayloadError('Body is not valid JSON');
  }
}
