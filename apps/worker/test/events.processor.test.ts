import { Logger } from '@nestjs/common';
import { MalformedPayloadError } from '@payment-hub/providers';
import { UnrecoverableError, type Job } from 'bullmq';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EventsProcessor } from '../src/processing/events.processor.js';
import type { ProcessingService } from '../src/processing/processing.service.js';

function setup(error: Error) {
  const processing = {
    process: vi.fn().mockRejectedValue(error),
    recordFailure: vi.fn().mockResolvedValue(undefined),
  };
  const processor = new EventsProcessor(processing as unknown as ProcessingService);
  const job = (attemptsMade: number) =>
    ({ data: { eventId: 'e1' }, attemptsMade, opts: { attempts: 5 } }) as Job;
  return { processor, processing, job };
}

describe('EventsProcessor', () => {
  beforeAll(() => Logger.overrideLogger(false)); // failures are expected here

  it('records a failure as retryable while attempts remain, and rethrows', async () => {
    const { processor, processing, job } = setup(new Error('db timeout'));

    await expect(processor.process(job(3))).rejects.toThrow('db timeout');
    expect(processing.recordFailure.mock.calls[0]!.slice(0, 3)).toEqual([
      'e1',
      expect.any(Error),
      false,
    ]);
  });

  it('marks the last attempt as final', async () => {
    const { processor, processing, job } = setup(new Error('db timeout'));

    await expect(processor.process(job(4))).rejects.toThrow('db timeout');
    expect(processing.recordFailure.mock.calls[0]![2]).toBe(true);
  });

  it('sends an unreadable payload to the DLQ at once and stops BullMQ retrying', async () => {
    const { processor, processing, job } = setup(new MalformedPayloadError('bad shape'));

    await expect(processor.process(job(0))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(processing.recordFailure.mock.calls[0]![2]).toBe(true);
  });
});
