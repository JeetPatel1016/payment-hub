import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  EVENTS_QUEUE,
  PrismaService,
  enqueueEvents,
  type ProcessEventJob,
} from '@payment-hub/server-kit';
import { Queue } from 'bullmq';

const SWEEP_EVERY_MS = 30_000;
/**
 * Long enough that an event the API is still enqueueing, or a failed event
 * waiting for its next retry (at most 16 s), is not picked up.
 */
const STALE_AFTER_MS = 60_000;
/** Parked events are re-checked this often, in case their wake-up was missed. */
const PARKED_RECHECK_MS = 5 * 60_000;
/** A parked event whose parent has not arrived after this goes to the DLQ. */
export const PARKED_MAX_AGE_MS = 24 * 60 * 60_000;
const BATCH_SIZE = 500;

/**
 * The safety net under the queue. Re-enqueues events that should have a job
 * but may not: `received` (the API crashed or Redis was down before enqueue),
 * `failed` (the retry job was lost) and `parked` (a wake-up was missed).
 * Job ids are event ids, so re-adding an event that still has a job does
 * nothing, and running several workers is safe.
 */
@Injectable()
export class EnqueueSweeper implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(EnqueueSweeper.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(EVENTS_QUEUE) private readonly queue: Queue<ProcessEventJob>,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      this.sweep().catch((err: unknown) => this.logger.error({ err }, 'Sweep failed'));
    }, SWEEP_EVERY_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()): Promise<{ requeued: number; expired: number }> {
    const ago = (ms: number) => new Date(now.getTime() - ms);

    const { count: expired } = await this.prisma.event.updateMany({
      where: { status: 'parked', createdAt: { lt: ago(PARKED_MAX_AGE_MS) } },
      data: { status: 'dead', lastError: 'Parked for 24 hours: what it waits for never arrived' },
    });

    const due = await this.prisma.event.findMany({
      where: {
        OR: [
          { status: 'received', createdAt: { lt: ago(STALE_AFTER_MS) } },
          { status: 'failed', updatedAt: { lt: ago(STALE_AFTER_MS) } },
          { status: 'parked', updatedAt: { lt: ago(PARKED_RECHECK_MS) } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: { id: true },
    });
    await enqueueEvents(
      this.queue,
      due.map(({ id }) => id),
    );

    if (due.length > 0 || expired > 0) {
      this.logger.log({ requeued: due.length, expired }, 'Sweep');
    }
    return { requeued: due.length, expired };
  }
}
