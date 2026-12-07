import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '@payment-hub/server-kit';
import type { Queue } from 'bullmq';
import { EnqueueSweeper } from '../src/sweep/enqueue-sweeper.js';

function setup(staleIds: string[]) {
  const findMany = vi.fn().mockResolvedValue(staleIds.map((id) => ({ id })));
  const addBulk = vi.fn().mockResolvedValue([]);
  const sweeper = new EnqueueSweeper(
    { event: { findMany } } as unknown as PrismaService,
    { addBulk } as unknown as Queue,
  );
  return { sweeper, findMany, addBulk };
}

describe('EnqueueSweeper', () => {
  it('re-enqueues events still received after a minute, keyed by event id', async () => {
    const { sweeper, findMany, addBulk } = setup(['e1', 'e2']);
    const now = new Date('2026-12-07T12:00:00Z');

    await expect(sweeper.sweep(now)).resolves.toBe(2);

    expect(findMany.mock.calls[0]![0].where).toEqual({
      status: 'received',
      createdAt: { lt: new Date('2026-12-07T11:59:00Z') },
    });
    expect(addBulk).toHaveBeenCalledWith([
      { name: 'process-event', data: { eventId: 'e1' }, opts: { jobId: 'e1' } },
      { name: 'process-event', data: { eventId: 'e2' }, opts: { jobId: 'e2' } },
    ]);
  });

  it('touches the queue only when something is stuck', async () => {
    const { sweeper, addBulk } = setup([]);

    await expect(sweeper.sweep()).resolves.toBe(0);
    expect(addBulk).not.toHaveBeenCalled();
  });
});
