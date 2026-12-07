import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@payment-hub/db';
import {
  MalformedPayloadError,
  type Envelope,
  type ProviderAdapter,
  type ProviderName,
  type WebhookHeaders,
} from '@payment-hub/providers';
import {
  EVENTS_QUEUE,
  PROCESS_EVENT_JOB,
  PrismaService,
  processEventJobOptions,
  type ProcessEventJob,
} from '@payment-hub/server-kit';
import { Queue } from 'bullmq';

export const PROVIDER_ADAPTERS = Symbol('PROVIDER_ADAPTERS');

export type IngestResult =
  | { outcome: 'accepted' | 'duplicate'; eventId: string }
  | { outcome: 'invalid_signature' | 'malformed'; reason: string };

/** Headers that are ours, not the provider's, and have no place in an audit log. */
const UNSTORED_HEADERS = new Set(['authorization', 'cookie']);

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PROVIDER_ADAPTERS) private readonly adapters: Record<ProviderName, ProviderAdapter>,
    @InjectQueue(EVENTS_QUEUE) private readonly queue: Queue<ProcessEventJob>,
  ) {}

  /**
   * Verify, record, dedupe, enqueue. No business processing happens here.
   *
   * Idempotency comes from the unique (provider, provider_event_id) index:
   * `skipDuplicates` turns the insert into ON CONFLICT DO NOTHING, so of any
   * number of concurrent deliveries of one event, exactly one creates the row.
   */
  async ingest(
    provider: ProviderName,
    rawBody: Buffer,
    headers: WebhookHeaders,
  ): Promise<IngestResult> {
    const adapter = this.adapters[provider];
    const delivery = {
      provider,
      headers: storableHeaders(headers),
      body: rawBody.toString('utf8'),
    };

    const signature = adapter.verifySignature(rawBody, headers);
    if (!signature.ok) {
      return this.reject(delivery, 'invalid_signature', signature.reason);
    }

    let envelope: Envelope;
    try {
      envelope = adapter.parseEnvelope(rawBody, headers);
    } catch (err) {
      if (err instanceof MalformedPayloadError)
        return this.reject(delivery, 'malformed', err.message);
      throw err;
    }

    const { eventId, isNew } = await this.prisma.$transaction(async (tx) => {
      const [created] = await tx.event.createManyAndReturn({
        data: [
          {
            provider,
            providerEventId: envelope.eventId,
            type: envelope.type,
            occurredAt: envelope.occurredAt,
            payload: envelope.payload as Prisma.InputJsonValue,
          },
        ],
        skipDuplicates: true,
        select: { id: true },
      });
      const event =
        created ??
        (await tx.event.findUniqueOrThrow({
          where: { provider_providerEventId: { provider, providerEventId: envelope.eventId } },
          select: { id: true },
        }));
      await tx.rawEvent.create({
        data: {
          ...delivery,
          providerEventId: envelope.eventId,
          outcome: created ? 'accepted' : 'duplicate',
          eventId: event.id,
        },
      });
      return { eventId: event.id, isNew: created !== undefined };
    });

    if (isNew) await this.enqueue(eventId);
    return { outcome: isNew ? 'accepted' : 'duplicate', eventId };
  }

  private async reject(
    delivery: { provider: ProviderName; headers: Prisma.InputJsonValue; body: string },
    outcome: 'invalid_signature' | 'malformed',
    reason: string,
  ): Promise<IngestResult> {
    await this.prisma.rawEvent.create({ data: { ...delivery, outcome, rejectReason: reason } });
    this.logger.warn({ provider: delivery.provider, outcome, reason }, 'Webhook delivery rejected');
    return { outcome, reason };
  }

  /**
   * The event is already committed, so a failed enqueue loses nothing: the
   * worker's sweep re-enqueues events left in `received`. The provider still
   * gets its 200, because we have stored the event.
   */
  private async enqueue(eventId: string): Promise<void> {
    try {
      await this.queue.add(PROCESS_EVENT_JOB, { eventId }, processEventJobOptions(eventId));
    } catch (err) {
      this.logger.warn({ eventId, err }, 'Enqueue failed; the sweep will retry');
    }
  }
}

function storableHeaders(headers: WebhookHeaders): Prisma.InputJsonValue {
  return Object.fromEntries(
    Object.entries(headers).filter(
      (entry): entry is [string, string | string[]] =>
        entry[1] !== undefined && !UNSTORED_HEADERS.has(entry[0]),
    ),
  );
}
