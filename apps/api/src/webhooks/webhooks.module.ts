import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createProviderAdapters } from '@payment-hub/providers';
import { EventsQueueModule } from '@payment-hub/server-kit';
import type { Env } from '../config/env.js';
import { IngestionService, PROVIDER_ADAPTERS } from './ingestion.service.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [EventsQueueModule],
  controllers: [WebhooksController],
  providers: [
    IngestionService,
    {
      provide: PROVIDER_ADAPTERS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createProviderAdapters({
          stripeWebhookSecret: config.get('STRIPE_WEBHOOK_SECRET', { infer: true }),
          razorpayWebhookSecret: config.get('RAZORPAY_WEBHOOK_SECRET', { infer: true }),
        }),
    },
  ],
})
export class WebhooksModule {}
