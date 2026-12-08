import { normalizeRazorpay } from './razorpay-normalize.js';
import { createRazorpayAdapter } from './razorpay.js';
import { normalizeStripe } from './stripe-normalize.js';
import { createStripeAdapter } from './stripe.js';
import type { Normalizer, ProviderAdapter, ProviderName } from './types.js';

export * from './types.js';
export * from './stripe.js';
export * from './razorpay.js';
export { normalizeRazorpay, normalizeStripe };

/** Normalization needs no secrets, so the worker uses these without the adapters. */
export const normalizers: Record<ProviderName, Normalizer> = {
  stripe: normalizeStripe,
  razorpay: normalizeRazorpay,
};

export interface ProviderSecrets {
  stripeWebhookSecret: string;
  razorpayWebhookSecret: string;
}

export function createProviderAdapters(
  secrets: ProviderSecrets,
): Record<ProviderName, ProviderAdapter> {
  return {
    stripe: createStripeAdapter({ webhookSecret: secrets.stripeWebhookSecret }),
    razorpay: createRazorpayAdapter({ webhookSecret: secrets.razorpayWebhookSecret }),
  };
}
