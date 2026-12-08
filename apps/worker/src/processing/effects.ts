import type { Prisma } from '@payment-hub/db';
import type { NormalizedEvent } from '@payment-hub/shared';

type Tx = Prisma.TransactionClient;

export interface EffectInput extends NormalizedEvent {
  provider: string;
  /** The provider's event time: decides which subscription update is newer. */
  occurredAt: Date;
}

export type EffectResult =
  { outcome: 'processed'; detail?: undefined } | { outcome: 'ignored' | 'parked'; detail: string };

const processed: EffectResult = { outcome: 'processed' };
const ignored = (detail: string): EffectResult => ({ outcome: 'ignored', detail });
const parked = (detail: string): EffectResult => ({ outcome: 'parked', detail });

/**
 * Applies one normalized event to orders, subscriptions and balances. Runs
 * inside the caller's transaction, so it either fully happens together with
 * the event's status change, or not at all.
 */
export async function applyEffect(tx: Tx, e: EffectInput): Promise<EffectResult> {
  switch (e.type) {
    case 'payment.succeeded':
      return paymentSucceeded(tx, e);
    case 'payment.failed':
      return paymentFailed(tx, e);
    case 'refund.created':
      return refundCreated(tx, e);
    case 'dispute.opened':
      return disputeOpened(tx, e);
    case 'subscription.created':
    case 'subscription.renewed':
    case 'subscription.canceled':
      return subscriptionChanged(tx, e);
    case 'invoice.paid':
      return processed; // recorded on the event only; there is no invoices table
  }
}

/**
 * Transaction-scoped lock on one order or subscription. Events touching the
 * same object run one after another; this is also what makes "park if the
 * payment is missing" safe against the payment being written at that moment.
 */
async function lock(tx: Tx, kind: 'order' | 'subscription', provider: string, ref: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${kind}:${provider}:${ref}`}))`;
}

function money(e: EffectInput): { amount: bigint; currency: string } {
  if (e.amountMinor === null || e.currency === null) {
    throw new Error(`${e.type} ${e.objectRef} has no amount`);
  }
  return { amount: BigInt(e.amountMinor), currency: e.currency };
}

const orderKey = (provider: string, paymentRef: string) => ({
  provider_paymentRef: { provider, paymentRef },
});

async function paymentSucceeded(tx: Tx, e: EffectInput): Promise<EffectResult> {
  await lock(tx, 'order', e.provider, e.objectRef);
  const order = await tx.order.findUnique({ where: orderKey(e.provider, e.objectRef) });
  // A payment can succeed after failing (the customer retries), but only once.
  if (order && order.status !== 'failed') {
    return ignored(`Payment ${e.objectRef} is already ${order.status}`);
  }
  const { amount, currency } = money(e);
  const customerRef = e.customerRef ?? order?.customerRef ?? null;
  const values = { customerRef, amountMinor: amount, currency, status: 'paid' as const };
  await tx.order.upsert({
    where: orderKey(e.provider, e.objectRef),
    create: { provider: e.provider, paymentRef: e.objectRef, ...values },
    update: values,
  });
  await adjustBalance(tx, e.provider, customerRef, currency, amount);
  return processed;
}

async function paymentFailed(tx: Tx, e: EffectInput): Promise<EffectResult> {
  await lock(tx, 'order', e.provider, e.objectRef);
  const order = await tx.order.findUnique({ where: orderKey(e.provider, e.objectRef) });
  if (order) return ignored(`Payment ${e.objectRef} is already ${order.status}`);
  const { amount, currency } = money(e);
  await tx.order.create({
    data: {
      provider: e.provider,
      paymentRef: e.objectRef,
      customerRef: e.customerRef,
      amountMinor: amount,
      currency,
      status: 'failed',
    },
  });
  return processed;
}

/** Refunds and disputes need their payment; until it has succeeded, they wait. */
async function paidOrder(tx: Tx, e: EffectInput) {
  const paymentRef = e.parentRef!;
  await lock(tx, 'order', e.provider, paymentRef);
  const order = await tx.order.findUnique({ where: orderKey(e.provider, paymentRef) });
  return order && order.status !== 'failed' ? order : null;
}

async function refundCreated(tx: Tx, e: EffectInput): Promise<EffectResult> {
  const order = await paidOrder(tx, e);
  if (!order) return parked(`Waiting for payment ${e.parentRef}`);
  const { amount } = money(e);
  const refundedMinor = order.refundedMinor + amount;
  await tx.order.update({
    where: { id: order.id },
    data: {
      refundedMinor,
      status:
        order.status === 'disputed'
          ? 'disputed'
          : refundedMinor >= order.amountMinor
            ? 'refunded'
            : 'partially_refunded',
    },
  });
  await adjustBalance(tx, e.provider, order.customerRef, order.currency, -amount);
  return processed;
}

/** A dispute does not move money yet, so the balance is unchanged. */
async function disputeOpened(tx: Tx, e: EffectInput): Promise<EffectResult> {
  const order = await paidOrder(tx, e);
  if (!order) return parked(`Waiting for payment ${e.parentRef}`);
  await tx.order.update({ where: { id: order.id }, data: { status: 'disputed' } });
  return processed;
}

/**
 * Subscription events carry no balance change: the renewal's money arrives as
 * its own payment event, and counting it here too would count it twice.
 */
async function subscriptionChanged(tx: Tx, e: EffectInput): Promise<EffectResult> {
  await lock(tx, 'subscription', e.provider, e.objectRef);
  const where = {
    provider_subscriptionRef: { provider: e.provider, subscriptionRef: e.objectRef },
  };
  const subscription = await tx.subscription.findUnique({ where });
  const status = e.type === 'subscription.canceled' ? 'canceled' : 'active';

  if (!subscription) {
    if (e.type !== 'subscription.created') return parked(`Waiting for subscription ${e.objectRef}`);
    await tx.subscription.create({
      data: {
        provider: e.provider,
        subscriptionRef: e.objectRef,
        customerRef: e.customerRef,
        status,
        lastEventAt: e.occurredAt,
      },
    });
    return processed;
  }
  // Provider times have one-second resolution: an equal time is applied, not stale.
  if (e.occurredAt < subscription.lastEventAt) {
    return ignored(
      `Stale: subscription ${e.objectRef} already has an event from ${subscription.lastEventAt.toISOString()}`,
    );
  }
  await tx.subscription.update({
    where,
    data: {
      status,
      lastEventAt: e.occurredAt,
      customerRef: e.customerRef ?? subscription.customerRef,
    },
  });
  return processed;
}

async function adjustBalance(
  tx: Tx,
  provider: string,
  customerRef: string | null,
  currency: string,
  delta: bigint,
) {
  if (!customerRef) return; // e.g. a Razorpay payment made without a customer
  await tx.customerBalance.upsert({
    where: { provider_customerRef_currency: { provider, customerRef, currency } },
    create: { provider, customerRef, currency, balanceMinor: delta },
    update: { balanceMinor: { increment: delta } },
  });
}
