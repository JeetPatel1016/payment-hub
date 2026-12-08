import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';

/** One queue: every stored event gets exactly one job, keyed by the event id. */
export const EVENTS_QUEUE = 'events';
export const PROCESS_EVENT_JOB = 'process-event';

export interface ProcessEventJob {
  eventId: string;
}

export const MAX_ATTEMPTS = 5;

/**
 * - `jobId`: BullMQ ignores an add whose jobId already exists, so retrying an
 *   enqueue (or sweeping) never creates a second job for an event in flight.
 * - `removeOn*`: finished jobs are deleted, so the same event can be queued
 *   again later (a parked event re-checked, a replay). Postgres, not Redis, is
 *   the record of what happened, and the event's status stops double processing.
 * - Retries: exponential backoff from 2 s (2, 4, 8, 16 s), each delay randomly
 *   shortened by up to half so retries of many events do not arrive together.
 */
export const processEventJobOptions = (eventId: string) => ({
  jobId: eventId,
  attempts: MAX_ATTEMPTS,
  backoff: { type: 'exponential', delay: 2_000, jitter: 0.5 },
  removeOnComplete: true,
  removeOnFail: true,
});

/** Queues several events at once; events that already have a job are skipped by BullMQ. */
export async function enqueueEvents(queue: Queue<ProcessEventJob>, eventIds: string[]) {
  if (eventIds.length === 0) return;
  await queue.addBulk(
    eventIds.map((eventId) => ({
      name: PROCESS_EVENT_JOB,
      data: { eventId },
      opts: processEventJobOptions(eventId),
    })),
  );
}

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
