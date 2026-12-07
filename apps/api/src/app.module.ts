import { Module } from '@nestjs/common';
import {
  DatabaseModule,
  HealthModule,
  RedisModule,
  createConfigModule,
  createLoggerModule,
} from '@payment-hub/server-kit';
import { envSchema } from './config/env.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';

@Module({
  imports: [
    createConfigModule(envSchema),
    createLoggerModule('api'),
    DatabaseModule,
    RedisModule,
    HealthModule.forRoot({ checks: ['database', 'redis'] }),
    WebhooksModule,
  ],
})
export class AppModule {}
