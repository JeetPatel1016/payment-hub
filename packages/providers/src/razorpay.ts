import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  MalformedPayloadError,
  parseJson,
  singleHeader,
  type ProviderAdapter,
  type VerifyResult,
  type WebhookHeaders,
} from './types.js';

export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';

const envelopeSchema = z.object({
  entity: z.literal('event'),
  event: z.string().min(1),
  created_at: z.number().int().positive(),
});

/** Hex HMAC-SHA256 of the raw body, keyed with the webhook secret. */
export function signRazorpay(rawBody: string | Buffer, webhookSecret: string): string {
  return createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

/**
 * Razorpay differs from Stripe in two ways that matter here:
 * - The signature covers the body only, with no timestamp, so there is no
 *   replay window. A captured delivery verifies forever; the unique event id
 *   is what stops it being processed twice.
 * - The event id arrives in the `x-razorpay-event-id` header, not the body.
 *   Razorpay keeps it the same across retries and replays.
 */
export function createRazorpayAdapter({
  webhookSecret,
}: {
  webhookSecret: string;
}): ProviderAdapter {
  return {
    name: 'razorpay',

    verifySignature(rawBody: Buffer, headers: WebhookHeaders): VerifyResult {
      const received = singleHeader(headers, RAZORPAY_SIGNATURE_HEADER);
      if (!received) return { ok: false, reason: `Missing ${RAZORPAY_SIGNATURE_HEADER} header` };
      const expected = Buffer.from(signRazorpay(rawBody, webhookSecret), 'hex');
      const actual = Buffer.from(received, 'hex');
      // timingSafeEqual throws on unequal lengths, so check that first.
      const ok = actual.length === expected.length && timingSafeEqual(actual, expected);
      return ok ? { ok: true } : { ok: false, reason: 'Signature does not match' };
    },

    parseEnvelope(rawBody: Buffer, headers: WebhookHeaders) {
      const eventId = singleHeader(headers, RAZORPAY_EVENT_ID_HEADER);
      if (!eventId) throw new MalformedPayloadError(`Missing ${RAZORPAY_EVENT_ID_HEADER} header`);
      const payload = parseJson(rawBody);
      const parsed = envelopeSchema.safeParse(payload);
      if (!parsed.success) {
        throw new MalformedPayloadError(`Not a Razorpay event: ${z.prettifyError(parsed.error)}`);
      }
      return {
        eventId,
        type: parsed.data.event,
        occurredAt: new Date(parsed.data.created_at * 1000),
        payload,
      };
    },
  };
}
