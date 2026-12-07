import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  EVENTS_QUEUE,
  PROCESS_EVENT_JOB,
  PrismaService,
  processEventJobOptions,
  type ProcessEventJob,
} from '@payment-hub/server-kit';
import { Queue } from 'bullmq';

const SWEEP_EVERY_MS = 30_000;
/** Long enough that an event the API is still enqueueing is not picked up. */
const STALE_AFTER_MS = 60_000;
const BATCH_SIZE = 500;

/**
 * Closes the gap between "event committed" and "job enqueued": if the API
 * crashed or Redis was down in between, the event sits in `received` with no
 * job. This re-enqueues such events. Job ids are event ids, so re-adding an
 * event that still has a job does nothing, and running several workers is safe.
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
      this.sweep().catch((err: unknown) => this.logger.error({ err }, 'Enqueue sweep failed'));
    }, SWEEP_EVERY_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Returns how many events were (re-)enqueued. */
  async sweep(now = new Date()): Promise<number> {
    const stale = await this.prisma.event.findMany({
      where: { status: 'received', createdAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: { id: true },
    });
    if (stale.length === 0) return 0;

    await this.queue.addBulk(
      stale.map(({ id }) => ({
        name: PROCESS_EVENT_JOB,
        data: { eventId: id },
        opts: processEventJobOptions(id),
      })),
    );
    this.logger.debug({ count: stale.length }, 'Enqueue sweep re-enqueued events');
    return stale.length;
  }
}
