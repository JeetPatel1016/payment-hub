import { Module } from '@nestjs/common';
import {
  DatabaseModule,
  EventsQueueModule,
  HealthModule,
  RedisModule,
  createConfigModule,
  createLoggerModule,
} from '@payment-hub/server-kit';
import { envSchema } from './config/env.js';
import { EnqueueSweeper } from './sweep/enqueue-sweeper.js';

@Module({
  imports: [
    createConfigModule(envSchema),
    createLoggerModule('worker'),
    DatabaseModule,
    RedisModule,
    EventsQueueModule,
    HealthModule.forRoot({ checks: ['database', 'redis'] }),
  ],
  providers: [EnqueueSweeper],
})
export class AppModule {}
