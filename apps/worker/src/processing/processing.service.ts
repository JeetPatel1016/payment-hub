import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EventStatus, Prisma } from '@payment-hub/db';
import { MalformedPayloadError, isProviderName, normalizers } from '@payment-hub/providers';
import {
  EVENTS_QUEUE,
  PrismaService,
  enqueueEvents,
  type ProcessEventJob,
} from '@payment-hub/server-kit';
import type { NormalizedEvent } from '@payment-hub/shared';
import { Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { applyEffect, type EffectResult } from './effects.js';

/** Statuses an event never leaves by processing (only a replay can move it). */
const FINISHED: ReadonlySet<EventStatus> = new Set(['processed', 'ignored', 'dead']);

export type AttemptResult = EffectResult['outcome'] | 'skipped';

/** Metadata key (Stripe `metadata`, Razorpay `notes`) read by fault injection. */
export const FAIL_ATTEMPTS_KEY = 'hub_fail_attempts';

@Injectable()
export class ProcessingService {
  private readonly logger = new Logger(ProcessingService.name);
  private readonly faultInjection: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(EVENTS_QUEUE) private readonly queue: Queue<ProcessEventJob>,
    config: ConfigService<Env, true>,
  ) {
    this.faultInjection = config.get('WORKER_FAULT_INJECTION', { infer: true });
  }

  /**
   * One processing attempt, as a single transaction: lock the event, normalize
   * it, apply its effects, record the outcome. If anything throws, nothing is
   * written and the event keeps its previous status, so a crash at any point
   * is safe to retry. Throws on failure; the caller decides about retries.
   */
  async process(eventId: string, startedAt = new Date()): Promise<AttemptResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event || FINISHED.has(event.status)) return { outcome: 'skipped' as const };
      const number = event.attempts + 1;

      if (!isProviderName(event.provider)) {
        throw new MalformedPayloadError(`Unknown provider ${event.provider}`);
      }
      const normalized = normalizers[event.provider](event.type, event.payload);
      const effect: EffectResult = normalized
        ? await applyEffect(tx, {
            ...normalized,
            provider: event.provider,
            occurredAt: event.occurredAt,
          })
        : { outcome: 'ignored', detail: `${event.provider} ${event.type} is not handled` };

      // After the effects, so an injected fault proves they are rolled back.
      this.injectFault(normalized, number);

      await tx.event.update({
        where: { id: eventId },
        data: { status: effect.outcome, attempts: number, lastError: null, ...columns(normalized) },
      });
      await tx.eventAttempt.create({
        data: { eventId, number, outcome: effect.outcome, detail: effect.detail, startedAt },
      });
      return {
        outcome: effect.outcome,
        provider: event.provider,
        objectRef: normalized?.objectRef,
      };
    });

    if (result.outcome === 'processed' && result.objectRef) {
      await this.wakeParked(result.provider, result.objectRef);
    }
    return result.outcome;
  }

  /** Records a failed attempt: `failed` while retries remain, `dead` (the DLQ) when not. */
  async recordFailure(eventId: string, error: unknown, final: boolean, startedAt: Date) {
    const message = error instanceof Error ? error.message : String(error);
    const outcome = final ? 'dead' : 'failed';
    await this.prisma.$transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event || FINISHED.has(event.status)) return;
      const number = event.attempts + 1;
      await tx.event.update({
        where: { id: eventId },
        data: { status: outcome, attempts: number, lastError: message },
      });
      await tx.eventAttempt.create({
        data: { eventId, number, outcome, detail: message, startedAt },
      });
    });
  }

  /**
   * Re-queues events parked on the object just processed (refunds and disputes
   * waiting for a payment, subscription updates waiting for the subscription).
   * If this fails, the sweep re-checks parked events anyway.
   */
  private async wakeParked(provider: string, ref: string) {
    try {
      const waiting = await this.prisma.event.findMany({
        where: { status: 'parked', provider, OR: [{ parentRef: ref }, { objectRef: ref }] },
        select: { id: true },
      });
      await enqueueEvents(
        this.queue,
        waiting.map(({ id }) => id),
      );
    } catch (err) {
      this.logger.warn({ provider, ref, err }, 'Could not wake parked events; the sweep will');
    }
  }

  /** Test-only: fail the first n attempts of events whose metadata asks for it. */
  private injectFault(normalized: NormalizedEvent | null, attempt: number) {
    if (!this.faultInjection || !normalized) return;
    const failAttempts = Number(normalized.metadata[FAIL_ATTEMPTS_KEY] ?? 0);
    if (attempt <= failAttempts) {
      throw new Error(`Injected fault: attempt ${attempt} of ${failAttempts} set to fail`);
    }
  }
}

/** Row lock held until commit: two attempts at the same event run one after another. */
async function lockEvent(tx: Prisma.TransactionClient, eventId: string) {
  await tx.$queryRaw`SELECT 1 FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
  return tx.event.findUnique({ where: { id: eventId } });
}

function columns(normalized: NormalizedEvent | null) {
  if (!normalized) return {};
  return {
    normalizedType: normalized.type,
    objectRef: normalized.objectRef,
    parentRef: normalized.parentRef,
    customerRef: normalized.customerRef,
    amountMinor: normalized.amountMinor === null ? null : BigInt(normalized.amountMinor),
    currency: normalized.currency,
  };
}
