import Stripe from 'stripe';
import { z } from 'zod';
import {
  MalformedPayloadError,
  parseJson,
  singleHeader,
  type ProviderAdapter,
  type VerifyResult,
  type WebhookHeaders,
} from './types.js';

export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';

const envelopeSchema = z.object({
  id: z.string().startsWith('evt_'),
  type: z.string().min(1),
  created: z.number().int().positive(),
});

/**
 * Stripe signs `timestamp.body` with HMAC-SHA256 and sends `t=...,v1=...`.
 * Verification uses the official SDK, which also rejects signatures older than
 * 5 minutes (replay protection). It needs no API key.
 */
export function createStripeAdapter({ webhookSecret }: { webhookSecret: string }): ProviderAdapter {
  return {
    name: 'stripe',

    verifySignature(rawBody: Buffer, headers: WebhookHeaders): VerifyResult {
      const header = singleHeader(headers, STRIPE_SIGNATURE_HEADER);
      if (!header) return { ok: false, reason: `Missing ${STRIPE_SIGNATURE_HEADER} header` };
      try {
        Stripe.webhooks.signature!.verifyHeader(rawBody, header, webhookSecret);
        return { ok: true };
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },

    parseEnvelope(rawBody: Buffer) {
      const payload = parseJson(rawBody);
      const parsed = envelopeSchema.safeParse(payload);
      if (!parsed.success) {
        throw new MalformedPayloadError(`Not a Stripe event: ${z.prettifyError(parsed.error)}`);
      }
      const { id, type, created } = parsed.data;
      return {
        eventId: id,
        type,
        occurredAt: new Date(created * 1000),
        payload,
      };
    },
  };
}
