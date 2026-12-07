import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** One queue: every stored event gets exactly one job, keyed by the event id. */
export const EVENTS_QUEUE = 'events';
export const PROCESS_EVENT_JOB = 'process-event';

export interface ProcessEventJob {
  eventId: string;
}

/**
 * Job options that make enqueueing idempotent: BullMQ ignores an add whose
 * jobId already exists, so retrying an enqueue (or sweeping) never creates a
 * second job for the same event.
 */
export const processEventJobOptions = (eventId: string) => ({ jobId: eventId });

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<{ REDIS_URL: string }, true>) => ({
        connection: { url: config.get('REDIS_URL', { infer: true }) },
      }),
    }),
    // Producers fail fast while Redis is down instead of buffering commands, so
    // an HTTP request never hangs on enqueue. (Workers keep the root defaults.)
    BullModule.registerQueueAsync({
      name: EVENTS_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<{ REDIS_URL: string }, true>) => ({
        connection: { url: config.get('REDIS_URL', { infer: true }), enableOfflineQueue: false },
      }),
    }),
  ],
  exports: [BullModule],
})
export class EventsQueueModule {}
