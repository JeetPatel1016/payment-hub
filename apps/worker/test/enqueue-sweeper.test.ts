import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '@payment-hub/server-kit';
import type { Queue } from 'bullmq';
import { EnqueueSweeper } from '../src/sweep/enqueue-sweeper.js';

function setup(dueIds: string[], expired = 0) {
  const findMany = vi.fn().mockResolvedValue(dueIds.map((id) => ({ id })));
  const updateMany = vi.fn().mockResolvedValue({ count: expired });
  const addBulk = vi.fn().mockResolvedValue([]);
  const sweeper = new EnqueueSweeper(
    { event: { findMany, updateMany } } as unknown as PrismaService,
    { addBulk } as unknown as Queue,
  );
  return { sweeper, findMany, updateMany, addBulk };
}

const now = new Date('2026-12-07T12:00:00Z');

describe('EnqueueSweeper', () => {
  it('re-enqueues stuck received, failed and parked events, keyed by event id', async () => {
    const { sweeper, findMany, addBulk } = setup(['e1', 'e2']);

    await expect(sweeper.sweep(now)).resolves.toEqual({ requeued: 2, expired: 0 });

    expect(findMany.mock.calls[0]![0].where).toEqual({
      OR: [
        { status: 'received', createdAt: { lt: new Date('2026-12-07T11:59:00Z') } },
        { status: 'failed', updatedAt: { lt: new Date('2026-12-07T11:59:00Z') } },
        { status: 'parked', updatedAt: { lt: new Date('2026-12-07T11:55:00Z') } },
      ],
    });
    expect(addBulk.mock.calls[0]![0]).toMatchObject([
      { name: 'process-event', data: { eventId: 'e1' }, opts: { jobId: 'e1' } },
      { name: 'process-event', data: { eventId: 'e2' }, opts: { jobId: 'e2' } },
    ]);
  });

  it('sends events parked for 24 hours to the DLQ', async () => {
    const { sweeper, updateMany } = setup([], 3);

    await expect(sweeper.sweep(now)).resolves.toEqual({ requeued: 0, expired: 3 });
    expect(updateMany.mock.calls[0]![0]).toMatchObject({
      where: { status: 'parked', createdAt: { lt: new Date('2026-12-06T12:00:00Z') } },
      data: { status: 'dead' },
    });
  });

  it('touches the queue only when something is due', async () => {
    const { sweeper, addBulk } = setup([]);

    await sweeper.sweep(now);
    expect(addBulk).not.toHaveBeenCalled();
  });
});
