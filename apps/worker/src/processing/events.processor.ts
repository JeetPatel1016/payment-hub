import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { MalformedPayloadError } from '@payment-hub/providers';
import { EVENTS_QUEUE, type ProcessEventJob } from '@payment-hub/server-kit';
import { UnrecoverableError, type Job } from 'bullmq';
import { ProcessingService, type AttemptResult } from './processing.service.js';

/**
 * Consumes the events queue. Retry timing (attempts, backoff, jitter) is set
 * on each job (see processEventJobOptions); this class only decides whether a
 * failure is worth retrying and records it.
 */
@Processor(EVENTS_QUEUE, { concurrency: 5 })
export class EventsProcessor extends WorkerHost {
  private readonly logger = new Logger(EventsProcessor.name);

  constructor(private readonly processing: ProcessingService) {
    super();
  }

  async process(job: Job<ProcessEventJob>): Promise<AttemptResult> {
    const { eventId } = job.data;
    const startedAt = new Date();
    try {
      return await this.processing.process(eventId, startedAt);
    } catch (err) {
      // A payload we cannot read will not get better: straight to the DLQ.
      const permanent = err instanceof MalformedPayloadError;
      const final = permanent || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      this.logger.warn({ eventId, attempt: job.attemptsMade + 1, final, err }, 'Attempt failed');
      await this.processing.recordFailure(eventId, err, final, startedAt);
      throw permanent ? new UnrecoverableError(err.message) : err;
    }
  }
}
