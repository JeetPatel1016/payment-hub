import { createRazorpayAdapter } from './razorpay.js';
import { createStripeAdapter } from './stripe.js';
import type { ProviderAdapter, ProviderName } from './types.js';

export * from './types.js';
export * from './stripe.js';
export * from './razorpay.js';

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
