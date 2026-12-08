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
import { EventsProcessor } from './processing/events.processor.js';
import { ProcessingService } from './processing/processing.service.js';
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
  providers: [ProcessingService, EventsProcessor, EnqueueSweeper],
})
export class AppModule {}
