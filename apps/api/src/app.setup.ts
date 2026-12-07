import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, raw } from 'express';

/** Far above real webhook sizes (Stripe and Razorpay events are a few KB). */
const BODY_LIMIT = '1mb';

/**
 * Shared by main.ts and the integration tests, so tests run the same HTTP stack.
 * The app must be created with `bodyParser: false`.
 *
 * Webhook routes get the body as raw bytes, whatever the content type:
 * signatures are computed over the exact bytes, and a malformed body must
 * reach the controller to be recorded instead of being rejected by a JSON parser.
 */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  app.use('/webhooks', raw({ type: () => true, limit: BODY_LIMIT }));
  app.use(json({ limit: BODY_LIMIT }));
  app.enableShutdownHooks();
  return app;
}
