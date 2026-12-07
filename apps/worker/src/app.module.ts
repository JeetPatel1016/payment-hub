import { Module } from '@nestjs/common';
import {
  DatabaseModule,
  HealthModule,
  RedisModule,
  createConfigModule,
  createLoggerModule,
} from '@payment-hub/server-kit';
import { envSchema } from './config/env.js';

@Module({
  imports: [
    createConfigModule(envSchema),
    createLoggerModule('worker'),
    DatabaseModule,
    RedisModule,
    HealthModule.forRoot({ checks: ['database', 'redis'] }),
  ],
})
export class AppModule {}
